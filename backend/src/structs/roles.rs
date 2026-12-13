use serde::{ser::SerializeStruct, Deserialize, Serialize, Serializer};
use sqlx::FromRow;

/// 內建角色：不可刪除、也不可改權限組（`repositories::roles::ensure_not_built_in` 擋）。
/// 允許改的話，任何有 `role:update` 的人都能把自己所屬的角色補滿權限來自我提權。
/// 前端不另存清單，靠回應裡的 `built_in` 欄位判斷。
const BUILT_IN_ROLES: [&str; 4] = ["guest", "member", "admin", "super_admin"];

pub fn is_built_in_role(name: &str) -> bool {
    BUILT_IN_ROLES.contains(&name)
}

pub enum Perm {
    RoleRead,
    RoleAssign,
    RoleCreate,
    RoleUpdate,
    RoleDelete,
    MemberRead,
    WsRead,
    LogRead,
    AuditRead,
    MetricRead,
    BlogRead,
    BlogUpdate,
    BlogDelete,
    ImageRead,
    ImageCreate,
    ImageDelete,
    StockRead,
    StockUpdate,
    UserRead,
    UserCreate,
    UserDelete,
    SettingRead,
    SettingUpdate,
    PlatformRead,
    PlatformUpdate,
    TorrentRead,
    TorrentCreate,
    TorrentDelete,
    GameRead,
    StatRead,
    GovTenderRead,
    VocabRead,
    VocabUpdate,
    MessageRead,
    MessageDelete,
    CommentRead,
    CommentDelete,
}

impl Perm {
    // 對照表刻意對齊，方便逐行核對 permissions 表
    #[rustfmt::skip]
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::RoleRead    => "role:read",
            Self::RoleAssign  => "role:assign",
            Self::RoleCreate  => "role:create",
            Self::RoleUpdate  => "role:update",
            Self::RoleDelete  => "role:delete",
            Self::MemberRead  => "member:read",
            Self::WsRead      => "ws:read",
            Self::LogRead     => "log:read",
            Self::AuditRead   => "audit:read",
            Self::MetricRead  => "metric:read",
            Self::BlogRead    => "blog:read",
            Self::BlogUpdate  => "blog:update",
            Self::BlogDelete  => "blog:delete",
            Self::ImageRead   => "image:read",
            Self::ImageCreate => "image:create",
            Self::ImageDelete => "image:delete",
            Self::StockRead   => "stock:read",
            Self::StockUpdate => "stock:update",
            Self::UserRead       => "user:read",
            Self::UserCreate     => "user:create",
            Self::UserDelete     => "user:delete",
            Self::SettingRead    => "setting:read",
            Self::SettingUpdate  => "setting:update",
            Self::PlatformRead   => "platform:read",
            Self::PlatformUpdate => "platform:update",
            Self::TorrentRead    => "torrent:read",
            Self::TorrentCreate  => "torrent:create",
            Self::TorrentDelete  => "torrent:delete",
            Self::GameRead       => "game:read",
            Self::StatRead       => "stat:read",
            Self::GovTenderRead  => "gov_tender:read",
            Self::VocabRead      => "vocab:read",
            Self::VocabUpdate    => "vocab:update",
            Self::MessageRead    => "message:read",
            Self::MessageDelete  => "message:delete",
            Self::CommentRead    => "comment:read",
            Self::CommentDelete  => "comment:delete",
        }
    }
}

/// 序列化時多帶 `built_in`（由 `name` 推得，不存 DB），所以 Serialize 手寫。
#[derive(Deserialize, FromRow, Clone)]
pub struct Role {
    pub id: i32,
    pub name: String,
    pub description: Option<String>,
}

impl Serialize for Role {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut s = serializer.serialize_struct("Role", 4)?;
        s.serialize_field("id", &self.id)?;
        s.serialize_field("name", &self.name)?;
        s.serialize_field("description", &self.description)?;
        s.serialize_field("built_in", &is_built_in_role(&self.name))?;
        s.end()
    }
}

#[derive(Serialize, Deserialize, FromRow, Clone)]
pub struct Permission {
    pub id: i32,
    pub resource: String,
    pub action: String,
    pub description: Option<String>,
}

#[derive(Serialize)]
pub struct RoleWithPermissions {
    pub id: i32,
    pub name: String,
    pub description: Option<String>,
    pub built_in: bool,
    pub permissions: Vec<Permission>,
}

#[derive(Deserialize)]
pub struct NewRole {
    pub name: String,
    pub description: Option<String>,
}

#[derive(Deserialize)]
pub struct SetRolePermissions {
    pub permission_ids: Vec<i32>,
}

#[derive(Deserialize)]
pub struct SetUserRoles {
    pub role_ids: Vec<i32>,
}

#[cfg(test)]
mod tests {
    use super::Role;

    /// 前端靠這欄藏刪除鈕、把權限晶片設成唯讀；少了它內建角色會顯示成可改
    #[test]
    fn role_serializes_built_in_flag() {
        let role = |name: &str| Role {
            id: 1,
            name: name.into(),
            description: None,
        };
        let json = |r: Role| serde_json::to_value(r).expect("序列化");
        assert_eq!(json(role("super_admin"))["built_in"], true);
        assert_eq!(json(role("editor"))["built_in"], false);
        assert_eq!(json(role("editor"))["name"], "editor");
    }
}
