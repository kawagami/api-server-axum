use crate::extract::{Json, Path, Query};
use crate::{
    errors::AppError,
    services::images as images_service,
    state::AppState,
    structs::{
        auth::AuthenticatedUser,
        images::{ImageRecord, ImageSummary},
        pagination::{PageQuery, Paginated, StatusFilter},
        roles::Perm,
    },
};
use axum::{
    extract::{DefaultBodyLimit, Extension, Multipart, State},
    http::StatusCode,
    routing::{delete, get},
    Router,
};

pub fn new(state: AppState) -> Router<AppState> {
    super::with_auth(
        state,
        Router::new()
            .route("/", get(list_images).post(upload_image))
            // 解除預設 2MB，只受全域 10MB 限制（見 routes.rs）
            .layer(DefaultBodyLimit::disable())
            .route("/summary", get(image_summary))
            .route("/{id}", delete(delete_image)),
    )
}

async fn list_images(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Query(filter): Query<StatusFilter>,
    Query(page): Query<PageQuery>,
) -> Result<Json<Paginated<ImageRecord>>, AppError> {
    auth_user.require_permission(Perm::ImageRead)?;
    let (limit, offset) = page.to_limit_offset(60);
    let owner = auth_user.owner_filter();
    let images = images_service::list(
        state.get_pool(),
        owner,
        filter.status.as_deref(),
        limit,
        offset,
    )
    .await?;
    Ok(Json(images))
}

async fn image_summary(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
) -> Result<Json<ImageSummary>, AppError> {
    auth_user.require_permission(Perm::ImageRead)?;
    Ok(Json(
        images_service::summary(state.get_pool(), auth_user.owner_filter()).await?,
    ))
}

async fn delete_image(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<i32>,
) -> Result<StatusCode, AppError> {
    auth_user.require_permission(Perm::ImageDelete)?;
    images_service::delete_image(&state, &auth_user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn upload_image(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    multipart: Multipart,
) -> Result<(StatusCode, Json<ImageRecord>), AppError> {
    auth_user.require_permission(Perm::ImageCreate)?;
    let record = images_service::upload_image(&state, Some(auth_user.id), multipart).await?;
    // 回整筆 ImageRecord（與列表的一筆同形）：前端把它直接併進列表，並依 status / size_bytes
    // 就地調整頂端統計，不必再打一次 summary
    Ok((StatusCode::CREATED, Json(record)))
}
