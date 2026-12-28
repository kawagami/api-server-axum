//! 對外 HTTP 呼叫的唯一出口。
//!
//! 呼叫端自己用 reqwest 的 `RequestBuilder` 組請求（method / header / form / query 都在那），
//! 交給 [`send_checked`] 送出；要 JSON 就再過 [`read_json`]。三件事在這裡統一做，呼叫端不必重寫：
//!
//! 1. 連線階段的暫時性失敗重試（[`send_retrying`]）
//! 2. 非 2xx 一律變成 `AppError::UpstreamError`（502），訊息帶狀態碼，回應開頭一段進 log
//! 3. 解析失敗同樣是 `UpstreamError`，並附回應開頭 —— 只靠 `reqwest::Response::json` 的話，
//!    對方被擋回 HTML 時 log 只剩一句 `error decoding response body`
//!
//! `clippy.toml` 禁用 `RequestBuilder::send`，[`send_retrying`] 是唯一例外。

use crate::errors::AppError;
use reqwest::{RequestBuilder, Response, StatusCode, Url};
use serde::de::DeserializeOwned;
use std::time::Duration;

/// 錯誤訊息附上的回應開頭字數
const BODY_SNIPPET_CHARS: usize = 200;

/// 送出請求並檢查狀態碼。所有對外呼叫的入口。
///
/// 非 2xx → `UpstreamError`：Display 是 `host/path 回 503 Service Unavailable`（會出站），
/// 回應開頭只在 source 裡（只進 log）。
pub async fn send_checked(builder: RequestBuilder) -> Result<Response, AppError> {
    send_checked_or(builder, |_, _| None).await
}

/// 同 [`send_checked`]，但非 2xx 時先讓 `classify` 看狀態碼與 body：回 `Some` 就用那個錯誤，
/// `None` 照舊 `UpstreamError`。
///
/// 給「上游明確說是請求端帶來的東西錯」的情況（例：OAuth code 無效）—— 那不是上游故障，
/// 不該以 502 + ERROR 出現在錯誤清單裡。
pub async fn send_checked_or(
    builder: RequestBuilder,
    classify: impl FnOnce(StatusCode, &str) -> Option<AppError>,
) -> Result<Response, AppError> {
    let response = send_retrying(builder).await?;
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let target = endpoint(response.url());
    let body = response.text().await.unwrap_or_default();
    if let Some(err) = classify(status, &body) {
        return Err(err);
    }
    Err(upstream_error(format!("{target} 回 {status}"), &body))
}

/// 讀完 body 再解析 JSON；失敗時錯誤附 serde 原因與回應開頭。
pub async fn read_json<T: DeserializeOwned>(response: Response) -> Result<T, AppError> {
    let target = endpoint(response.url());
    let text = response.text().await?;
    serde_json::from_str(&text)
        .map_err(|e| upstream_error(format!("{target} 回應解析失敗: {e}"), &text))
}

/// 建一個 `UpstreamError`：`summary` 是對外訊息，`body` 的開頭放進 source 只進 log。
///
/// 上游回應的內容不可信也可能很長（整頁 HTML），不能讓它出站；但沒有它 log 又分不出
/// 「對方暫時掛掉」還是「格式永久改了」。
pub fn upstream_error(summary: impl Into<String>, body: &str) -> AppError {
    AppError::UpstreamError(anyhow::anyhow!("body: {}", body_snippet(body)).context(summary.into()))
}

/// `host/path`，不含 query —— query 可能帶使用者輸入，這段會出站
fn endpoint(url: &Url) -> String {
    format!("{}{}", url.host_str().unwrap_or("?"), url.path())
}

/// 回應開頭一小段、空白壓成單一空格
fn body_snippet(text: &str) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out: String = flat.chars().take(BODY_SNIPPET_CHARS).collect();
    if flat.chars().count() > BODY_SNIPPET_CHARS {
        out.push('…');
    }
    out
}

/// 送出請求，對**連線階段**的失敗（`is_connect()`：DNS 解析、TCP connect、connect 逾時）重試，
/// 最多送 4 次（中間退避 250 / 500 / 1000ms，合計 1.75 秒）。
///
/// 為什麼要重試：這台機器對外連線偶發單發的 connect / DNS 失敗（Docker 內嵌 DNS 回 AAAA-only、
/// 或解析整個失敗），**重新 resolve 就通**。不重試的話一次抖動就讓 member 登入 502、
/// 或讓排程掉到 job 層退避 1800 / 3600 秒。成因與統計見 `deploy/INCIDENTS.md`。
///
/// **只重試 `is_connect()`，不重試 `is_timeout()`**：client 的 30 秒是整個
/// 請求的逾時，逾時時請求可能早已送達 —— OAuth 的 code 只能換一次，重送必失敗。
/// connect 階段的逾時另由 client 的
/// `connect_timeout`（`state.rs`）收斂，它算 `is_connect()`，照樣重試。
///
/// 預算：每支最壞 = connect_timeout 3 秒 × 4 + 1.75 秒；GitHub 登入序列 3 支合計約 41 秒，
/// 要留在 60 秒 request timeout 內 —— 放寬次數或 connect_timeout 前先算這條。
#[allow(clippy::disallowed_methods)]
async fn send_retrying(builder: RequestBuilder) -> Result<Response, reqwest::Error> {
    /// 總嘗試次數（含第一次）
    const ATTEMPTS: u32 = 4;
    /// 退避基數，實際等待是 base × 2^(第幾次-1)
    const BACKOFF_MS: u64 = 250;

    let mut attempt = 1;
    loop {
        // body 不可重放（串流）時沒有重試的餘地，直接送一次。
        // 目前所有呼叫端都是 form / json / 無 body（都在記憶體裡），走不到這條。
        let Some(cloned) = builder.try_clone() else {
            return builder.send().await;
        };

        match cloned.send().await {
            Ok(response) => return Ok(response),
            Err(e) => {
                if attempt >= ATTEMPTS || !e.is_connect() {
                    return Err(e);
                }
                let backoff_ms = BACKOFF_MS << (attempt - 1);
                // 字串是監控條件（`deploy/README.md`：`kawa-logs logs -q "對外請求暫時性失敗"`），別改
                tracing::warn!(
                    "對外請求暫時性失敗（第 {}/{} 次），{}ms 後重試: {}",
                    attempt,
                    ATTEMPTS,
                    backoff_ms,
                    error_chain(&e)
                );
                tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
                attempt += 1;
            }
        }
    }
}

/// 把整條 source chain 串成一行。`reqwest::Error` 的 Display 只有
/// `error sending request for url (…)`，errno 全在底下的 source 裡。
fn error_chain(err: &dyn std::error::Error) -> String {
    use std::fmt::Write;

    let mut out = err.to_string();
    let mut source = err.source();
    while let Some(cause) = source {
        let _ = write!(out, " <- {cause}");
        source = cause.source();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// 本機假上游：每條連線讀一次請求、回 `reply`（None = 永遠不回）。回傳位址與連線計數。
    async fn fake_upstream(reply: Option<&'static str>) -> (String, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let counter = hits.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    return;
                };
                counter.fetch_add(1, Ordering::SeqCst);
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = sock.read(&mut buf).await;
                    match reply {
                        Some(r) => {
                            let _ = sock.write_all(r.as_bytes()).await;
                        }
                        None => tokio::time::sleep(Duration::from_secs(30)).await,
                    }
                });
            }
        });
        (format!("http://{addr}/api/x?secret=1"), hits)
    }

    fn http_reply(status: &str, body: &str) -> &'static str {
        Box::leak(
            format!(
                "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            )
            .into_boxed_str(),
        )
    }

    #[tokio::test]
    async fn non_2xx_is_upstream_error_with_body_only_in_source() {
        let (url, _) = fake_upstream(Some(http_reply(
            "503 Service Unavailable",
            "<html> down </html>",
        )))
        .await;
        let err = send_checked(reqwest::Client::new().get(&url))
            .await
            .unwrap_err();

        assert!(matches!(err, AppError::UpstreamError(_)));
        let shown = err.to_string();
        assert!(shown.contains("127.0.0.1/api/x 回 503"), "{shown}");
        // 出站訊息不含 query 與上游 body
        assert!(
            !shown.contains("secret") && !shown.contains("down"),
            "{shown}"
        );
        // log（{:?}）看得到 body
        assert!(format!("{err:?}").contains("body: <html> down </html>"));
    }

    #[tokio::test]
    async fn classify_overrides_upstream_error_only_when_it_returns_some() {
        let reply = http_reply("400 Bad Request", r#"{"error":"invalid_grant"}"#);
        let (url, _) = fake_upstream(Some(reply)).await;
        let err = send_checked_or(reqwest::Client::new().get(&url), |status, body| {
            (status == StatusCode::BAD_REQUEST && body.contains("invalid_grant"))
                .then_some(AppError::AuthError(crate::errors::AuthError::InvalidToken))
        })
        .await
        .unwrap_err();
        assert!(matches!(
            err,
            AppError::AuthError(crate::errors::AuthError::InvalidToken)
        ));

        let (url, _) = fake_upstream(Some(reply)).await;
        let err = send_checked_or(reqwest::Client::new().get(&url), |_, _| None)
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::UpstreamError(_)));
    }

    #[tokio::test]
    async fn success_passes_and_read_json_reports_snippet() {
        let (url, _) = fake_upstream(Some(http_reply("200 OK", "<html>blocked</html>"))).await;
        let res = send_checked(reqwest::Client::new().get(&url))
            .await
            .unwrap();
        let err = read_json::<serde_json::Value>(res).await.unwrap_err();

        assert!(matches!(err, AppError::UpstreamError(_)));
        assert!(err.to_string().contains("回應解析失敗"), "{err}");
        assert!(format!("{err:?}").contains("body: <html>blocked</html>"));
    }

    #[tokio::test]
    async fn request_timeout_is_not_retried() {
        // 對方收到請求但不回 —— 請求已送達，重送會讓 OAuth code 這類一次性的東西用兩次
        let (url, hits) = fake_upstream(None).await;
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(300))
            .build()
            .unwrap();
        let err = send_checked(client.get(&url)).await.unwrap_err();

        assert!(matches!(err, AppError::UpstreamError(_)));
        tokio::time::sleep(Duration::from_millis(400)).await;
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn connect_failure_is_retried() {
        // 綁了再放掉 = 一個確定沒人聽的 port（connection refused 屬 is_connect）
        let addr = TcpListener::bind("127.0.0.1:0")
            .await
            .unwrap()
            .local_addr()
            .unwrap();
        let started = std::time::Instant::now();
        let err = send_checked(reqwest::Client::new().get(format!("http://{addr}/")))
            .await
            .unwrap_err();

        assert!(matches!(err, AppError::UpstreamError(_)));
        // 三次退避 250 + 500 + 1000ms 都等過了
        assert!(
            started.elapsed() >= Duration::from_millis(1750),
            "{:?}",
            started.elapsed()
        );
    }

    #[test]
    fn body_snippet_truncates_by_chars() {
        assert_eq!(body_snippet("短"), "短");
        let long = "字".repeat(BODY_SNIPPET_CHARS + 5);
        let s = body_snippet(&long);
        assert_eq!(s.chars().count(), BODY_SNIPPET_CHARS + 1);
        assert!(s.ends_with('…'));
    }
}
