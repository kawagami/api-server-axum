use serde::{ser::SerializeStruct, Deserialize, Serialize, Serializer};
use sqlx::FromRow;

/// 內建角色：不可刪除、也不可改權限組（`repositories::roles::ensure_not_built_in` 擋）。
/// 允許改的話，任何有 `role:update` 的人都能把自己所屬的角色補滿權限來自我提權。
/// 前端不另存清單，靠回應裡的 `built_in` 欄位判斷。
const BUILT_IN_ROLES: [&str; 4] = ["guest", "member", "admin", "super_admin"];

pub fn is_built_in_role(name: &str) -> bool {
    BUILT_IN_ROLES.contains(&name)
}

/// 單一對照表同時產生 `Perm` enum、`as_str` 與測試用的 `ALL`，三者不會各改各的。
/// 字串必須與 `permissions` 表的 `resource:action` 逐字相同：打錯不會編譯失敗，
/// 只會讓 `require_permission` 永遠不過（靜默 403）—— 由下方測試對 migrations 核對。
macro_rules! perms {
    ($($variant:ident => $name:literal,)*) => {
        pub enum Perm {
            $($variant,)*
        }

        impl Perm {
            #[cfg(test)]
            pub const ALL: &'static [Perm] = &[$(Perm::$variant,)*];

            pub fn as_str(&self) -> &'static str {
                match self {
                    $(Self::$variant => $name,)*
                }
            }
        }
    };
}

// 對照表刻意對齊，方便逐行核對 permissions 表
#[rustfmt::skip]
perms! {
    RoleRead       => "role:read",
    RoleAssign     => "role:assign",
    RoleCreate     => "role:create",
    RoleUpdate     => "role:update",
    RoleDelete     => "role:delete",
    MemberRead     => "member:read",
    WsRead         => "ws:read",
    LogRead        => "log:read",
    AuditRead      => "audit:read",
    MetricRead     => "metric:read",
    BlogRead       => "blog:read",
    BlogUpdate     => "blog:update",
    BlogDelete     => "blog:delete",
    ImageRead      => "image:read",
    ImageCreate    => "image:create",
    ImageDelete    => "image:delete",
    UserRead       => "user:read",
    UserCreate     => "user:create",
    UserDelete     => "user:delete",
    SettingRead    => "setting:read",
    SettingUpdate  => "setting:update",
    PlatformRead   => "platform:read",
    PlatformUpdate => "platform:update",
    TorrentRead    => "torrent:read",
    TorrentCreate  => "torrent:create",
    TorrentDelete  => "torrent:delete",
    GameRead       => "game:read",
    StatRead       => "stat:read",
    GovTenderRead  => "gov_tender:read",
    VocabRead      => "vocab:read",
    VocabUpdate    => "vocab:update",
    MessageRead    => "message:read",
    MessageDelete  => "message:delete",
    CommentRead    => "comment:read",
    CommentDelete  => "comment:delete",
}

/// 序列化時多帶 `built_in`（由 `name` 推得，不存 DB），所以 Serialize 手寫。
#[derive(Deserialize, FromRow, Clone)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, as = "RoleWire"))]
pub struct Role {
    pub id: i32,
    pub name: String,
    pub description: Option<String>,
}

#[cfg(test)]
#[derive(ts_rs::TS)]
#[ts(rename = "Role")]
#[allow(dead_code)]
struct RoleWire {
    id: i32,
    name: String,
    description: Option<String>,
    built_in: bool,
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
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct Permission {
    pub id: i32,
    pub resource: String,
    pub action: String,
    pub description: Option<String>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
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
    use super::{Perm, Role};
    use std::collections::BTreeSet;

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

    /// migrations 依序套用後 `permissions` 表裡剩下的 `resource:action`。
    /// 只認本 repo migrations 實際用過的兩種寫法：INSERT 的 `('res', 'act'` 元組，
    /// 與 DELETE 的元組或 `resource = 'res' AND action = 'act'`。
    fn seeded_permissions() -> BTreeSet<String> {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/migrations");
        let mut files: Vec<_> = std::fs::read_dir(dir)
            .expect("讀 migrations")
            .map(|e| e.expect("目錄項").path())
            .filter(|p| p.to_string_lossy().ends_with(".up.sql"))
            .collect();
        files.sort();

        let tuple =
            regex::Regex::new(r"\(\s*(?:\d+\s*,\s*)?'([a-z_]+)'\s*,\s*'([a-z_]+)'").unwrap();
        let eq = regex::Regex::new(r"resource\s*=\s*'([a-z_]+)'\s+AND\s+action\s*=\s*'([a-z_]+)'")
            .unwrap();
        let mut set = BTreeSet::new();
        for file in files {
            let sql = std::fs::read_to_string(&file).expect("讀 migration");
            for stmt in sql.split(';') {
                // 去掉註解，免得註解裡的範例元組被當成資料
                let stmt: String = stmt
                    .lines()
                    .filter(|l| !l.trim_start().starts_with("--"))
                    .collect::<Vec<_>>()
                    .join("\n");
                let target = stmt.contains("public.permissions") || stmt.contains(" permissions");
                if !target || stmt.contains("role_permissions") {
                    continue;
                }
                let key = |c: regex::Captures| format!("{}:{}", &c[1], &c[2]);
                if stmt.contains("INSERT INTO") {
                    set.extend(tuple.captures_iter(&stmt).map(key));
                } else if stmt.contains("DELETE FROM") {
                    for k in tuple
                        .captures_iter(&stmt)
                        .chain(eq.captures_iter(&stmt))
                        .map(key)
                    {
                        set.remove(&k);
                    }
                }
            }
        }
        set
    }

    /// `Perm` 的字串必須逐一存在於 permissions 表；反過來表裡也不該有沒對應 `Perm` 的列
    /// （勾得下去但沒有任何 require_permission 比對它，勾了什麼都不會發生）
    #[test]
    fn perm_strings_match_seeded_permissions() {
        let seeded = seeded_permissions();
        let code: BTreeSet<String> = Perm::ALL.iter().map(|p| p.as_str().to_string()).collect();
        assert_eq!(code.len(), Perm::ALL.len(), "Perm 字串重複");
        let missing: Vec<_> = code.difference(&seeded).collect();
        let orphan: Vec<_> = seeded.difference(&code).collect();
        assert!(
            missing.is_empty(),
            "Perm 有、permissions 表沒有（會靜默 403）：{missing:?}"
        );
        assert!(
            orphan.is_empty(),
            "permissions 表有、Perm 沒有（孤兒權限）：{orphan:?}"
        );
    }
}
