use crate::extract::{Json, Query};
use crate::{
    errors::AppError,
    services::{container_metrics, system_metrics as metrics_service},
    state::AppState,
    structs::{
        auth::AuthenticatedUser, container_metrics::ContainerMetric, roles::Perm,
        system_metrics::SystemMetric,
    },
};
use axum::{
    extract::{Extension, State},
    routing::get,
    Router,
};
use serde::Deserialize;

#[derive(Deserialize)]
struct MetricsQuery {
    /// 取近 N 小時,預設 24,上限 168(7 天)。
    hours: Option<i64>,
}

impl MetricsQuery {
    fn hours(&self) -> i64 {
        self.hours.unwrap_or(24).clamp(1, 168)
    }
}

pub fn new(state: AppState) -> Router<AppState> {
    super::with_auth(
        state,
        Router::new()
            .route("/", get(list_metrics))
            .route("/containers", get(list_container_metrics)),
    )
}

async fn list_metrics(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Query(query): Query<MetricsQuery>,
) -> Result<Json<Vec<SystemMetric>>, AppError> {
    auth_user.require_permission(Perm::MetricRead)?;
    Ok(Json(
        metrics_service::recent(state.get_pool(), query.hours()).await?,
    ))
}

async fn list_container_metrics(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Query(query): Query<MetricsQuery>,
) -> Result<Json<Vec<ContainerMetric>>, AppError> {
    auth_user.require_permission(Perm::MetricRead)?;
    Ok(Json(
        container_metrics::recent(state.get_pool(), query.hours()).await?,
    ))
}
