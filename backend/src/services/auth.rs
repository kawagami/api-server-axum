use crate::{
    errors::{AppError, AuthError, SystemError},
    repositories::{redis, roles as roles_repo, users},
    state::AppState,
    structs::auth::{CachedIdentity, Claims},
};
use bb8::Pool as RedisPool;
use bb8_redis::RedisConnectionManager;
use bcrypt::{hash, verify, DEFAULT_COST};
use chrono::{Duration, Utc};
use jsonwebtoken::{encode, EncodingKey, Header};
use sqlx::{Pool, Postgres};
use std::sync::LazyLock;

// 帳號不存在時也要跑一次同 cost 的 bcrypt，拉平回應時間防 timing 枚舉。
// lazy 初始化發生在 spawn_blocking 執行緒，不佔 async worker。
static DUMMY_HASH: LazyLock<String> =
    LazyLock::new(|| hash("dummy-password", DEFAULT_COST).expect("bcrypt dummy hash"));

/// 載入認證身分（顯示名 / super_admin / 權限），不檢查登入 session：Redis 命中 = 零 DB。
///
/// 回 `None` = 帳號已不存在（token / session 還沒過期，視同未授權）。
///
/// 呼叫端是 `services::torrents::resolve_download_file`（簽名連結即時重查發行者權限）。
/// 每個 `/admin/*` 請求走的是 [`authenticate_admin`]（連 session 一起查），兩者與登入預熱
/// （`complete_admin_login`）共用同一份 DB fallback（私有的 `identity_or_load`）。
pub async fn load_identity(
    state: &AppState,
    user_id: i64,
) -> Result<Option<CachedIdentity>, AppError> {
    let pool = state.get_pool();
    let redis_pool = state.get_redis_pool();
    let cached = redis::get_user_identity(redis_pool, user_id).await?;
    identity_or_load(pool, redis_pool, user_id, cached).await
}

/// `/admin/*` 每個請求的認證：token 的 session（`sid`）還在 → 身分（快取命中 = 一趟 Redis、零 DB）。
///
/// - session 不在（改密碼撤銷 / 過期 / sid 不是我們發的）→ `Unauthorized`。簽章有效不代表
///   session 還在：撤銷後未過期的 token、以及拿 `JWT_SECRET` 自簽的 token 都必須擋下。
/// - 回 `None` = 帳號已不存在（同 [`load_identity`]）。
///
/// 與 [`load_identity`] 的差別只在 session 檢查與快取讀取併成一個 Redis round-trip
/// （[`redis::get_login_and_identity`]），miss 之後的 DB fallback 是同一份。
pub async fn authenticate_admin(
    state: &AppState,
    user_id: i64,
    session_id: &str,
) -> Result<Option<CachedIdentity>, AppError> {
    let pool = state.get_pool();
    let redis_pool = state.get_redis_pool();
    let (logged_in, cached) =
        redis::get_login_and_identity(redis_pool, user_id, session_id).await?;
    if !logged_in {
        return Err(AppError::AuthError(AuthError::Unauthorized));
    }
    identity_or_load(pool, redis_pool, user_id, cached).await
}

/// 快取命中直接回；miss 才碰 DB 並回寫快取。Redis→DB fallback 全站只此一份。
async fn identity_or_load(
    pool: &Pool<Postgres>,
    redis_pool: &RedisPool<RedisConnectionManager>,
    user_id: i64,
    cached: Option<CachedIdentity>,
) -> Result<Option<CachedIdentity>, AppError> {
    if let Some(cached) = cached {
        return Ok(Some(cached));
    }

    // miss 才碰 DB
    let Some((name, is_super_admin)) = users::get_identity_by_id(pool, user_id).await? else {
        return Ok(None);
    };
    let permissions = roles_repo::get_permission_strings(pool, user_id, is_super_admin).await?;

    let identity = CachedIdentity {
        name,
        is_super_admin,
        permissions,
    };
    // 回寫失敗不擋這次請求（值已經拿到了），但要留痕 —— 這條靜默失敗的症狀是
    // 「每個 /admin/* 請求都多兩次 DB 查詢」，在 log 上完全看不出原因
    if let Err(e) = redis::set_user_identity(redis_pool, user_id, &identity).await {
        tracing::warn!("身分快取回寫失敗 user_id={}: {:?}", user_id, e);
    }
    Ok(Some(identity))
}

pub async fn sign_in(state: &AppState, name: &str, password: &str) -> Result<String, AppError> {
    let pool = state.get_pool();
    let (id, password_hash) = match users::get_credentials_by_name(pool, name).await? {
        Some(cred) => cred,
        None => {
            // 帳號不存在也跑一次 bcrypt，拉平回應時間防 timing 枚舉
            dummy_verify_password(password.to_string()).await;
            return Err(AppError::AuthError(AuthError::InvalidCredentials));
        }
    };

    if !verify_password(password.to_string(), password_hash).await? {
        return Err(AppError::AuthError(AuthError::InvalidCredentials));
    }

    complete_admin_login(state, id).await
}

/// 身分驗證通過後的共同收尾（密碼與 passkey 登入共用）：
/// 開一個新 session（隨機 sid）+ 預熱身分快取 + 簽發帶 sid 的 JWT。
pub async fn complete_admin_login(state: &AppState, id: i64) -> Result<String, AppError> {
    let redis_pool = state.get_redis_pool();
    let jwt_secret = state.get_config().jwt_secret.as_str();
    let session_id = uuid::Uuid::new_v4().to_string();
    redis::set_user_login(redis_pool, id, &session_id).await?;

    // 當作快取 miss：登入是「重新確認這個人是誰」的時點，不該沿用上一輪的快取值。
    // 載入順帶用新值蓋掉快取，登入後的第一個請求就不必回頭查 DB。
    identity_or_load(state.get_pool(), redis_pool, id, None)
        .await?
        .ok_or(AppError::AuthError(AuthError::Unauthorized))?;

    encode_jwt(id, &session_id, jwt_secret)
}

/// 續期**同一個** session（沿用 sid）：呼叫端已通過 `authorize_and_load`，sid 是驗過的。
pub async fn refresh_admin_token(
    state: &AppState,
    id: i64,
    session_id: &str,
) -> Result<String, AppError> {
    let redis_pool = state.get_redis_pool();
    let jwt_secret = state.get_config().jwt_secret.as_str();
    redis::set_user_login(redis_pool, id, session_id).await?;
    encode_jwt(id, session_id, jwt_secret)
}

/// 改密碼。成功後撤銷該帳號的登入 session（清 Redis `user:login:{id}`）——
/// 改密碼的動機常常是「懷疑帳號被盜」，若不撤銷，被竊的 token 還能再用最多 1 小時。
/// 代價：操作者自己也會被登出，需以新密碼重新登入（前端會導回登入頁）。
pub async fn change_password(
    state: &AppState,
    id: i64,
    current_password: &str,
    new_password: &str,
) -> Result<(), AppError> {
    let pool = state.get_pool();
    let redis_pool = state.get_redis_pool();
    let current_hash = users::get_password_by_id(pool, id)
        .await?
        .ok_or(AppError::AuthError(AuthError::UserNotFound))?;

    // 422 而非 401：呼叫者的 session 是有效的，只是表單欄位錯了。回 401 的話前端
    // （`libs/createAuthRequest.ts`）會當成登入失效，把人踢回登入頁。
    if !verify_password(current_password.to_string(), current_hash).await? {
        return Err(crate::errors::unprocessable("目前密碼錯誤"));
    }

    let new_hash = hash_password(new_password.to_string()).await?;
    users::update_password(pool, id, &new_hash).await?;

    // 密碼已經換了，這一步失敗只代表舊 session 多活最多 1 小時（access token 效期），
    // 不該把整個改密碼判定成失敗 —— 但要留下可查的 error log。
    if let Err(e) = redis::del_user_login(redis_pool, id).await {
        tracing::error!("change_password: 撤銷 user:login:{id} 失敗: {e:?}");
    }
    Ok(())
}

pub(crate) fn encode_jwt(id: i64, session_id: &str, jwt_secret: &str) -> Result<String, AppError> {
    let now = Utc::now();
    let exp = (now + Duration::hours(1)).timestamp() as usize;
    let iat = now.timestamp() as usize;

    // sub 存 user id（字串），與前台 member token 一致；顯示名 name 不進 token
    let claim = Claims {
        iat,
        exp,
        sub: id.to_string(),
        role: "admin".to_string(),
        sid: Some(session_id.to_string()),
    };

    EncodingKey::from_secret(jwt_secret.as_ref())
        .and_then(|key| encode(&Header::default(), &claim, &key))
        .map_err(|_| AppError::AuthError(AuthError::InvalidToken))
}

async fn dummy_verify_password(password: String) {
    let _ = tokio::task::spawn_blocking(move || verify(password, &DUMMY_HASH)).await;
}

// bcrypt 為 CPU-bound（DEFAULT_COST 約百毫秒），用 spawn_blocking 避免卡住 tokio worker
async fn verify_password(password: String, hash: String) -> Result<bool, AppError> {
    tokio::task::spawn_blocking(move || verify(password, &hash))
        .await
        .map_err(|_| {
            AppError::SystemError(SystemError::Internal("密碼驗證 task 失敗".to_string()))
        })?
        .map_err(|_| AppError::SystemError(SystemError::Internal("密碼驗證處理失敗".to_string())))
}

pub(crate) async fn hash_password(password: String) -> Result<String, AppError> {
    tokio::task::spawn_blocking(move || hash(password, DEFAULT_COST))
        .await
        .map_err(|_| {
            AppError::SystemError(SystemError::Internal("密碼 hash task 失敗".to_string()))
        })?
        .map_err(|_| AppError::SystemError(SystemError::Internal("密碼 hash 失敗".to_string())))
}

/// JWT 簽驗的煙霧測試 —— 存在的唯一理由是守住 `Cargo.toml` 的 jsonwebtoken feature。
///
/// v10 起 crypto backend 改成執行期查表（`CryptoProvider`），少挑一個 backend
/// **編譯完全過得去**，clippy 也不會吭聲，直到真的簽 token 才 panic
/// （"Could not automatically determine the process-level CryptoProvider"）。
/// 那條路徑上是登入、middleware 驗 token、torrent 簽名連結 —— 等於全站認證掛掉。
/// 這組測試就是為了讓 Dependabot 升版時 CI 擋得住。
#[cfg(test)]
mod tests {
    use super::*;
    use crate::middleware::auth::decode_jwt;

    const SECRET: &str = "test-secret";

    /// 三個欄位都是契約：`sub` 是 user id（`middleware::auth::decode_admin_id` 直接 parse 成 i64）、
    /// `role` 是擋前台 member token 的那道、`exp` 決定前端何時去 refresh。
    /// 順帶當 jsonwebtoken crypto provider 的 smoke test——換 backend 時簽不出來這裡先炸。
    #[test]
    fn admin_token_carries_id_role_and_one_hour_expiry() {
        let token = encode_jwt(42, "sess", SECRET).expect("簽發失敗");
        let data = decode_jwt(token, SECRET).expect("驗證失敗");

        assert_eq!(data.claims.sub, "42");
        assert_eq!(data.claims.role, "admin");
        assert_eq!(data.claims.sid.as_deref(), Some("sess"));
        assert_eq!(data.claims.exp - data.claims.iat, 3600);
    }

    /// 換 secret 的 token 必須驗不過（本地前後端 JWT_SECRET 不同步時就是這個症狀）
    #[test]
    fn token_from_another_secret_is_rejected() {
        let token = encode_jwt(42, "sess", SECRET).expect("簽發失敗");
        assert!(matches!(
            decode_jwt(token, "another-secret"),
            Err(AppError::AuthError(AuthError::InvalidToken))
        ));
    }
}
