use crate::{
    errors::{AppError, AuthError, RequestError},
    structs::roles::Perm,
};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct Claims {
    pub exp: usize,
    pub iat: usize,
    pub sub: String,
    pub role: String,
    /// admin 登入 session id（`user:login:{id}` hash 的欄位名），member token 沒有。
    ///
    /// 存在理由：web-server 與這裡共用 `kawa.env`，容器環境裡有 `JWT_SECRET`（程式不讀；HS256 對稱，拿到就能簽）。session 只認 user id 時，
    /// 前端被打穿的人可以在管理員在線期間自簽 `sub=<id>, role=admin` 直接通過；綁上 sid 之後
    /// 自簽的 token 對不上 Redis 裡的欄位，而前端碰不到 valkey（compose `data` 網路）。
    ///
    /// ⚠️ 刻意叫 `sid` 不叫 `jti`：`RefreshClaims` 的必填欄位是 `jti`，admin token 若也帶
    /// `jti` 就能被當成 refresh token 解開（互相冒用只靠必填欄位擋，見 `services::oauth` 測試）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sid: Option<String>,
}

/// admin 這次請求所屬的登入 session id，由 `middleware::auth::authorize_and_load` 塞入；
/// 只有 `POST /admin/auth/refresh` 用得到（續期同一個 session）。
#[derive(Clone, Debug)]
pub struct AdminSessionId(pub String);

#[derive(Serialize, Deserialize)]
pub struct RefreshClaims {
    pub exp: usize,
    pub iat: usize,
    pub sub: String,
    pub jti: String,
}

#[derive(Deserialize)]
pub struct SignInData {
    pub name: String,
    pub password: String,
}

/// admin 登入（密碼 / passkey）與續期的回應。
///
/// 刻意包成物件、不回裸 JSON 字串：根節點是字串就再也加不了欄位（`expires_in` 之類）。
/// 欄位名對齊 member 的 `TokenResponse.access_token`；admin 沒有 refresh token
/// （續期是拿仍有效的 access token 換新的）。
#[derive(Serialize)]
pub struct AdminTokenResponse {
    pub access_token: String,
}

/// `GET /admin/auth/me`
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct MeResponse {
    pub id: i64,
    pub name: String,
    pub permissions: Vec<String>,
    /// 後台側欄顯示身分用（超級管理員 / 管理員）；權限判斷仍一律看 permissions
    pub is_super_admin: bool,
}

#[derive(Deserialize)]
pub struct ChangePasswordData {
    pub current_password: String,
    pub new_password: String,
}

/// 認證用身分快取的內容（Redis `user:identity:{id}`）。
///
/// 三個值一起存：只快取權限的話，命中也還要打一次 PG 拿 `name` / `is_super_admin`，
/// 而 `/admin/*` 的每個請求都會走這條。三個值的失效條件完全相同（`set_user_roles` /
/// `set_role_permissions` / `delete_user` / `delete_role`），沒有理由分兩份存。
///
/// ⚠️ **`name` 能被快取的前提是 `users.name` 不可變**（全 repo 只有 password 有 UPDATE）。
/// 哪天加了改名端點，那支必須呼叫 `redis::invalidate_user_identity`。
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CachedIdentity {
    pub name: String,
    pub is_super_admin: bool,
    pub permissions: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct AuthenticatedUser {
    pub id: i64,
    /// 登入識別 + 顯示用（稽核 / WS / torrent created_by）；不再用 email
    pub name: String,
    pub permissions: Vec<String>,
    /// super_admin 角色 → 資料隔離下看得到/管得到所有 admin 的資料
    pub is_super_admin: bool,
}

impl AuthenticatedUser {
    pub fn has_permission(&self, perm: Perm) -> bool {
        self.permissions.iter().any(|p| p == perm.as_str())
    }

    pub fn require_permission(&self, perm: Perm) -> Result<(), AppError> {
        if self.has_permission(perm) {
            Ok(())
        } else {
            Err(AppError::AuthError(AuthError::Forbidden))
        }
    }

    /// 資料隔離用的擁有者過濾值：super_admin 回 None（看全部），否則回 Some(自己的 id)。
    pub fn owner_filter(&self) -> Option<i64> {
        if self.is_super_admin {
            None
        } else {
            Some(self.id)
        }
    }

    /// 是否可存取某筆資料：super_admin 全可；否則擁有者須為自己。
    pub fn can_access(&self, owner_id: Option<i64>) -> bool {
        self.is_super_admin || owner_id == Some(self.id)
    }

    /// 非擁有者（且非 super_admin）→ 回 NotFound（不洩漏他人資源存在）。
    pub fn require_owner(&self, owner_id: Option<i64>) -> Result<(), AppError> {
        if self.can_access(owner_id) {
            Ok(())
        } else {
            Err(AppError::RequestError(RequestError::NotFound))
        }
    }
}
