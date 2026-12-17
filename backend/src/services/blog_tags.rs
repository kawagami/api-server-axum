use crate::{
    errors::{AppError, AuthError, RequestError},
    repositories::{blog_tags as tags_repo, blogs as blogs_repo},
    structs::{
        auth::AuthenticatedUser,
        blog_tags::{BlogTag, TagCount, TagCounts, TagLabelRow, TagLabels},
        blogs::ContentLocale,
    },
};
use sqlx::{PgConnection, Pool, Postgres};
use std::collections::HashSet;

/// 標籤名稱與代號的長度上限（字元數）
const MAX_TAG_LEN: usize = 50;

/// 寫入前正規化標籤陣列：去頭尾空白、去空字串、大小寫不敏感去重（保留首次出現的寫法）。
pub fn normalize_tags(tags: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for tag in tags {
        let trimmed = tag.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.to_lowercase()) {
            out.push(trimmed.to_string());
        }
    }
    out
}

/// 從名稱產生代號：小寫，文字數字以外的換成 `-`。中文原樣保留（網址會編碼），
/// 之後在後台改成英文即可。全是符號就叫 `tag`。
fn slugify(name: &str) -> String {
    let slug = name
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if slug.is_empty() {
        "tag".into()
    } else {
        slug
    }
}

/// 人手填的代號只收小寫英數與單一連字號
fn is_valid_slug(slug: &str) -> bool {
    slug.len() <= MAX_TAG_LEN
        && slug.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

fn validate_label(label: &str) -> Result<(), AppError> {
    if label.chars().count() > MAX_TAG_LEN {
        return Err(RequestError::UnprocessableContent(format!(
            "標籤「{label}」太長，上限為 {MAX_TAG_LEN} 字"
        ))
        .into());
    }
    Ok(())
}

/// 整理 `POST` / `PUT` 送來的標籤：去空白、空字串視同沒填、zh-TW 必填。
/// `current_slug` = 既有標籤目前的代號，沒改就不重驗（自動產生的代號可能是中文）。
fn clean_input(input: BlogTag, current_slug: Option<&str>) -> Result<BlogTag, AppError> {
    let slug = input.slug.trim().to_string();
    if current_slug != Some(slug.as_str()) && !is_valid_slug(&slug) {
        return Err(RequestError::UnprocessableContent(format!(
            "代號只能用小寫英文、數字與連字號（-），上限 {MAX_TAG_LEN} 字"
        ))
        .into());
    }
    let labels: TagLabels = input
        .labels
        .into_iter()
        .map(|(locale, label)| (locale, label.trim().to_string()))
        .filter(|(_, label)| !label.is_empty())
        .collect();
    if !labels.contains_key(&ContentLocale::ZhTw) {
        return Err(RequestError::UnprocessableContent("標籤要有中文名稱".into()).into());
    }
    for label in labels.values() {
        validate_label(label)?;
    }
    Ok(BlogTag { slug, labels })
}

/// 代號與名稱不能和**別的標籤**的代號或任一語系名稱相同：發文時是用名稱找標籤的，
/// 一個字串對到兩個標籤就不知道該掛哪個。`except` = 正在改的標籤自己。
async fn ensure_names_free(
    conn: &mut PgConnection,
    tag: &BlogTag,
    except: Option<i64>,
) -> Result<(), AppError> {
    for name in std::iter::once(&tag.slug).chain(tag.labels.values()) {
        let found = tags_repo::find_by_name(conn, name).await?;
        if found.is_some() && found != except {
            return Err(
                RequestError::Conflict(format!("「{name}」已經是另一個標籤的名稱或代號")).into(),
            );
        }
    }
    Ok(())
}

async fn free_slug(conn: &mut PgConnection, name: &str) -> Result<String, AppError> {
    let base = slugify(name);
    let mut slug = base.clone();
    let mut n = 2;
    while tags_repo::find_by_name(conn, &slug).await?.is_some() {
        slug = format!("{base}-{n}");
        n += 1;
    }
    Ok(slug)
}

/// 文章存檔用：把標籤名稱（任一語系或代號）換成標籤 id，沒有的就地建立。
/// 新標籤的名稱記在 zh-TW（其他語系會退回它），代號自動產生。
/// 「經濟」和「Economy」是同一個標籤，所以換成 id 後要再去重一次。
pub async fn resolve_or_create_in_tx(
    conn: &mut PgConnection,
    names: Vec<String>,
) -> Result<Vec<i64>, AppError> {
    let mut ids = Vec::new();
    for name in normalize_tags(names) {
        let id = match tags_repo::find_by_name(conn, &name).await? {
            Some(id) => id,
            None => {
                validate_label(&name)?;
                let slug = free_slug(conn, &name).await?;
                let labels = TagLabels::from([(ContentLocale::ZhTw, name)]);
                tags_repo::insert(conn, &slug, &labels).await?
            }
        };
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    Ok(ids)
}

/// 同一個 slug 的列相鄰（repository 依 slug 排），併成一個標籤
fn group_labels(rows: Vec<TagLabelRow>) -> Vec<BlogTag> {
    let mut tags: Vec<BlogTag> = Vec::new();
    for row in rows {
        if tags.last().is_none_or(|t| t.slug != row.slug) {
            tags.push(BlogTag {
                slug: row.slug,
                labels: TagLabels::new(),
            });
        }
        if let Some(tag) = tags.last_mut() {
            tag.labels.insert(row.locale, row.label);
        }
    }
    tags
}

/// 全部標籤與各語系名稱（含沒有文章在用的）
pub async fn list(pool: &Pool<Postgres>) -> Result<Vec<BlogTag>, AppError> {
    Ok(group_labels(tags_repo::list_labels(pool).await?))
}

/// 側欄用：各標籤篇數 + 範圍內的文章總數（`total` 與公開列表同一份 `count_blogs`，
/// 數字才會跟「沒選標籤時的列表總數」對得上）
pub async fn counts(pool: &Pool<Postgres>, author: Option<String>) -> Result<TagCounts, AppError> {
    let author = author.as_deref();
    let (total, tags) = tokio::try_join!(
        blogs_repo::count_blogs(pool, None, author, None),
        tags_repo::counts(pool, author, false),
    )?;
    Ok(TagCounts { total, tags })
}

/// 後台用：全站各標籤篇數，**含隱藏的文章** —— 用公開的篇數會把只有隱藏文章在用的標籤顯示成 0 篇，
/// 看起來像可以放心刪掉。
pub async fn admin_counts(pool: &Pool<Postgres>) -> Result<Vec<TagCount>, AppError> {
    tags_repo::counts(pool, None, true).await
}

/// 標籤是全站共用的：改名、合併、刪除會動到別人的文章，只有 super_admin 能做。
/// 新增不影響既有文章，有 `blog:update` 就可以。
fn require_tag_admin(actor: &AuthenticatedUser) -> Result<(), AppError> {
    if actor.is_super_admin {
        Ok(())
    } else {
        Err(
            AuthError::ForbiddenAction("標籤是全站共用的，只有超級管理員可以修改或刪除".into())
                .into(),
        )
    }
}

async fn require_tag(conn: &mut PgConnection, slug: &str) -> Result<i64, AppError> {
    Ok(tags_repo::find_by_slug(conn, slug)
        .await?
        .ok_or(RequestError::NotFound)?)
}

pub async fn create(pool: &Pool<Postgres>, input: BlogTag) -> Result<BlogTag, AppError> {
    let tag = clean_input(input, None)?;
    let mut tx = pool.begin().await?;
    ensure_names_free(&mut tx, &tag, None).await?;
    tags_repo::insert(&mut tx, &tag.slug, &tag.labels).await?;
    tx.commit().await?;
    Ok(tag)
}

pub async fn update(
    pool: &Pool<Postgres>,
    actor: &AuthenticatedUser,
    slug: &str,
    input: BlogTag,
) -> Result<BlogTag, AppError> {
    require_tag_admin(actor)?;
    let mut tx = pool.begin().await?;
    let id = require_tag(&mut tx, slug).await?;
    let tag = clean_input(input, Some(slug))?;
    ensure_names_free(&mut tx, &tag, Some(id)).await?;
    tags_repo::update(&mut tx, id, &tag.slug, &tag.labels).await?;
    tx.commit().await?;
    Ok(tag)
}

/// 把 `slug` 併進 `into`，`slug` 標籤消失。回原本掛它的文章數
pub async fn merge(
    pool: &Pool<Postgres>,
    actor: &AuthenticatedUser,
    slug: &str,
    into: &str,
) -> Result<u64, AppError> {
    require_tag_admin(actor)?;
    let mut tx = pool.begin().await?;
    let from_id = require_tag(&mut tx, slug).await?;
    let into_id = require_tag(&mut tx, into).await?;
    if from_id == into_id {
        return Err(RequestError::UnprocessableContent("不能併進自己".into()).into());
    }
    let affected = tags_repo::merge(&mut tx, from_id, into_id).await?;
    tx.commit().await?;
    Ok(affected)
}

/// 刪除標籤，文章本身不動。回原本掛它的文章數
pub async fn delete(
    pool: &Pool<Postgres>,
    actor: &AuthenticatedUser,
    slug: &str,
) -> Result<u64, AppError> {
    require_tag_admin(actor)?;
    let mut tx = pool.begin().await?;
    let id = require_tag(&mut tx, slug).await?;
    let affected = tags_repo::delete(&mut tx, id).await?;
    tx.commit().await?;
    Ok(affected)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::structs::blogs::ContentLocale::{En, Ja, ZhTw};

    fn v(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    fn tag(slug: &str, labels: &[(ContentLocale, &str)]) -> BlogTag {
        BlogTag {
            slug: slug.into(),
            labels: labels.iter().map(|(l, s)| (*l, s.to_string())).collect(),
        }
    }

    #[test]
    fn trims_and_drops_empty() {
        assert_eq!(
            normalize_tags(v(&["  rust ", "", "   ", "後端"])),
            v(&["rust", "後端"])
        );
    }

    #[test]
    fn dedupes_case_insensitively_keeping_first_form_and_order() {
        assert_eq!(
            normalize_tags(v(&["Rust", "b", "rust", " RUST ", "a", "B"])),
            v(&["Rust", "b", "a"])
        );
    }

    #[test]
    fn slug_from_name() {
        assert_eq!(slugify("Vocab  Challenge!"), "vocab-challenge");
        assert_eq!(slugify("C++"), "c");
        assert_eq!(slugify("總體經濟"), "總體經濟");
        assert_eq!(slugify("++"), "tag");
    }

    #[test]
    fn hand_written_slug_is_ascii_only() {
        for ok in ["economy", "three-kingdoms-tactics", "i18n"] {
            assert!(is_valid_slug(ok), "{ok}");
        }
        let long = "a".repeat(MAX_TAG_LEN + 1);
        for bad in ["", "-a", "a--b", "Economy", "經濟", "a b", "a/b", &long] {
            assert!(!is_valid_slug(bad), "{bad}");
        }
    }

    #[test]
    fn input_requires_chinese_name_and_drops_blank_translations() {
        assert_eq!(
            clean_input(
                tag(
                    " economy ",
                    &[(ZhTw, " 經濟 "), (En, "Economy"), (Ja, "  ")]
                ),
                None
            )
            .unwrap(),
            tag("economy", &[(ZhTw, "經濟"), (En, "Economy")])
        );
        assert!(clean_input(tag("economy", &[(En, "Economy")]), None).is_err());
        assert!(clean_input(tag("economy", &[(ZhTw, " ")]), None).is_err());
        let long = "字".repeat(MAX_TAG_LEN + 1);
        assert!(clean_input(tag("economy", &[(ZhTw, &long)]), None).is_err());
    }

    /// 自動產生的代號可能是中文：只補翻譯、不改代號時不能被擋
    #[test]
    fn unchanged_slug_is_not_revalidated() {
        let input = || tag("總體經濟", &[(ZhTw, "總體經濟")]);
        assert!(clean_input(input(), Some("總體經濟")).is_ok());
        assert!(clean_input(input(), Some("macro")).is_err());
        assert!(clean_input(input(), None).is_err());
    }

    #[test]
    fn rows_are_grouped_by_slug() {
        let row = |slug: &str, locale, label: &str| TagLabelRow {
            slug: slug.into(),
            locale,
            label: label.into(),
        };
        assert_eq!(
            group_labels(vec![
                row("economy", En, "Economy"),
                row("economy", ZhTw, "經濟"),
                row("fgo", ZhTw, "FGO"),
            ]),
            vec![
                tag("economy", &[(ZhTw, "經濟"), (En, "Economy")]),
                tag("fgo", &[(ZhTw, "FGO")]),
            ]
        );
    }
}
