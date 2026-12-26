use crate::structs::auth::CachedIdentity;
use bb8::Pool as RedisPool;
use bb8_redis::RedisConnectionManager;
use redis::{AsyncCommands, ErrorKind, RedisError};

/// 讀 env 決定 Redis 連線 URL。與 `DATABASE_URL` 對稱：一個完整 URL 就能表達
/// 密碼（`redis://:pw@host`）、TLS（`rediss://`）與 db index，不必為了加密碼改程式碼。
pub fn redis_url_from_env() -> String {
    env_redis_url().expect("找不到 REDIS_URL（例如 redis://valkey:6379）")
}

/// 空字串視同未設定 —— env 檔裡留著 `REDIS_URL=` 這種半調子的值比沒設更難查
fn env_redis_url() -> Option<String> {
    std::env::var("REDIS_URL")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub async fn get_redis_conn(
    pool: &RedisPool<RedisConnectionManager>,
) -> Result<bb8::PooledConnection<'_, RedisConnectionManager>, RedisError> {
    pool.get().await.map_err(|e| match e {
        bb8::RunError::User(err) => err,
        bb8::RunError::TimedOut => {
            RedisError::from((ErrorKind::Io, "Redis connection pool timed out"))
        }
    })
}

// ---- TTL ----
//
// 全部命名，不留裸數字：這些值決定「多久後被登出」「權限改動多久生效」「重放窗口多寬」，
// 是行為契約而不是實作細節。

/// 登入 session 效期。與 access token 效期（1 小時）對齊：token 還能用的期間 session
/// 就該存在，token 一過期 session 也不必留。登入 / refresh 都會續期。
const LOGIN_TTL_SECS: u64 = 3600;
/// 身分快取（顯示名 / super_admin / 權限）效期。過期只是回頭查一次 DB；改動要立刻生效走
/// [`invalidate_user_identity`]，不靠這個 TTL。
const IDENTITY_TTL_SECS: u64 = 3600;
/// OAuth state 效期 = 使用者在第三方頁面停留的容忍上限。
const OAUTH_STATE_TTL_SECS: u64 = 300;
/// member refresh token 效期（30 天）。
const MEMBER_REFRESH_TTL_SECS: u64 = 30 * 24 * 3600;
/// 續期後舊 refresh token 還能用多久（同時續期的另一個分頁用）。
const MEMBER_REFRESH_GRACE_SECS: u64 = 60;
/// WS 一次性連線票效期 —— 只夠拿到票後立刻握手，不夠被撿走重用。
const WS_TICKET_TTL_SECS: u64 = 30;

// ---- 登入 session ----
//
// 每個 user 一把 hash `user:login:{id}`，**欄位 = session id**（token 的 `sid`），欄位各自帶
// TTL（Valkey 9 的 hash field expiration）。「token 的 sid 欄位還在」是「這個 session 已登入且
// 未被撤銷」的唯一判斷（`middleware::auth` 每個請求都查）。
//
// - 為什麼綁 sid：只認 user id 的話，拿得到 `JWT_SECRET` 的人（例如打穿 web-server 容器）能在管理員在線時
//   自簽 token 通過。sid 只存在這裡，前端碰不到 valkey。理由詳見 `structs::auth::Claims::sid`。
// - 為什麼是 hash 不是每個 session 一把 key：撤銷全部（改密碼 / 刪帳號）仍是一個 DEL，
//   不必 SCAN 也不必另外維護索引。最後一個欄位過期時 valkey 自動刪掉整個 key。
// - 各裝置各自一個欄位，互不影響；目前沒有「只登出這台」的端點（前端登出只清 cookie）。
//
// format 字串一度散在 4 個檔案 —— 寫錯一處的後果是「全部請求被判未授權」或
// 「已登出的 token 仍有效」，兩種都不會有編譯期徵兆，所以三個操作一律只走這裡。

/// ⚠️ **改 Redis 值的型別一定要換 key 名**。這把在 2c516bef 從字串（SET EX）改成 hash 卻沿用舊名，
/// 上線那一刻還沒過期的字串 key 讓 HSET 回 WRONGTYPE → 那些帳號登入 500，直到舊 key 的 1 小時 TTL 到期。
/// 換名的話舊 key 只是沒人讀、等 TTL 自然消失。拋棄式 valkey 的測試 / e2e 抓不到這種問題。
fn login_key(user_id: i64) -> String {
    format!("user:login:{}", user_id)
}

/// 建立 / 續期一個登入 session。
///
/// 三步包在 MULTI 裡：欄位寫入、欄位 TTL、整把 key 的 TTL。key 的 TTL 每次重設成上限，
/// 所以永遠不短於任何欄位 —— 少了它，key 本身沒有 TTL，靠欄位全部過期才會消失。
pub async fn set_user_login(
    pool: &RedisPool<RedisConnectionManager>,
    user_id: i64,
    session_id: &str,
) -> Result<(), crate::errors::AppError> {
    let key = login_key(user_id);
    let mut conn = get_redis_conn(pool).await?;
    redis::pipe()
        .atomic()
        .hset(&key, session_id, 1)
        .ignore()
        .cmd("HEXPIRE")
        .arg(&key)
        .arg(LOGIN_TTL_SECS)
        .arg("FIELDS")
        .arg(1)
        .arg(session_id)
        .ignore()
        .expire(&key, LOGIN_TTL_SECS as i64)
        .ignore()
        .query_async::<()>(&mut *conn)
        .await?;
    Ok(())
}

/// admin 每個請求的 Redis 部分**一趟做完**：登入 session 是否還在 + 身分快取。
///
/// 這是每個 `/admin/*` 請求必經的路徑，pipeline 只借一條連線、一個 round-trip
/// （session 存在性全站只在這裡查，別再拆成兩支）。
/// 身分快取內容壞掉視同 miss，理由同 [`get_user_identity`]。
pub async fn get_login_and_identity(
    pool: &RedisPool<RedisConnectionManager>,
    user_id: i64,
    session_id: &str,
) -> Result<(bool, Option<CachedIdentity>), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let (logged_in, identity): (bool, Option<String>) = redis::pipe()
        .hexists(login_key(user_id), session_id)
        .get(identity_key(user_id))
        .query_async(&mut *conn)
        .await?;
    Ok((
        logged_in,
        identity.and_then(|v| serde_json::from_str(&v).ok()),
    ))
}

// ---- 認證身分快取 ----
//
// 一把 key 裝齊 middleware 需要的三件事（顯示名 / super_admin / 權限）。format 字串
// 只出現在 `identity_key`，理由同 login_key。詳見 `structs::auth::CachedIdentity` 的註解。

fn identity_key(user_id: i64) -> String {
    format!("user:identity:{}", user_id)
}

pub async fn set_user_identity(
    pool: &RedisPool<RedisConnectionManager>,
    user_id: i64,
    identity: &CachedIdentity,
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let value = serde_json::to_string(identity).map_err(crate::errors::AppError::from)?;
    conn.set_ex::<_, _, ()>(identity_key(user_id), value, IDENTITY_TTL_SECS)
        .await?;
    Ok(())
}

/// 快取內容壞掉（換過形狀的舊值）視同 miss —— 呼叫端會回頭查 DB 並覆寫，
/// 比回錯誤讓整個 `/admin/*` 掛掉好。
pub async fn get_user_identity(
    pool: &RedisPool<RedisConnectionManager>,
    user_id: i64,
) -> Result<Option<CachedIdentity>, crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let value: Option<String> = conn.get(identity_key(user_id)).await?;
    Ok(value.and_then(|v| serde_json::from_str(&v).ok()))
}

pub async fn del_user_identity(
    pool: &RedisPool<RedisConnectionManager>,
    user_id: i64,
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    conn.del::<_, ()>(identity_key(user_id)).await?;
    Ok(())
}

pub async fn set_oauth_state(
    pool: &RedisPool<RedisConnectionManager>,
    state_value: &str,
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let key = format!("oauth:state:{}", state_value);
    conn.set_ex::<_, _, ()>(key, "1", OAUTH_STATE_TTL_SECS)
        .await?;
    Ok(())
}

pub async fn consume_oauth_state(
    pool: &RedisPool<RedisConnectionManager>,
    state_value: &str,
) -> Result<bool, crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let key = format!("oauth:state:{}", state_value);
    let deleted: i64 = conn.del(key).await?;
    Ok(deleted > 0)
}

// ---- member refresh token ----
//
// **一張 token 一把 key**（`member:refresh:{member_id}:{jti}`），所以每個裝置各自續期，
// 在第二台登入不會讓第一台失效。

fn member_refresh_key(member_id: i64, jti: &str) -> String {
    format!("member:refresh:{member_id}:{jti}")
}

/// 舊格式：每個會員只有一把 key、值是 jti。只讀不寫，讓改格式前登入的會員不必重新登入。
fn legacy_member_refresh_key(member_id: i64) -> String {
    format!("member:refresh:{member_id}")
}

pub async fn set_member_refresh_token(
    pool: &RedisPool<RedisConnectionManager>,
    member_id: i64,
    jti: &str,
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    conn.set_ex::<_, _, ()>(
        member_refresh_key(member_id, jti),
        "1",
        MEMBER_REFRESH_TTL_SECS,
    )
    .await?;
    Ok(())
}

/// 這張 refresh token 還有效的話，回傳存它的 key（交給 [`retire_member_refresh_key`] 作廢用）。
pub async fn find_member_refresh_key(
    pool: &RedisPool<RedisConnectionManager>,
    member_id: i64,
    jti: &str,
) -> Result<Option<String>, crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let key = member_refresh_key(member_id, jti);
    let legacy_key = legacy_member_refresh_key(member_id);
    let (exists, legacy_jti): (bool, Option<String>) = redis::pipe()
        .exists(&key)
        .get(&legacy_key)
        .query_async(&mut *conn)
        .await?;
    Ok(if exists {
        Some(key)
    } else if legacy_jti.as_deref() == Some(jti) {
        Some(legacy_key)
    } else {
        None
    })
}

/// 換發新 token 後讓舊的作廢，但留 [`MEMBER_REFRESH_GRACE_SECS`] 寬限：同一個瀏覽器的兩個分頁
/// 會同時拿同一張來換，立刻刪掉的話後到的那個會被當成未登入。
///
/// `LT` = 只縮短不延長，寬限期內重複使用不會把它一直續下去。
pub async fn retire_member_refresh_key(
    pool: &RedisPool<RedisConnectionManager>,
    key: &str,
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    redis::cmd("EXPIRE")
        .arg(key)
        .arg(MEMBER_REFRESH_GRACE_SECS)
        .arg("LT")
        .query_async::<()>(&mut *conn)
        .await?;
    Ok(())
}

/// 失效單一 user 的身分快取 — 失敗只記 warn，不阻斷主流程
pub async fn invalidate_user_identity(pool: &RedisPool<RedisConnectionManager>, user_id: i64) {
    if let Err(e) = del_user_identity(pool, user_id).await {
        tracing::warn!(
            "Failed to invalidate identity cache for {}: {:?}",
            user_id,
            e
        );
    }
}

/// 批次版的 [`invalidate_user_identity`]（改角色權限時，掛該角色的人全部要失效）
pub async fn invalidate_identity_for_ids(pool: &RedisPool<RedisConnectionManager>, ids: &[i64]) {
    // 不帶 key 的 DEL 是語法錯誤
    if ids.is_empty() {
        return;
    }
    let keys: Vec<String> = ids.iter().map(|id| identity_key(*id)).collect();
    if let Err(e) = del_keys(pool, &keys).await {
        tracing::warn!("Failed to invalidate identity cache for {ids:?}: {e:?}");
    }
}

async fn del_keys(
    pool: &RedisPool<RedisConnectionManager>,
    keys: &[String],
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    conn.del::<_, ()>(keys).await?;
    Ok(())
}

/// 撤銷這個 user 的**全部**登入 session（改密碼 / 刪帳號）。
pub async fn del_user_login(
    pool: &RedisPool<RedisConnectionManager>,
    user_id: i64,
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    conn.del::<_, ()>(login_key(user_id)).await?;
    Ok(())
}

/// WS 一次性連線票：30 秒 TTL，value 為 admin 顯示名（`users.name`）。
/// ⚠ 不是 email —— admin 的登入識別是 name（email 是選填），
/// 呼叫端 `routes/ws.rs::create_ws_ticket` 存的是 `auth_user.name`。
/// 消費端把它塞進 `connections` map 的 `user_name` 欄。
pub async fn set_ws_ticket(
    pool: &RedisPool<RedisConnectionManager>,
    ticket: &str,
    user_name: &str,
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let key = format!("ws:ticket:{}", ticket);
    conn.set_ex::<_, _, ()>(key, user_name, WS_TICKET_TTL_SECS)
        .await?;
    Ok(())
}

/// 取出並刪除 WS ticket（一次性），回傳持票人顯示名（見 `set_ws_ticket`）；不存在或已用過回 None
pub async fn consume_ws_ticket(
    pool: &RedisPool<RedisConnectionManager>,
    ticket: &str,
) -> Result<Option<String>, crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let key = format!("ws:ticket:{}", ticket);
    let value: Option<String> = redis::cmd("GETDEL")
        .arg(&key)
        .query_async(&mut *conn)
        .await?;
    Ok(value)
}

pub async fn cache_get(
    pool: &RedisPool<RedisConnectionManager>,
    key: &str,
) -> Result<Option<String>, crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let value: Option<String> = conn.get(key).await?;
    Ok(value)
}

pub async fn cache_del(
    pool: &RedisPool<RedisConnectionManager>,
    key: &str,
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    conn.del::<_, ()>(key).await?;
    Ok(())
}

/// 取出並刪除（一次性消費，GETDEL 原子操作）；不存在回 None。
pub async fn cache_getdel(
    pool: &RedisPool<RedisConnectionManager>,
    key: &str,
) -> Result<Option<String>, crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let value: Option<String> = redis::cmd("GETDEL")
        .arg(key)
        .query_async(&mut *conn)
        .await?;
    Ok(value)
}

pub async fn cache_set(
    pool: &RedisPool<RedisConnectionManager>,
    key: &str,
    value: &str,
    ttl_secs: u64,
) -> Result<(), crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    conn.set_ex::<_, _, ()>(key, value, ttl_secs).await?;
    Ok(())
}

/// 只在 key 不存在時寫入（SET NX EX，原子操作）；寫入成功回 true，已存在回 false。
pub async fn cache_set_nx(
    pool: &RedisPool<RedisConnectionManager>,
    key: &str,
    value: &str,
    ttl_secs: u64,
) -> Result<bool, crate::errors::AppError> {
    let mut conn = get_redis_conn(pool).await?;
    let res: Option<String> = redis::cmd("SET")
        .arg(key)
        .arg(value)
        .arg("NX")
        .arg("EX")
        .arg(ttl_secs)
        .query_async(&mut *conn)
        .await?;
    Ok(res.is_some())
}

#[cfg(test)]
mod tests {
    //! 針對真實 Redis 的整合測試。
    //!
    //! 為什麼需要：本檔是唯一直接呼叫 redis client 的地方，而它管的是權限快取、
    //! OAuth state、member refresh token 與 WS ticket —— 全是認證路徑。
    //! 升級 redis crate 時「編譯過」完全不代表行為正確（TTL、GETDEL 的一次性、
    //! Option 反序列化等都可能悄悄變樣），故以真實 server 驗證。
    //!
    //! CI 以 valkey service container 提供並設 `REDIS_TEST_REQUIRED=1`；
    //! 本機無 Redis 時自動跳過。設了 REDIS_TEST_REQUIRED 卻連不上會 panic，
    //! 避免 service 掛掉時測試靜默略過而假綠。
    //! 本機要跑：docker run -d -p 6379:6379 valkey/valkey:9.2.2-alpine
    //! 想連別的位址就設 `REDIS_URL`（含 port，不必再映射到 6379）。
    use super::*;
    use bb8::Pool;

    async fn pool() -> Option<Pool<RedisConnectionManager>> {
        let url = env_redis_url().unwrap_or_else(|| "redis://127.0.0.1:6379".into());
        let required = std::env::var("REDIS_TEST_REQUIRED").is_ok();
        let manager = RedisConnectionManager::new(url).expect("build manager");
        let built = Pool::builder()
            .connection_timeout(std::time::Duration::from_secs(3))
            .build(manager)
            .await;
        let p = match built {
            Ok(p) => p,
            Err(e) if required => panic!("REDIS_TEST_REQUIRED 已設定但無法建池: {e}"),
            Err(_) => return None,
        };
        // map 掉連線本身，讓借用在此結束，才能把 pool move 出去
        let probe = p.get().await.map(|_| ());
        match probe {
            Ok(()) => Some(p),
            Err(e) if required => panic!("REDIS_TEST_REQUIRED 已設定但連不上 Redis: {e}"),
            Err(_) => {
                eprintln!("跳過 redis 整合測試：本機無可用 Redis");
                None
            }
        }
    }

    /// 每個測試用獨立 key，避免平行執行互相干擾
    fn uniq(tag: &str) -> String {
        format!("test:{tag}:{}", uuid::Uuid::new_v4())
    }

    #[tokio::test]
    async fn cache_set_get_del_roundtrip() {
        let Some(p) = pool().await else { return };
        let k = uniq("cache");
        assert_eq!(cache_get(&p, &k).await.unwrap(), None, "未寫入前應為 None");
        cache_set(&p, &k, "hello", 60).await.unwrap();
        assert_eq!(cache_get(&p, &k).await.unwrap(), Some("hello".into()));
        cache_del(&p, &k).await.unwrap();
        assert_eq!(cache_get(&p, &k).await.unwrap(), None, "刪除後應為 None");
    }

    #[tokio::test]
    async fn cache_set_applies_ttl() {
        let Some(p) = pool().await else { return };
        let k = uniq("ttl");
        cache_set(&p, &k, "v", 42).await.unwrap();
        let mut conn = get_redis_conn(&p).await.unwrap();
        let ttl: i64 = redis::cmd("TTL")
            .arg(&k)
            .query_async(&mut *conn)
            .await
            .unwrap();
        assert!((1..=42).contains(&ttl), "TTL 應在 1..=42，實際 {ttl}");
        cache_del(&p, &k).await.unwrap();
    }

    #[tokio::test]
    async fn cache_set_nx_only_first_wins() {
        let Some(p) = pool().await else { return };
        let k = uniq("setnx");
        assert!(cache_set_nx(&p, &k, "a", 60).await.unwrap(), "第一次應寫入");
        assert!(
            !cache_set_nx(&p, &k, "b", 60).await.unwrap(),
            "已存在不可覆寫"
        );
        assert_eq!(cache_get(&p, &k).await.unwrap(), Some("a".into()));
        cache_del(&p, &k).await.unwrap();
    }

    #[tokio::test]
    async fn cache_getdel_is_one_shot() {
        let Some(p) = pool().await else { return };
        let k = uniq("getdel");
        cache_set(&p, &k, "once", 60).await.unwrap();
        assert_eq!(cache_getdel(&p, &k).await.unwrap(), Some("once".into()));
        assert_eq!(
            cache_getdel(&p, &k).await.unwrap(),
            None,
            "GETDEL 必須是一次性"
        );
    }

    #[tokio::test]
    async fn ws_ticket_is_one_shot() {
        let Some(p) = pool().await else { return };
        let ticket = uuid::Uuid::new_v4().to_string();
        set_ws_ticket(&p, &ticket, "admin@example.com")
            .await
            .unwrap();
        assert_eq!(
            consume_ws_ticket(&p, &ticket).await.unwrap(),
            Some("admin@example.com".into())
        );
        assert_eq!(
            consume_ws_ticket(&p, &ticket).await.unwrap(),
            None,
            "WS ticket 必須用過即失效"
        );
    }

    #[tokio::test]
    async fn oauth_state_consumes_exactly_once() {
        let Some(p) = pool().await else { return };
        let s = uuid::Uuid::new_v4().to_string();
        set_oauth_state(&p, &s).await.unwrap();
        assert!(consume_oauth_state(&p, &s).await.unwrap(), "首次消費應成立");
        assert!(!consume_oauth_state(&p, &s).await.unwrap(), "重放應失敗");
        assert!(
            !consume_oauth_state(&p, "never-existed").await.unwrap(),
            "不存在的 state 應回 false"
        );
    }

    #[tokio::test]
    async fn user_identity_json_roundtrip() {
        let Some(p) = pool().await else { return };
        let uid = 9_000_000 + (rand::random::<u32>() % 100_000) as i64;
        let identity = CachedIdentity {
            name: "kawa".to_string(),
            is_super_admin: true,
            permissions: vec!["blog:update".to_string(), "user:read".to_string()],
        };
        set_user_identity(&p, uid, &identity).await.unwrap();
        let got = get_user_identity(&p, uid).await.unwrap().expect("應命中");
        assert_eq!(got.name, identity.name);
        assert!(got.is_super_admin);
        assert_eq!(got.permissions, identity.permissions);

        del_user_identity(&p, uid).await.unwrap();
        assert!(get_user_identity(&p, uid).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn batch_invalidation_clears_every_id() {
        let Some(p) = pool().await else { return };
        let base = 9_200_000 + (rand::random::<u32>() % 100_000) as i64 * 3;
        let identity = CachedIdentity {
            name: "kawa".to_string(),
            is_super_admin: false,
            permissions: vec![],
        };
        let ids = [base, base + 1, base + 2];
        for id in ids {
            set_user_identity(&p, id, &identity).await.unwrap();
        }
        invalidate_identity_for_ids(&p, &[]).await;
        invalidate_identity_for_ids(&p, &ids[..2]).await;
        assert!(get_user_identity(&p, ids[0]).await.unwrap().is_none());
        assert!(get_user_identity(&p, ids[1]).await.unwrap().is_none());
        assert!(get_user_identity(&p, ids[2]).await.unwrap().is_some());
        del_user_identity(&p, ids[2]).await.unwrap();
    }

    /// 壞掉的快取值（換過形狀的舊 `user:permissions:` 內容）必須視同 miss，
    /// 不能讓整個 /admin/* 因為一顆解不開的 key 全掛。
    #[tokio::test]
    async fn corrupt_identity_cache_reads_as_miss() {
        let Some(p) = pool().await else { return };
        let uid = 9_000_000 + (rand::random::<u32>() % 100_000) as i64;
        let mut conn = get_redis_conn(&p).await.unwrap();
        conn.set_ex::<_, _, ()>(identity_key(uid), r#"["blog:update"]"#, 60)
            .await
            .unwrap();
        assert!(get_user_identity(&p, uid).await.unwrap().is_none());
        del_user_identity(&p, uid).await.unwrap();
    }

    async fn ttl_of(p: &Pool<RedisConnectionManager>, key: &str) -> i64 {
        let mut conn = get_redis_conn(p).await.unwrap();
        conn.ttl(key).await.unwrap()
    }

    /// 每個裝置各自一張：第二台登入、第二台續期都不能動到第一台。
    #[tokio::test]
    async fn member_refresh_tokens_are_per_device() {
        let Some(p) = pool().await else { return };
        let mid = 9_000_000 + (rand::random::<u32>() % 100_000) as i64;
        let find = |jti: &'static str| find_member_refresh_key(&p, mid, jti);
        assert_eq!(find("phone").await.unwrap(), None);

        set_member_refresh_token(&p, mid, "phone").await.unwrap();
        set_member_refresh_token(&p, mid, "laptop").await.unwrap();
        let phone = find("phone").await.unwrap().expect("第二台登入後仍有效");
        let laptop = find("laptop").await.unwrap().expect("剛登入");
        assert_eq!(find("forged").await.unwrap(), None);

        retire_member_refresh_key(&p, &laptop).await.unwrap();
        assert!(ttl_of(&p, &phone).await > MEMBER_REFRESH_GRACE_SECS as i64);
        assert!(ttl_of(&p, &laptop).await <= MEMBER_REFRESH_GRACE_SECS as i64);
        assert!(find("laptop").await.unwrap().is_some(), "寬限期內仍可用");

        cache_del(&p, &phone).await.unwrap();
        cache_del(&p, &laptop).await.unwrap();
    }

    /// 寬限期只能縮短：拿作廢中的 token 一直換，不能讓它一直活著。
    #[tokio::test]
    async fn retiring_twice_does_not_extend_grace() {
        let Some(p) = pool().await else { return };
        let k = uniq("retire");
        cache_set(&p, &k, "1", 5).await.unwrap();
        retire_member_refresh_key(&p, &k).await.unwrap();
        assert!((1..=5).contains(&ttl_of(&p, &k).await));
        cache_del(&p, &k).await.unwrap();
    }

    /// 改格式前登入的會員（每人一把 key、值是 jti）不能被登出。
    #[tokio::test]
    async fn legacy_member_refresh_token_still_works() {
        let Some(p) = pool().await else { return };
        let mid = 9_000_000 + (rand::random::<u32>() % 100_000) as i64;
        let legacy = legacy_member_refresh_key(mid);
        cache_set(&p, &legacy, "old-jti", 600).await.unwrap();
        assert_eq!(
            find_member_refresh_key(&p, mid, "old-jti").await.unwrap(),
            Some(legacy.clone())
        );
        assert_eq!(
            find_member_refresh_key(&p, mid, "other").await.unwrap(),
            None
        );
        cache_del(&p, &legacy).await.unwrap();
    }

    /// 登入 session 的三個操作必須是一組：set 之後查得到、del 之後查不到。
    /// middleware 每個請求都靠 `get_login_and_identity` 的第一個值判授權，這條錯了就是全站認證錯。
    #[tokio::test]
    async fn user_login_set_check_del() {
        let Some(p) = pool().await else { return };
        let uid = 9_000_000 + (rand::random::<u32>() % 100_000) as i64;
        let logged_in =
            |p, sid| async move { get_login_and_identity(p, uid, sid).await.unwrap().0 };
        assert!(!logged_in(&p, "a").await, "未登入應為 false");
        set_user_login(&p, uid, "a").await.unwrap();
        assert!(logged_in(&p, "a").await, "登入後應為 true");
        del_user_login(&p, uid).await.unwrap();
        assert!(!logged_in(&p, "a").await, "撤銷後應為 false");
    }

    /// 這條就是綁 sid 的目的：同一個 user 已登入，但 sid 不是 Redis 裡那個（自簽 token）→ 不算登入。
    /// 另外確認多裝置各自一個 session、撤銷是全部一起。
    #[tokio::test]
    async fn user_login_is_per_session() {
        let Some(p) = pool().await else { return };
        let uid = 9_000_000 + (rand::random::<u32>() % 100_000) as i64;
        let logged_in =
            |p, sid| async move { get_login_and_identity(p, uid, sid).await.unwrap().0 };
        set_user_login(&p, uid, "phone").await.unwrap();
        assert!(!logged_in(&p, "forged").await, "別的 sid 不可通過");
        set_user_login(&p, uid, "laptop").await.unwrap();
        assert!(logged_in(&p, "phone").await && logged_in(&p, "laptop").await);
        del_user_login(&p, uid).await.unwrap();
        assert!(!logged_in(&p, "phone").await && !logged_in(&p, "laptop").await);
    }

    /// pipeline 的兩個值必須各自對應自己的 key：session 與身分快取是獨立的
    /// （例如改權限只清身分快取、session 仍在），任一邊對錯位就是授權錯亂。
    #[tokio::test]
    async fn login_and_identity_are_read_independently() {
        let Some(p) = pool().await else { return };
        let uid = 9_000_000 + (rand::random::<u32>() % 100_000) as i64;
        let identity = CachedIdentity {
            name: "kawa".to_string(),
            is_super_admin: false,
            permissions: vec!["blog:update".to_string()],
        };

        let (logged_in, cached) = get_login_and_identity(&p, uid, "s").await.unwrap();
        assert!(!logged_in && cached.is_none(), "兩者都沒有");

        set_user_login(&p, uid, "s").await.unwrap();
        let (logged_in, cached) = get_login_and_identity(&p, uid, "s").await.unwrap();
        assert!(logged_in && cached.is_none(), "有 session、快取 miss");

        set_user_identity(&p, uid, &identity).await.unwrap();
        let (logged_in, cached) = get_login_and_identity(&p, uid, "s").await.unwrap();
        assert!(logged_in);
        assert_eq!(cached.expect("應命中").permissions, identity.permissions);

        del_user_login(&p, uid).await.unwrap();
        let (logged_in, cached) = get_login_and_identity(&p, uid, "s").await.unwrap();
        assert!(!logged_in, "撤銷 session 後應為 false");
        assert!(cached.is_some(), "身分快取不受 session 撤銷影響");
        del_user_identity(&p, uid).await.unwrap();
    }

    /// 登入 session 一定要有 TTL —— 欄位與整把 key 都要有。少了欄位 TTL，撤不掉的 session
    /// 永遠有效；少了 key TTL，key 只能靠欄位全部過期才消失。
    #[tokio::test]
    async fn user_login_has_ttl() {
        let Some(p) = pool().await else { return };
        let uid = 9_000_000 + (rand::random::<u32>() % 100_000) as i64;
        set_user_login(&p, uid, "s").await.unwrap();
        let mut conn = get_redis_conn(&p).await.unwrap();
        let key_ttl: i64 = redis::cmd("TTL")
            .arg(login_key(uid))
            .query_async(&mut *conn)
            .await
            .unwrap();
        let field_ttl: Vec<i64> = redis::cmd("HTTL")
            .arg(login_key(uid))
            .arg("FIELDS")
            .arg(1)
            .arg("s")
            .query_async(&mut *conn)
            .await
            .unwrap();
        for ttl in [key_ttl, field_ttl[0]] {
            assert!(
                (1..=LOGIN_TTL_SECS as i64).contains(&ttl),
                "TTL 應在 1..={LOGIN_TTL_SECS}，實際 {ttl}"
            );
        }
        del_user_login(&p, uid).await.unwrap();
    }
}
