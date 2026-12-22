use crate::{
    errors::{AppError, AuthError, RequestError, SystemError},
    repositories::{members, redis},
    state::AppState,
    state::Settings,
    structs::auth::{Claims, RefreshClaims},
    structs::config::AppConfig,
    utils::reqwest::{read_json, send_checked, send_checked_or, upstream_error},
};
use bb8::Pool as RedisPool;
use bb8_redis::RedisConnectionManager;
use chrono::{Duration, Utc};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::Deserialize;
use std::time::{Duration as StdDuration, Instant};
use uuid::Uuid;

/// GitHub API 規定要帶 User-Agent，沒帶一律 403
const GITHUB_USER_AGENT: &str = "kawa-web";

struct OAuthConfig {
    client_id: String,
    client_secret: String,
    redirect_url: String,
    auth_url: &'static str,
    token_url: &'static str,
}

pub enum OAuthProvider {
    Google,
    GitHub,
    Line,
}

impl OAuthProvider {
    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "google" => Some(Self::Google),
            "github" => Some(Self::GitHub),
            "line" => Some(Self::Line),
            _ => None,
        }
    }

    fn config_from(
        &self,
        config: &AppConfig,
        settings: &Settings,
    ) -> Result<OAuthConfig, AppError> {
        let (client_secret, id_key, redirect_key, auth_url, token_url) = match self {
            Self::Google => (
                &config.oauth_google.client_secret,
                "google_client_id",
                "google_redirect_url",
                "https://accounts.google.com/o/oauth2/v2/auth",
                "https://oauth2.googleapis.com/token",
            ),
            Self::GitHub => (
                &config.oauth_github.client_secret,
                "github_client_id",
                "github_redirect_url",
                "https://github.com/login/oauth/authorize",
                "https://github.com/login/oauth/access_token",
            ),
            Self::Line => (
                &config.oauth_line.client_secret,
                "line_client_id",
                "line_redirect_url",
                "https://access.line.me/oauth2/v2.1/authorize",
                "https://api.line.me/oauth2/v2.1/token",
            ),
        };

        // 沒填 client_id = 這個站沒開這種登入，對外就是「沒有這個東西」，不是伺服器故障。
        // 填了 client_id 卻缺 redirect_url 才是設定漏了，下面照樣回 500。
        let client_id = settings
            .get(id_key)
            .filter(|v| !v.is_empty())
            .ok_or(RequestError::NotFound)?;

        let redirect_url = settings
            .get(redirect_key)
            .filter(|v| !v.is_empty())
            .ok_or_else(|| {
                AppError::SystemError(SystemError::Internal(format!(
                    "{} not configured",
                    redirect_key
                )))
            })?;

        Ok(OAuthConfig {
            client_id,
            client_secret: client_secret.clone(),
            redirect_url,
            auth_url,
            token_url,
        })
    }

    // 啟動時檢查 client_id（DB）與 client_secret（env）是否成對，缺一邊只會在
    // token exchange 時才爆，提早警告
    pub fn warn_if_partially_configured(config: &AppConfig, settings: &Settings) {
        for provider in [Self::Google, Self::GitHub, Self::Line] {
            let (secret, id_key) = match provider {
                Self::Google => (&config.oauth_google.client_secret, "google_client_id"),
                Self::GitHub => (&config.oauth_github.client_secret, "github_client_id"),
                Self::Line => (&config.oauth_line.client_secret, "line_client_id"),
            };
            let has_id = settings.get(id_key).is_some_and(|v| !v.is_empty());
            let has_secret = !secret.is_empty();
            if has_id != has_secret {
                tracing::warn!(
                    "OAuth {} 設定不完整：client_id {}、client_secret {}",
                    provider.name(),
                    if has_id { "已設定" } else { "缺少" },
                    if has_secret { "已設定" } else { "缺少" },
                );
            }
        }
    }

    pub fn name(&self) -> &'static str {
        match self {
            Self::Google => "google",
            Self::GitHub => "github",
            Self::Line => "line",
        }
    }
}

pub fn get_oauth_url(
    state_value: &str,
    provider: &OAuthProvider,
    config: &AppConfig,
    settings: &Settings,
) -> Result<String, AppError> {
    let cfg = provider.config_from(config, settings)?;

    let scope = match provider {
        OAuthProvider::Google => "openid email profile",
        OAuthProvider::GitHub => "read:user user:email",
        OAuthProvider::Line => "profile",
    };

    let encode = |s: &str| form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>();

    Ok(format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}",
        cfg.auth_url,
        encode(&cfg.client_id),
        encode(&cfg.redirect_url),
        encode(scope),
        encode(state_value),
    ))
}

pub async fn generate_oauth_url(
    state: &AppState,
    provider: &OAuthProvider,
) -> Result<String, AppError> {
    let redis_pool = state.get_redis_pool();
    let config = state.get_config();
    let settings = &state.get_settings();
    let state_value = Uuid::new_v4().to_string();
    let url = get_oauth_url(&state_value, provider, config, settings)?;
    redis::set_oauth_state(redis_pool, &state_value).await?;
    Ok(url)
}

/// exchange 總耗時超過這個值就記一筆 WARN（平常 0.2～0.3 秒）
const EXCHANGE_SLOW: StdDuration = StdDuration::from_secs(3);

/// exchange 各步耗時。2026-12-22 前端等 10 秒斷線、這支 handler 被 drop，什麼都沒留下，
/// 事後查不出卡在哪一步 —— 所以記錄**放在 Drop**：函式結尾的 log 在被丟掉時根本跑不到。
/// - 正常結束：[`settle`](Self::settle) 之後總耗時超過 [`EXCHANGE_SLOW`] 才記 WARN（附各步耗時）
/// - 中途被丟掉（呼叫端斷線）：Drop 記 WARN，含卡住的那一步與它已經跑了多久
struct ExchangeTimer {
    provider: &'static str,
    started: Instant,
    step: &'static str,
    step_started: Instant,
    done: Vec<(&'static str, StdDuration)>,
    settled: bool,
}

impl ExchangeTimer {
    fn new(provider: &'static str) -> Self {
        let now = Instant::now();
        Self {
            provider,
            started: now,
            step: "state",
            step_started: now,
            done: Vec::new(),
            settled: false,
        }
    }

    /// 目前這步結束、進入 `next`
    fn next(&mut self, next: &'static str) {
        let now = Instant::now();
        self.done.push((self.step, now - self.step_started));
        self.step = next;
        self.step_started = now;
    }

    /// 函式跑完（成功或回錯誤）。錯誤本身由 `AppError` 記，這裡只補「慢在哪」
    fn settle(&mut self, ok: bool) {
        self.settled = true;
        self.done.push((self.step, self.step_started.elapsed()));
        let total = self.started.elapsed();
        if total >= EXCHANGE_SLOW {
            tracing::warn!(
                provider = self.provider,
                total_ms = total.as_millis() as u64,
                ok,
                steps = %format_steps(&self.done),
                "OAuth exchange 偏慢"
            );
        }
    }
}

impl Drop for ExchangeTimer {
    fn drop(&mut self) {
        if self.settled {
            return;
        }
        tracing::warn!(
            provider = self.provider,
            total_ms = self.started.elapsed().as_millis() as u64,
            stuck_at = self.step,
            stuck_ms = self.step_started.elapsed().as_millis() as u64,
            steps = %format_steps(&self.done),
            "OAuth exchange 中途被取消（呼叫端斷線）"
        );
    }
}

/// `state=2ms token=180ms userinfo=95ms`
fn format_steps(steps: &[(&'static str, StdDuration)]) -> String {
    steps
        .iter()
        .map(|(name, d)| format!("{name}={}ms", d.as_millis()))
        .collect::<Vec<_>>()
        .join(" ")
}

pub async fn exchange_code(
    state: &AppState,
    provider: &OAuthProvider,
    code: &str,
    state_param: &str,
) -> Result<(String, String), AppError> {
    let mut timer = ExchangeTimer::new(provider.name());
    let result = exchange_code_steps(state, provider, code, state_param, &mut timer).await;
    timer.settle(result.is_ok());
    result
}

async fn exchange_code_steps(
    state: &AppState,
    provider: &OAuthProvider,
    code: &str,
    state_param: &str,
    timer: &mut ExchangeTimer,
) -> Result<(String, String), AppError> {
    let pool = state.get_pool();
    let redis_pool = state.get_redis_pool();
    let config = state.get_config();
    let settings = &state.get_settings();
    let client = state.get_http_client();
    let valid = redis::consume_oauth_state(redis_pool, state_param).await?;
    if !valid {
        return Err(AppError::AuthError(AuthError::InvalidToken));
    }

    let cfg = provider.config_from(config, settings)?;
    timer.next("token");
    let token_res = exchange_code_for_token(client, &cfg, code).await?;
    timer.next("userinfo");
    let user_info = fetch_user_info(client, provider, &token_res.access_token).await?;

    timer.next("db");
    let member_id = members::find_or_create_by_oauth(
        pool,
        provider.name(),
        &user_info.provider_id,
        &user_info.name,
        user_info.email.as_deref(),
        user_info.avatar_url.as_deref(),
    )
    .await?;

    timer.next("tokens");
    issue_tokens(redis_pool, config, member_id).await
}

pub async fn refresh_member_token(
    state: &AppState,
    refresh_token_jwt: &str,
) -> Result<(String, String), AppError> {
    let redis_pool = state.get_redis_pool();
    let config = state.get_config();
    let refresh_claims = decode_refresh_jwt(refresh_token_jwt, &config.jwt_secret)?;
    let member_id: i64 = refresh_claims
        .sub
        .parse()
        .map_err(|_| AppError::AuthError(AuthError::InvalidToken))?;

    let old_key = redis::find_member_refresh_key(redis_pool, member_id, &refresh_claims.jti)
        .await?
        .ok_or(AppError::AuthError(AuthError::Unauthorized))?;

    // 先發新的再作廢舊的：反過來的話，發新的失敗會員就被登出了
    let tokens = issue_tokens(redis_pool, config, member_id).await?;
    redis::retire_member_refresh_key(redis_pool, &old_key).await?;
    Ok(tokens)
}

async fn issue_tokens(
    redis_pool: &RedisPool<RedisConnectionManager>,
    config: &AppConfig,
    member_id: i64,
) -> Result<(String, String), AppError> {
    let jti = Uuid::new_v4().to_string();
    redis::set_member_refresh_token(redis_pool, member_id, &jti).await?;

    let access_token = encode_member_jwt(member_id, &config.jwt_secret)?;
    let refresh_token = encode_refresh_jwt(member_id, &jti, &config.jwt_secret)?;

    Ok((access_token, refresh_token))
}

fn encode_member_jwt(member_id: i64, jwt_secret: &str) -> Result<String, AppError> {
    let now = Utc::now();
    let claim = Claims {
        iat: now.timestamp() as usize,
        exp: (now + Duration::hours(1)).timestamp() as usize,
        sub: member_id.to_string(),
        role: "member".to_string(),
        sid: None,
    };

    EncodingKey::from_secret(jwt_secret.as_ref())
        .and_then(|key| encode(&Header::default(), &claim, &key))
        .map_err(|_| AppError::AuthError(AuthError::InvalidToken))
}

fn encode_refresh_jwt(member_id: i64, jti: &str, jwt_secret: &str) -> Result<String, AppError> {
    let now = Utc::now();
    let claim = RefreshClaims {
        iat: now.timestamp() as usize,
        exp: (now + Duration::days(30)).timestamp() as usize,
        sub: member_id.to_string(),
        jti: jti.to_string(),
    };

    EncodingKey::from_secret(jwt_secret.as_ref())
        .and_then(|key| encode(&Header::default(), &claim, &key))
        .map_err(|_| AppError::AuthError(AuthError::InvalidToken))
}

fn decode_refresh_jwt(jwt: &str, jwt_secret: &str) -> Result<RefreshClaims, AppError> {
    DecodingKey::from_secret(jwt_secret.as_ref())
        .and_then(|key| decode::<RefreshClaims>(jwt, &key, &Validation::default()))
        .map(|t| t.claims)
        .map_err(|e| match e.kind() {
            jsonwebtoken::errors::ErrorKind::ExpiredSignature => {
                AppError::AuthError(AuthError::TokenExpired)
            }
            _ => AppError::AuthError(AuthError::InvalidToken),
        })
}

struct ProviderTokenResponse {
    access_token: String,
}

struct OAuthUserInfo {
    provider_id: String,
    name: String,
    email: Option<String>,
    avatar_url: Option<String>,
}

async fn exchange_code_for_token(
    client: &reqwest::Client,
    cfg: &OAuthConfig,
    code: &str,
) -> Result<ProviderTokenResponse, AppError> {
    let params = [
        ("client_id", cfg.client_id.as_str()),
        ("client_secret", cfg.client_secret.as_str()),
        ("code", code),
        ("redirect_uri", cfg.redirect_url.as_str()),
        ("grant_type", "authorization_code"),
    ];

    let request = client
        .post(cfg.token_url)
        .header("Accept", "application/json")
        .form(&params);
    let response = send_checked_or(request, |status, body| {
        if status != reqwest::StatusCode::BAD_REQUEST {
            return None;
        }
        invalid_code_error(&serde_json::from_str(body).ok()?)
    })
    .await?;
    let body: serde_json::Value = read_json(response).await?;

    // GitHub 換 token 失敗時回 **200** + `{"error": "bad_verification_code", …}`，
    // 狀態碼擋不到：code 無效的照上面同樣處理，其餘從缺 access_token 判斷（body 進 log 才看得出是哪種錯）
    if let Some(err) = invalid_code_error(&body) {
        return Err(err);
    }
    let access_token = body["access_token"]
        .as_str()
        .ok_or_else(|| upstream_error("OAuth token 回應缺 access_token", &body.to_string()))?
        .to_string();

    Ok(ProviderTokenResponse { access_token })
}

/// provider 回「code 無效」的錯誤碼：標準 OAuth（Google、LINE）是 400 + `invalid_grant`
/// （RFC 6749 §5.2），GitHub 是 200 + `bad_verification_code`
const INVALID_CODE_ERRORS: [&str; 2] = ["invalid_grant", "bad_verification_code"];

/// code 本身無效（假的、過期、已換過）是請求端帶來的錯，不是上游故障：回 401 + 記 WARN，
/// 不以 502 + ERROR 洗掉錯誤清單。其他錯誤碼（`invalid_client`、`redirect_uri_mismatch`
/// 這類我方設定錯）照舊 `UpstreamError`
fn invalid_code_error(body: &serde_json::Value) -> Option<AppError> {
    let code = body["error"].as_str()?;
    if !INVALID_CODE_ERRORS.contains(&code) {
        return None;
    }
    let description = body["error_description"].as_str().unwrap_or("");
    tracing::warn!("OAuth code 無效: {code}（{description}）");
    Some(AppError::AuthError(AuthError::InvalidToken))
}

async fn fetch_user_info(
    client: &reqwest::Client,
    provider: &OAuthProvider,
    access_token: &str,
) -> Result<OAuthUserInfo, AppError> {
    match provider {
        OAuthProvider::Google => fetch_google_user(client, access_token).await,
        OAuthProvider::GitHub => fetch_github_user(client, access_token).await,
        OAuthProvider::Line => fetch_line_user(client, access_token).await,
    }
}

async fn fetch_google_user(
    client: &reqwest::Client,
    access_token: &str,
) -> Result<OAuthUserInfo, AppError> {
    #[derive(Deserialize)]
    struct GoogleUser {
        sub: String,
        name: String,
        email: Option<String>,
        picture: Option<String>,
    }

    let user: GoogleUser = read_json(
        send_checked(
            client
                .get("https://www.googleapis.com/oauth2/v3/userinfo")
                .bearer_auth(access_token),
        )
        .await?,
    )
    .await?;

    Ok(OAuthUserInfo {
        provider_id: user.sub,
        name: user.name,
        email: user.email,
        avatar_url: user.picture,
    })
}

async fn fetch_github_user(
    client: &reqwest::Client,
    access_token: &str,
) -> Result<OAuthUserInfo, AppError> {
    #[derive(Deserialize)]
    struct GitHubUser {
        id: i64,
        name: Option<String>,
        email: Option<String>,
        avatar_url: Option<String>,
        login: String,
    }

    let user: GitHubUser = read_json(
        send_checked(
            client
                .get("https://api.github.com/user")
                .bearer_auth(access_token)
                .header("User-Agent", GITHUB_USER_AGENT),
        )
        .await?,
    )
    .await?;

    let email = if user.email.is_some() {
        user.email
    } else {
        fetch_github_primary_email(client, access_token)
            .await
            .unwrap_or(None)
    };

    Ok(OAuthUserInfo {
        provider_id: user.id.to_string(),
        name: user.name.unwrap_or(user.login),
        email,
        avatar_url: user.avatar_url,
    })
}

async fn fetch_github_primary_email(
    client: &reqwest::Client,
    access_token: &str,
) -> Result<Option<String>, AppError> {
    #[derive(Deserialize)]
    struct GitHubEmail {
        email: String,
        primary: bool,
        verified: bool,
    }

    let emails: Vec<GitHubEmail> = read_json(
        send_checked(
            client
                .get("https://api.github.com/user/emails")
                .bearer_auth(access_token)
                .header("User-Agent", GITHUB_USER_AGENT),
        )
        .await?,
    )
    .await?;

    Ok(emails
        .into_iter()
        .find(|e| e.primary && e.verified)
        .map(|e| e.email))
}

async fn fetch_line_user(
    client: &reqwest::Client,
    access_token: &str,
) -> Result<OAuthUserInfo, AppError> {
    #[derive(Deserialize)]
    struct LineProfile {
        #[serde(rename = "userId")]
        user_id: String,
        #[serde(rename = "displayName")]
        display_name: String,
        #[serde(rename = "pictureUrl")]
        picture_url: Option<String>,
    }

    let profile: LineProfile = read_json(
        send_checked(
            client
                .get("https://api.line.me/v2/profile")
                .bearer_auth(access_token),
        )
        .await?,
    )
    .await?;

    Ok(OAuthUserInfo {
        provider_id: profile.user_id,
        name: profile.display_name,
        email: None,
        avatar_url: profile.picture_url,
    })
}

/// access token 與 refresh token 用同一把 `JWT_SECRET` 簽，互相冒用**只靠 struct 欄位必填**擋著：
/// `Claims` 必須有 `role`、`RefreshClaims` 必須有 `jti`，缺欄位 decode 就失敗。
/// 哪天有人給 `role` 加 `#[serde(default)]`，30 天的 refresh token 就能當 access token 用 ——
/// 編譯照過、行為零徵兆，只有這組測試會紅。
#[cfg(test)]
mod tests {
    use super::*;
    use crate::middleware::auth::decode_jwt;

    const SECRET: &str = "test-secret";

    #[test]
    fn format_steps_lists_each_step_in_ms() {
        let steps = [
            ("state", StdDuration::from_millis(2)),
            ("token", StdDuration::from_millis(180)),
            ("userinfo", StdDuration::from_micros(95_400)),
        ];
        assert_eq!(format_steps(&steps), "state=2ms token=180ms userinfo=95ms");
        assert_eq!(format_steps(&[]), "");
    }

    /// 每一步都要被記到：漏了 `next()` 的話，下一步的耗時會算進上一步，WARN 指錯地方
    #[test]
    fn timer_records_every_step_once_settled() {
        let mut t = ExchangeTimer::new("google");
        for step in ["token", "userinfo", "db", "tokens"] {
            t.next(step);
        }
        t.settle(true);
        let names: Vec<_> = t.done.iter().map(|(n, _)| *n).collect();
        assert_eq!(names, ["state", "token", "userinfo", "db", "tokens"]);
        assert!(t.settled, "settle 後 Drop 不該再記「中途被取消」");
    }

    #[test]
    fn invalid_code_is_auth_error_but_config_errors_stay_upstream() {
        let google = serde_json::json!({ "error": "invalid_grant", "error_description": "Malformed auth code." });
        let github = serde_json::json!({ "error": "bad_verification_code" });
        for body in [google, github] {
            assert!(matches!(
                invalid_code_error(&body),
                Some(AppError::AuthError(AuthError::InvalidToken))
            ));
        }
        for body in [
            serde_json::json!({ "error": "invalid_client" }),
            serde_json::json!({ "error": "redirect_uri_mismatch" }),
            serde_json::json!({ "access_token": "x" }),
        ] {
            assert!(invalid_code_error(&body).is_none(), "{body}");
        }
    }

    #[test]
    fn refresh_token_is_not_an_access_token() {
        let refresh = encode_refresh_jwt(42, "some-jti", SECRET).expect("簽發失敗");
        assert!(matches!(
            decode_jwt(refresh, SECRET),
            Err(AppError::AuthError(AuthError::InvalidToken))
        ));
    }

    #[test]
    fn access_token_is_not_a_refresh_token() {
        let access = encode_member_jwt(42, SECRET).expect("簽發失敗");
        assert!(matches!(
            decode_refresh_jwt(&access, SECRET),
            Err(AppError::AuthError(AuthError::InvalidToken))
        ));
    }

    /// 對照組：同一把 secret 簽的兩種 token 各自都解得開，上面兩條失敗才是因為型別不符
    #[test]
    fn each_token_decodes_as_its_own_kind() {
        let access = encode_member_jwt(42, SECRET).expect("簽發失敗");
        assert_eq!(
            decode_jwt(access, SECRET).expect("access").claims.role,
            "member"
        );
        let refresh = encode_refresh_jwt(42, "some-jti", SECRET).expect("簽發失敗");
        assert_eq!(
            decode_refresh_jwt(&refresh, SECRET).expect("refresh").jti,
            "some-jti"
        );
    }

    /// admin token 帶的是 `sid` 不是 `jti`，所以同樣不能拿去 `/oauth/refresh` 換會員 token
    #[test]
    fn admin_token_is_not_a_refresh_token() {
        let admin = crate::services::auth::encode_jwt(1, "session-1", SECRET).expect("簽發失敗");
        assert!(matches!(
            decode_refresh_jwt(&admin, SECRET),
            Err(AppError::AuthError(AuthError::InvalidToken))
        ));
    }
}
