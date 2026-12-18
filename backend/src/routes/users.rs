use crate::extract::{Json, Path};
use crate::{
    errors::AppError,
    services::users as users_service,
    state::AppState,
    structs::{
        auth::AuthenticatedUser,
        roles::{Perm, SetUserRoles},
        users::{NewUser, User, UserListItem},
    },
};
use axum::{
    extract::{Extension, State},
    http::StatusCode,
    routing::{delete, get, put},
    Router,
};

pub fn new(state: AppState) -> Router<AppState> {
    super::with_auth(
        state,
        Router::new()
            .route("/", get(list_users).post(create_user))
            .route("/{id}", delete(delete_user))
            .route("/{id}/roles", put(set_user_roles)),
    )
}

/// 有 `role:read` 才附每人的角色（權限沒放寬：以前要另打 `role:read` 的端點才拿得到）
async fn list_users(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
) -> Result<Json<Vec<UserListItem>>, AppError> {
    auth_user.require_permission(Perm::UserRead)?;
    let include_roles = auth_user.has_permission(Perm::RoleRead);
    Ok(Json(
        users_service::list_users(state.get_pool(), include_roles).await?,
    ))
}

async fn create_user(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Json(user): Json<NewUser>,
) -> Result<(StatusCode, Json<User>), AppError> {
    auth_user.require_permission(Perm::UserCreate)?;
    // 帶 role_ids 就等於在指派角色，門檻必須與 PUT /admin/users/{id}/roles 一致。
    // 少了這道，只有 user:create 的管理員可以繞過整個 role:assign 的把關。
    if !user.role_ids.is_empty() {
        auth_user.require_permission(Perm::RoleAssign)?;
    }
    let created = users_service::create_user(&state, &auth_user, user).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn delete_user(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(user_id): Path<i64>,
) -> Result<StatusCode, AppError> {
    auth_user.require_permission(Perm::UserDelete)?;
    users_service::delete_user(&state, &auth_user, user_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn set_user_roles(
    Extension(auth_user): Extension<AuthenticatedUser>,
    State(state): State<AppState>,
    Path(user_id): Path<i64>,
    Json(body): Json<SetUserRoles>,
) -> Result<StatusCode, AppError> {
    auth_user.require_permission(Perm::RoleAssign)?;
    users_service::set_user_roles(&state, &auth_user, user_id, body.role_ids).await?;
    Ok(StatusCode::NO_CONTENT)
}
