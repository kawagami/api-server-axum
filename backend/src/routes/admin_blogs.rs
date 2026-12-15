use crate::extract::{Json, Path, Query};
use axum::{
    extract::{Extension, State},
    http::StatusCode,
    routing::{get, post, put},
    Router,
};
use uuid::Uuid;

use crate::{
    errors::AppError,
    services::blog_tags as tags_service,
    services::blogs as blogs_service,
    state::AppState,
    structs::{
        auth::AuthenticatedUser,
        blog_tags::{BlogTag, MergeTagRequest, TagMutationResponse},
        blogs::{AdminBlogFilter, AdminBlogListItem, PutBlog},
        pagination::{PageQuery, Paginated},
        roles::Perm,
        ws::WsEvent,
    },
};

pub fn new(state: AppState) -> Router<AppState> {
    super::with_auth(
        state,
        Router::new()
            .route("/", get(list_blogs))
            // 靜態 /tags 與 /{id} 不衝突（axum matchit 靜態優先）
            .route("/tags", post(create_tag))
            .route("/tags/{slug}", put(update_tag).delete(delete_tag))
            .route("/tags/{slug}/merge", post(merge_tag))
            .route("/{id}", put(put_blog).delete(delete_blog)),
    )
}

/// 後台管理列表：一般 admin 只列自己的文章，super_admin 看全部（公開站台的 GET /blogs/ 不受影響）。
/// `?tag=&q=&sort=` 見 `AdminBlogFilter`；擁有者不吃 query，一律由 session 決定。
async fn list_blogs(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Query(page): Query<PageQuery>,
    Query(filter): Query<AdminBlogFilter>,
) -> Result<Json<Paginated<AdminBlogListItem>>, AppError> {
    auth_user.require_permission(Perm::BlogRead)?;
    Ok(Json(
        blogs_service::get_admin_blogs(state.get_pool(), auth_user.owner_filter(), &page, filter)
            .await?,
    ))
}

async fn put_blog(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(blog): Json<PutBlog>,
) -> Result<StatusCode, AppError> {
    auth_user.require_permission(Perm::BlogUpdate)?;
    let title = blogs_service::upsert_blog(state.get_pool(), &auth_user, id, blog).await?;
    state.broadcast(
        WsEvent::BlogCreated,
        serde_json::json!({ "id": id, "title": title }),
    );
    Ok(StatusCode::NO_CONTENT)
}

/// 新增標籤（代號 + 各語系名稱）。發文遇到沒有的標籤會自動建立，這支是給想先填好翻譯的呼叫端
async fn create_tag(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Json(tag): Json<BlogTag>,
) -> Result<(StatusCode, Json<BlogTag>), AppError> {
    auth_user.require_permission(Perm::BlogUpdate)?;
    let tag = tags_service::create(state.get_pool(), tag).await?;
    Ok((StatusCode::CREATED, Json(tag)))
}

/// 改標籤的代號與各語系名稱（整組取代）。僅 super_admin，檢查在 service（合併、刪除同）
async fn update_tag(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Json(tag): Json<BlogTag>,
) -> Result<Json<BlogTag>, AppError> {
    auth_user.require_permission(Perm::BlogUpdate)?;
    Ok(Json(
        tags_service::update(state.get_pool(), &auth_user, &slug, tag).await?,
    ))
}

/// 把標籤併進另一個
async fn merge_tag(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Json(req): Json<MergeTagRequest>,
) -> Result<Json<TagMutationResponse>, AppError> {
    auth_user.require_permission(Perm::BlogUpdate)?;
    let affected = tags_service::merge(state.get_pool(), &auth_user, &slug, &req.into).await?;
    Ok(Json(TagMutationResponse { affected }))
}

/// 刪除標籤（從所有文章移除，文章不動）
async fn delete_tag(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<TagMutationResponse>, AppError> {
    auth_user.require_permission(Perm::BlogUpdate)?;
    let affected = tags_service::delete(state.get_pool(), &auth_user, &slug).await?;
    Ok(Json(TagMutationResponse { affected }))
}

async fn delete_blog(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    auth_user.require_permission(Perm::BlogDelete)?;
    blogs_service::delete_blog_with_images(state.get_pool(), &auth_user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
