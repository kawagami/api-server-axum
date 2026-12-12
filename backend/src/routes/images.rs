use crate::extract::{Json, Path};
use crate::{
    errors::AppError,
    services::images as images_service,
    state::AppState,
    structs::{auth::AuthenticatedUser, images::ImageRecord, roles::Perm},
};
use axum::{
    extract::{Extension, Multipart, State},
    http::StatusCode,
    routing::{delete, get},
    Router
};

pub fn new(state: AppState) -> Router<AppState> {
    super::with_auth(
        state,
        Router::new()
            .route("/", get(list_images).post(upload_image))
            .route("/{id}", delete(delete_image)),
    )
}

async fn list_images(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
) -> Result<Json<Vec<ImageRecord>>, AppError> {
    auth_user.require_permission(Perm::ImageRead)?;
    Ok(Json(images_service::get_images(state.get_pool(), auth_user.owner_filter()).await?))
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
    // 回整筆 ImageRecord（與 GET 列表同形）：前端把它直接併進列表，缺 status 會讓
    // active / unused 統計漏算這張，直到重新整理
    Ok((StatusCode::CREATED, Json(record)))
}
