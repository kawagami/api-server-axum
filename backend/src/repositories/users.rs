use crate::{
    errors::{conflict_if_duplicate, AppError, RequestError},
    structs::{
        roles::Role,
        users::{NewUser, User},
    },
};
use sqlx::{FromRow, Pool, Postgres};
use std::collections::HashMap;

pub async fn get_users(pool: &Pool<Postgres>) -> Result<Vec<User>, AppError> {
    Ok(
        sqlx::query_as("SELECT id, name, email FROM users ORDER BY id")
            .fetch_all(pool)
            .await?,
    )
}

#[derive(FromRow)]
struct UserRoleRow {
    user_id: i64,
    #[sqlx(flatten)]
    role: Role,
}

/// 所有管理員的角色，一支查詢撈齊（user_id → 依 role id 排序的角色）。沒有角色的人不在 map 裡。
pub async fn get_roles_by_user(pool: &Pool<Postgres>) -> Result<HashMap<i64, Vec<Role>>, AppError> {
    let rows: Vec<UserRoleRow> = sqlx::query_as(
        "SELECT ur.user_id, r.id, r.name, r.description
         FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id
         ORDER BY ur.user_id, r.id",
    )
    .fetch_all(pool)
    .await?;
    let mut map: HashMap<i64, Vec<Role>> = HashMap::new();
    for row in rows {
        map.entry(row.user_id).or_default().push(row.role);
    }
    Ok(map)
}

/// 認證 middleware 用：以 id 一次查出 (name, 是否 super_admin)。
/// 找不到（帳號已刪但 token/session 未過期）回 None。
pub async fn get_identity_by_id(
    pool: &Pool<Postgres>,
    id: i64,
) -> Result<Option<(String, bool)>, AppError> {
    Ok(sqlx::query_as(
        r#"
        SELECT u.name,
               EXISTS (
                   SELECT 1 FROM user_roles ur
                   JOIN roles r ON ur.role_id = r.id
                   WHERE ur.user_id = u.id AND r.name = 'super_admin'
               ) AS is_super_admin
        FROM users u
        WHERE u.id = $1
        "#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await?)
}

/// 登入用：以 name（唯一）查出 (id, password hash)；帳號不存在回 None。
pub async fn get_credentials_by_name(
    pool: &Pool<Postgres>,
    name: &str,
) -> Result<Option<(i64, String)>, AppError> {
    Ok(
        sqlx::query_as("SELECT id, password FROM users WHERE name = $1 LIMIT 1")
            .bind(name)
            .fetch_optional(pool)
            .await?,
    )
}

/// passkey 註冊 begin 用：以 id 查出 (webauthn user handle, name)。
pub async fn get_webauthn_identity_by_id(
    pool: &Pool<Postgres>,
    id: i64,
) -> Result<Option<(uuid::Uuid, String)>, AppError> {
    Ok(
        sqlx::query_as("SELECT webauthn_user_handle, name FROM users WHERE id = $1")
            .bind(id)
            .fetch_optional(pool)
            .await?,
    )
}

/// passkey 登入 finish 用：以 user handle 反查 user id。
pub async fn get_id_by_webauthn_handle(
    pool: &Pool<Postgres>,
    handle: uuid::Uuid,
) -> Result<Option<i64>, AppError> {
    Ok(
        sqlx::query_scalar("SELECT id FROM users WHERE webauthn_user_handle = $1")
            .bind(handle)
            .fetch_optional(pool)
            .await?,
    )
}

/// 改密碼用：以 id 取現有 password hash。
pub async fn get_password_by_id(
    pool: &Pool<Postgres>,
    id: i64,
) -> Result<Option<String>, AppError> {
    Ok(
        sqlx::query_scalar("SELECT password FROM users WHERE id = $1")
            .bind(id)
            .fetch_optional(pool)
            .await?,
    )
}

pub async fn create_user(
    pool: &Pool<Postgres>,
    new_user: NewUser,
    role_ids: &[i32],
) -> Result<User, AppError> {
    let mut tx = pool.begin().await?;

    let user: User = sqlx::query_as(
        "INSERT INTO users (name, email, password) VALUES ($1, $2, $3) RETURNING id, name, email",
    )
    .bind(&new_user.name)
    .bind(&new_user.email)
    .bind(&new_user.password)
    .fetch_one(&mut *tx)
    .await
    // users.name 是 UNIQUE（登入帳號）：重複時要回 409 而不是 500，否則使用者看不出原因
    .map_err(|e| conflict_if_duplicate(e, format!("名稱「{}」已被使用", new_user.name)))?;

    if !role_ids.is_empty() {
        sqlx::query(
            "INSERT INTO user_roles (user_id, role_id)
             SELECT $1, unnest($2::int[])
             ON CONFLICT DO NOTHING",
        )
        .bind(user.id)
        .bind(role_ids)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(user)
}

pub async fn delete_user(pool: &Pool<Postgres>, user_id: i64) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;

    sqlx::query("DELETE FROM user_roles WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;

    let deleted = sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if deleted == 0 {
        return Err(RequestError::NotFound.into());
    }

    tx.commit().await?;
    Ok(())
}

pub async fn update_password(
    pool: &Pool<Postgres>,
    id: i64,
    new_hash: &str,
) -> Result<(), AppError> {
    sqlx::query("UPDATE users SET password = $1 WHERE id = $2")
        .bind(new_hash)
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn set_user_roles(
    pool: &Pool<Postgres>,
    user_id: i64,
    role_ids: &[i32],
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;

    let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&mut *tx)
        .await?;

    if count == 0 {
        return Err(RequestError::NotFound.into());
    }

    sqlx::query("DELETE FROM user_roles WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;

    if !role_ids.is_empty() {
        sqlx::query(
            "INSERT INTO user_roles (user_id, role_id)
             SELECT $1, unnest($2::int[])
             ON CONFLICT DO NOTHING",
        )
        .bind(user_id)
        .bind(role_ids)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(())
}
