use crate::{
    errors::{AppError, SystemError},
    structs::members::{Member, MemberDetail, OAuthProvider},
};
use chrono::{DateTime, Utc};
use sqlx::{Pool, Postgres};

/// 會員列表。跟全站列表端點一樣吃 PageQuery：回傳含 email，members 表只會單向成長，不能沒有 LIMIT。
pub async fn get_members(
    pool: &Pool<Postgres>,
    limit: i64,
    offset: i64,
) -> Result<Vec<Member>, AppError> {
    let members = sqlx::query_as(
        "SELECT id, name, email, avatar_url, created_at FROM members
         ORDER BY id DESC LIMIT $1 OFFSET $2",
    )
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await?;
    Ok(members)
}

pub async fn count_members(pool: &Pool<Postgres>) -> Result<i64, AppError> {
    let (total,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM members")
        .fetch_one(pool)
        .await?;
    Ok(total)
}

/// 會員明細。
///
/// **兩支查詢，併發跑**：`member_oauth` 那支不依賴 `members`（會員不存在時它本來就回
/// 空陣列），序列等待是白吃的延遲。
pub async fn get_member_by_id(
    pool: &Pool<Postgres>,
    id: i64,
) -> Result<Option<MemberDetail>, AppError> {
    let member = sqlx::query_as::<_, (i64, String, Option<String>, Option<String>, DateTime<Utc>)>(
        "SELECT id, name, email, avatar_url, created_at FROM members WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool);

    let providers = sqlx::query_scalar::<_, OAuthProvider>(
        "SELECT provider FROM member_oauth WHERE member_id = $1",
    )
    .bind(id)
    .fetch_all(pool);

    let (member, providers) = tokio::try_join!(member, providers)?;

    let Some((id, name, email, avatar_url, created_at)) = member else {
        return Ok(None);
    };

    Ok(Some(MemberDetail {
        id,
        name,
        email,
        avatar_url,
        created_at,
        providers,
    }))
}

pub async fn find_or_create_by_oauth(
    pool: &Pool<Postgres>,
    provider: &str,
    provider_id: &str,
    name: &str,
    email: Option<&str>,
    avatar_url: Option<&str>,
) -> Result<i64, AppError> {
    if let Some(member_id) = find_by_oauth(pool, provider, provider_id).await? {
        return Ok(member_id);
    }

    let mut tx = pool.begin().await?;

    let (member_id,): (i64,) = sqlx::query_as(
        "INSERT INTO members (name, email, avatar_url) VALUES ($1, $2, $3) RETURNING id",
    )
    .bind(name)
    .bind(email)
    .bind(avatar_url)
    .fetch_one(&mut *tx)
    .await?;

    let linked = sqlx::query(
        "INSERT INTO member_oauth (member_id, provider, provider_id) VALUES ($1, $2, $3)
         ON CONFLICT (provider, provider_id) DO NOTHING",
    )
    .bind(member_id)
    .bind(provider)
    .bind(provider_id)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        == 1;

    if linked {
        tx.commit().await?;
        return Ok(member_id);
    }

    // 同一人的另一個首次登入請求搶先建好了：丟掉剛建的 members 列，用對方那筆
    tx.rollback().await?;
    find_by_oauth(pool, provider, provider_id)
        .await?
        .ok_or_else(|| {
            SystemError::Internal("member_oauth 撞唯一鍵後查不到既有綁定".to_string()).into()
        })
}

async fn find_by_oauth(
    pool: &Pool<Postgres>,
    provider: &str,
    provider_id: &str,
) -> Result<Option<i64>, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT member_id FROM member_oauth WHERE provider = $1 AND provider_id = $2",
    )
    .bind(provider)
    .bind(provider_id)
    .fetch_optional(pool)
    .await?)
}
