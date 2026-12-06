use crate::extract::{Json, Path, Query};
use axum::{
    extract::{Extension, State},
    http::StatusCode,
    middleware,
    response::IntoResponse,
    routing::{get, post},
    Router
};
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::{auth, rate_limit},
    services::blog_comments as comments_service,
    services::blogs as blogs_service,
    structs::blog_comments::{BlogComment, NewComment},
    structs::blogs::{BlogFilter, TagCountFilter},
    structs::members::AuthenticatedMember,
    structs::pagination::{PageQuery, Paginated},
    state::AppState
};

pub fn new(state: AppState) -> Router<AppState> {
    // 留言提交:公開未認證寫入,掛 per-IP rate limit 防灌水 + optional member auth(帶 token 綁 member_id)
    let comment_post = Router::new()
        .route("/{id}/comments", post(create_comment))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            auth::authorize_member_optional,
        ))
        .layer(middleware::from_fn_with_state(
            state,
            rate_limit::comments_rate_limit,
        ));

    Router::new()
        .route("/", get(list_blogs))
        .route("/tags", get(tags))
        .route("/tags/counts", get(tag_counts))
        .route("/{id}", get(blog_detail))
        .route("/{id}/comments", get(list_comments))
        .merge(comment_post)
}

/// 回 `impl IntoResponse` 而非 `Json<_>`：要附 `Cache-Control`（見 `super::public_cache`），
/// 而 tuple 的完整型別寫出來只是噪音。
async fn list_blogs(
    Query(page): Query<PageQuery>,
    Query(filter): Query<BlogFilter>,
    State(state): State<AppState>,
) -> Result<impl IntoResponse, AppError> {
    let blogs = blogs_service::get_blogs(
        state.get_pool(),
        &page,
        filter.tag,
        filter.author,
        filter.q,
        filter.sort,
    )
    .await?;
    Ok((super::public_cache(), Json(blogs)))
}

async fn tags(
    State(state): State<AppState>,
) -> Result<impl IntoResponse, AppError> {
    let tags = blogs_service::get_tags(state.get_pool()).await?;
    Ok((super::public_cache(), Json(tags)))
}

async fn tag_counts(
    Query(filter): Query<TagCountFilter>,
    State(state): State<AppState>,
) -> Result<impl IntoResponse, AppError> {
    let tags = blogs_service::get_tag_counts(state.get_pool(), filter.author).await?;
    Ok((super::public_cache(), Json(tags)))
}

async fn blog_detail(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let blog = blogs_service::get_blog(state.get_pool(), id).await?;
    Ok((super::public_cache(), Json(blog)))
}

/// 單篇 blog 的公開留言列表(舊到新)
async fn list_comments(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Query(page): Query<PageQuery>,
) -> Result<Json<Paginated<BlogComment>>, AppError> {
    let (limit, offset) = page.to_limit_offset(50);
    Ok(Json(
        comments_service::list_by_blog(state.get_pool(), id, limit, offset).await?,
    ))
}

/// 提交一則留言。optional-auth 有帶有效 member token → 綁 member_id;否則為訪客(可帶自填名)
async fn create_comment(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    member: Option<Extension<AuthenticatedMember>>,
    Json(input): Json<NewComment>,
) -> Result<(StatusCode, Json<BlogComment>), AppError> {
    let member_id = member.map(|m| m.0.member_id);
    let comment = comments_service::create(state.get_pool(), id, member_id, input).await?;
    Ok((StatusCode::CREATED, Json(comment)))
}
