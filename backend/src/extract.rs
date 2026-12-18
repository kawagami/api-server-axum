//! 全站的 extractor —— `Json` / `Query` / `Path` 一律用這裡的，**不要直接用 axum 的**。
//!
//! 差別只有一件事：rejection 轉成 `AppError`。
//!
//! axum 原生 extractor 被拒絕時會直接回一段**純文字**（`Failed to deserialize the JSON
//! body into the target type: missing field \`occurred_at\``），那條路徑完全不經過
//! `AppError::into_response`，於是：
//! - body 形狀跟全站其他錯誤不一樣（客戶端要 parse 兩種格式）
//! - **沒有 `request_id`**，使用者回報「送出沒反應」時對不到任何 log
//! - **不落 log**：`logs` 表裡查不到這個請求失敗過
//!
//! 而少填一個欄位這種 400/422，正是回報量最大的那類問題。
//!
//! ⚠️ **`Json` / `Query` 的狀態碼一律沿用 axum 原本回的**（`RequestError::Rejection` 帶著
//! `status` 走），只換 body。逐一映射到既有 variant 會在 axum 新增 rejection 種類時悄悄改掉狀態碼。
//! `Path` 例外：4xx 一律 404，理由見 `path_to_app_error`。
//!
//! ⚠️ **`clippy.toml` 把 `axum::Json` / `axum::extract::Query` / `axum::extract::Path`
//! 列為禁用型別**，CI 跑的是 `cargo clippy -- -D warnings`，所以用錯會直接紅燈。
//! 這是刻意的：漏用這裡的版本沒有任何執行期徵兆，只能靠 lint 擋。
//!
//! 蓋不到的仍有兩處（那兩個不是 extractor）：`RequestBodyLimitLayer` 的 413、
//! Router 對不上 method 的 405。

// 這裡就是那個包裝層，本來就得直接碰 axum 的原生型別
#![allow(clippy::disallowed_types)]

use crate::errors::{normalize_error_response, AppError, RequestError, SystemError};
use axum::{
    extract::{FromRequest, FromRequestParts, OptionalFromRequest, Request},
    http::request::Parts,
    response::{IntoResponse, Response},
};
use serde::{de::DeserializeOwned, Serialize};

/// rejection → `AppError`（`Json` / `Query` 用；`Path` 走下面的 `path_to_app_error`）。
///
/// 5xx 的 rejection 只有 `PathRejection::MissingPathParams`（handler 的 `Path<T>` 與
/// 路由上的 `{param}` 對不起來 —— 那是**我們寫錯**，不是使用者送錯），所以轉成
/// `SystemError`：它才會記 ERROR、才會被當成要修的 bug。
fn to_app_error<R>(rejection: R) -> AppError
where
    R: IntoResponse + std::fmt::Display,
{
    let message = rejection.to_string();
    let status = rejection.into_response().status();
    normalize_error_response(status, message)
}

/// `axum::Json` 的替身：extractor 的 rejection 走 `AppError`，回應行為完全相同。
pub struct Json<T>(pub T);

impl<T, S> FromRequest<S> for Json<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        let axum::Json(value) = <axum::Json<T> as FromRequest<S>>::from_request(req, state)
            .await
            .map_err(to_app_error)?;
        Ok(Self(value))
    }
}

/// `Option<Json<T>>`（body 可有可無的端點，如 `POST /member/vocab/runs`）走的是
/// 另一條 trait，不 impl 這個的話那種 handler 會編不過
impl<T, S> OptionalFromRequest<S> for Json<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(req: Request, state: &S) -> Result<Option<Self>, Self::Rejection> {
        match <axum::Json<T> as OptionalFromRequest<S>>::from_request(req, state).await {
            Ok(Some(axum::Json(value))) => Ok(Some(Self(value))),
            Ok(None) => Ok(None),
            Err(rejection) => Err(to_app_error(rejection)),
        }
    }
}

/// `Json` 同時是回應型別，這個 impl 讓 handler 的回傳型別不必換回 axum 的
impl<T: Serialize> IntoResponse for Json<T> {
    fn into_response(self) -> Response {
        axum::Json(self.0).into_response()
    }
}

/// `axum::extract::Query` 的替身
pub struct Query<T>(pub T);

impl<T, S> FromRequestParts<S> for Query<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let axum::extract::Query(value) =
            axum::extract::Query::<T>::from_request_parts(parts, state)
                .await
                .map_err(to_app_error)?;
        Ok(Self(value))
    }
}

/// `Path` 專用的 rejection → `AppError`：4xx 一律 **404**（`RequestError::NotFound`）。
///
/// path 參數是資源位址的一段，`/blogs/null`、`/members/abc` 解析不了 = 這個網址底下沒有資源，
/// 跟「格式對但查無此筆」對呼叫端是同一件事。沿用 axum 的 400 的話，每個拿網址列參數打 API
/// 的前端頁面都得把 400 也當成不存在（曾有三處這樣補），漏一處就是訪客看到 500 錯誤頁。
/// 「4xx 全部 → 404」是對整類的定義，不是逐種映射，axum 新增 rejection 種類也不會漂移。
/// 來源幾乎都是壞連結或掃站，跟 `NotFound` 同樣降到 debug；原因只留在 debug log。
/// 5xx（`MissingPathParams`）是我們寫錯，照樣記 ERROR。
fn path_to_app_error<R>(rejection: R) -> AppError
where
    R: IntoResponse + std::fmt::Display,
{
    let message = rejection.to_string();
    let status = rejection.into_response().status();
    if status.is_server_error() {
        return AppError::SystemError(SystemError::Internal(message));
    }
    tracing::debug!(%status, %message, "path 參數解析失敗，回 404");
    RequestError::NotFound.into()
}

/// `axum::extract::Path` 的替身
pub struct Path<T>(pub T);

impl<T, S> FromRequestParts<S> for Path<T>
where
    T: DeserializeOwned + Send,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let axum::extract::Path(value) = axum::extract::Path::<T>::from_request_parts(parts, state)
            .await
            .map_err(path_to_app_error)?;
        Ok(Self(value))
    }
}

#[cfg(test)]
mod tests {
    use super::Path;
    use axum::{body::Body, http::Request, http::StatusCode, routing::get, Router};
    use tower::ServiceExt;

    async fn status_of(uri: &str) -> StatusCode {
        let app = Router::new().route(
            "/items/{id}",
            get(|Path(id): Path<i64>| async move { id.to_string() }),
        );
        app.oneshot(Request::get(uri).body(Body::empty()).unwrap())
            .await
            .unwrap()
            .status()
    }

    /// 前端拿網址列參數打 API 的頁面只認 404 = 不存在；回 400 會變成未處理例外（500 頁）
    #[tokio::test]
    async fn unparsable_path_param_is_404() {
        assert_eq!(status_of("/items/42").await, StatusCode::OK);
        assert_eq!(status_of("/items/abc").await, StatusCode::NOT_FOUND);
        assert_eq!(status_of("/items/null").await, StatusCode::NOT_FOUND);
    }
}
