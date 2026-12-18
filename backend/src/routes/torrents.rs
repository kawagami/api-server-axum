use crate::extract::{Json, Path, Query};
use crate::{
    errors::AppError,
    services::torrents as torrents_service,
    state::AppState,
    structs::{
        auth::AuthenticatedUser,
        pagination::{PageQuery, Paginated, StatusFilter},
        roles::Perm,
        torrents::{
            CreateTorrent, DownloadLink, Torrent, TorrentDetail, TorrentSearchQuery,
            TorrentSearchResult, TorrentStorage,
        },
    },
};
use axum::{
    extract::{Extension, Request, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, patch, post},
    Router,
};
use serde::Deserialize;
use tower::ServiceExt;
use tower_http::services::ServeFile;

pub fn new(state: AppState) -> Router<AppState> {
    let protected = super::with_auth(
        state,
        Router::new()
            .route("/", post(create_torrent).get(list_torrents))
            .route("/storage", get(storage_stats))
            .route("/search", get(search_torrents))
            .route("/{id}", get(torrent_detail).delete(delete_torrent))
            .route("/{id}/pending", patch(reset_torrent_pending))
            .route("/{id}/download_links", post(create_download_links)),
    );

    // 檔案下載走短效簽名 token（瀏覽器/下載器帶不了 Authorization header），不掛 JWT middleware
    Router::new()
        .route("/{id}/files/{file_index}", get(download_file))
        .merge(protected)
}

async fn create_torrent(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Json(payload): Json<CreateTorrent>,
) -> Result<(StatusCode, Json<Torrent>), AppError> {
    auth_user.require_permission(Perm::TorrentCreate)?;
    let torrent = torrents_service::create(
        &state,
        &payload.magnet_uri,
        &auth_user.name,
        Some(auth_user.id),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(torrent)))
}

async fn list_torrents(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Query(filter): Query<StatusFilter>,
    Query(page): Query<PageQuery>,
) -> Result<Json<Paginated<TorrentDetail>>, AppError> {
    auth_user.require_permission(Perm::TorrentRead)?;
    let (limit, offset) = page.to_limit_offset(50);
    Ok(Json(
        torrents_service::list(&state, &auth_user, filter.status, limit, offset).await?,
    ))
}

async fn storage_stats(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
) -> Result<Json<TorrentStorage>, AppError> {
    auth_user.require_permission(Perm::TorrentRead)?;
    Ok(Json(torrents_service::storage_stats(&state).await?))
}

/// 代查 sukebei RSS；結果的 `magnet_uri` 可直接丟 `POST /`
async fn search_torrents(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Query(query): Query<TorrentSearchQuery>,
) -> Result<Json<Vec<TorrentSearchResult>>, AppError> {
    auth_user.require_permission(Perm::TorrentRead)?;
    Ok(Json(torrents_service::search(&state, &query).await?))
}

async fn torrent_detail(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<i32>,
) -> Result<Json<TorrentDetail>, AppError> {
    auth_user.require_permission(Perm::TorrentRead)?;
    Ok(Json(
        torrents_service::detail(&state, &auth_user, id).await?,
    ))
}

async fn reset_torrent_pending(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<i32>,
) -> Result<StatusCode, AppError> {
    auth_user.require_permission(Perm::TorrentCreate)?;
    torrents_service::reset_pending(&state, &auth_user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_torrent(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<i32>,
) -> Result<StatusCode, AppError> {
    auth_user.require_permission(Perm::TorrentDelete)?;
    torrents_service::delete(&state, &auth_user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn create_download_links(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(id): Path<i32>,
) -> Result<(StatusCode, Json<Vec<DownloadLink>>), AppError> {
    auth_user.require_permission(Perm::TorrentRead)?;
    let links = torrents_service::create_download_links(&state, &auth_user, id).await?;
    Ok((StatusCode::CREATED, Json(links)))
}

#[derive(Deserialize)]
struct DownloadQuery {
    token: String,
    /// true = 要求 `Content-Disposition: inline`（瀏覽器直接播放）。只對 video/audio 生效，
    /// 其他類型一律 attachment —— torrent 內容不可信，inline 的 `.html` / `.svg` 會在
    /// api 網域被當成頁面渲染
    #[serde(default)]
    inline: bool,
}

/// 簽名 URL 下載：token 驗證後交給 ServeFile（內建 Range / ETag，支援續傳 / 影片拖曳）
async fn download_file(
    State(state): State<AppState>,
    Path((id, file_index)): Path<(i32, usize)>,
    Query(query): Query<DownloadQuery>,
    request: Request,
) -> Result<Response, AppError> {
    let (path, filename) =
        torrents_service::resolve_download_file(&state, id, file_index, &query.token).await?;

    let mut response = ServeFile::new(&path)
        .oneshot(request)
        .await
        .map_err(|e| crate::errors::SystemError::Internal(format!("serve file failed: {e}")))?
        .into_response();

    let disposition = if query.inline && is_media(&response) {
        "inline"
    } else {
        "attachment"
    };
    // RFC 5987 percent-encoding，檔名含中文/空白也安全
    let encoded: String = form_urlencoded::byte_serialize(filename.as_bytes()).collect();
    if let Ok(value) = HeaderValue::from_str(&format!("{disposition}; filename*=UTF-8''{encoded}"))
    {
        response
            .headers_mut()
            .insert(header::CONTENT_DISPOSITION, value);
    }

    Ok(response)
}

/// ServeFile 依副檔名推的 Content-Type 是否為影音
fn is_media(response: &Response) -> bool {
    response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|ct| ct.starts_with("video/") || ct.starts_with("audio/"))
}
