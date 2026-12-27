use crate::extract::{Json, Path, Query};
use axum::{
    extract::{DefaultBodyLimit, Extension, State},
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
        blog_tags::{BlogTag, MergeTagRequest, TagCount, TagMutationResponse},
        blogs::{
            AdminBlogFilter, AdminBlogListItem, BlogAnnouncement, BlogDetail, BlogVisibility,
            PutBlog,
        },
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
            // 不放 /tags/counts：會遮住代號剛好叫 counts 的標籤的 PUT / DELETE /tags/{slug}
            .route("/tag-counts", get(tag_counts))
            .route(
                "/{id}",
                get(blog_detail).put(upsert_blog).delete(delete_blog),
            )
            .route("/{id}/visibility", put(set_visibility))
            // 一次存檔含所有語系的全文，解除預設 2MB，只受全域 10MB 限制（見 routes.rs）
            .layer(DefaultBodyLimit::disable()),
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

/// 編輯器用的單篇（原文）。公開的 GET /blogs/{id} 查不到隱藏的文章，編輯一律走這支
async fn blog_detail(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<BlogDetail>, AppError> {
    auth_user.require_permission(Perm::BlogRead)?;
    Ok(Json(
        blogs_service::get_admin_blog(state.get_pool(), &auth_user, id).await?,
    ))
}

/// 通知所有訪客有文章（新發、更新、重新公開）。隱藏的文章在 service 就不會給內容
fn announce(state: &AppState, blog: Option<BlogAnnouncement>) {
    if let Some(blog) = blog {
        state.broadcast(
            WsEvent::BlogCreated,
            serde_json::json!({ "id": blog.id, "title": blog.title }),
        );
    }
}

async fn upsert_blog(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(blog): Json<PutBlog>,
) -> Result<StatusCode, AppError> {
    auth_user.require_permission(Perm::BlogUpdate)?;
    let saved = blogs_service::upsert_blog(state.get_pool(), &auth_user, id, blog).await?;
    announce(&state, saved);
    Ok(StatusCode::NO_CONTENT)
}

/// 隱藏 / 重新公開
async fn set_visibility(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(body): Json<BlogVisibility>,
) -> Result<StatusCode, AppError> {
    auth_user.require_permission(Perm::BlogUpdate)?;
    let shown = blogs_service::set_hidden(state.get_pool(), &auth_user, id, body.hidden).await?;
    announce(&state, shown);
    Ok(StatusCode::NO_CONTENT)
}

/// 全站各標籤篇數（含隱藏的文章）
async fn tag_counts(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
) -> Result<Json<Vec<TagCount>>, AppError> {
    auth_user.require_permission(Perm::BlogRead)?;
    Ok(Json(tags_service::admin_counts(state.get_pool()).await?))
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
