use crate::state::Settings;
use lettre::{
    message::header::ContentType, transport::smtp::authentication::Credentials, AsyncSmtpTransport,
    AsyncTransport, Message, Tokio1Executor,
};
use std::sync::{LazyLock, Mutex};

/// 寄信沒送出去的兩種原因。
///
/// **呼叫端只需要知道「這封信到底有沒有送出去」** —— 有 `mark_notified` 這類「標了就
/// 永遠不會再寄」的動作時，一律只在 `Ok` 之後才標。
///
/// 寄失敗若只記 log 吞掉、呼叫端照樣標記，那筆通知就**永久遺失**（政府標案公告掉過一筆）。
#[derive(Debug)]
pub enum SendError {
    /// SMTP 未設定。商家 instance 的常態，**刻意不記 log**
    NotConfigured,
    /// 真的寄失敗（已在 `send_to` 內記 ERROR，不必再記一次）
    Failed,
}

/// 寄給後台預設通知信箱（notify_email，未設定則寄件帳號本身）
pub async fn send_notification(
    settings: &Settings,
    subject: &str,
    body: String,
) -> Result<(), SendError> {
    let to = settings
        .get("notify_email")
        .filter(|s| !s.is_empty())
        .or_else(|| settings.get("smtp_username").filter(|s| !s.is_empty()));
    let Some(to) = to else {
        return Err(SendError::NotConfigured);
    };
    send_to(settings, &to, subject, body).await
}

/// 寄給指定收件人；SMTP 未設定回 `NotConfigured`（不記 log，那是設定問題不是故障）
pub async fn send_to(
    settings: &Settings,
    to: &str,
    subject: &str,
    body: String,
) -> Result<(), SendError> {
    let Some(username) = settings.get("smtp_username").filter(|s| !s.is_empty()) else {
        return Err(SendError::NotConfigured);
    };
    let Some(password) = settings.get("smtp_password").filter(|s| !s.is_empty()) else {
        return Err(SendError::NotConfigured);
    };

    // 總嘗試次數（含第一次）。理由同 `utils::reqwest::send_retrying`：這台機器對外連線
    // 偶爾會在 connect 階段抖一下，而通知信失敗的代價是「新標案沒人知道」。
    const ATTEMPTS: u32 = 3;
    const BACKOFF_MS: u64 = 300;

    let mut attempt = 1;
    loop {
        match send_email(&username, &password, to, subject, body.clone()).await {
            Ok(_) => {
                tracing::info!("email sent: {} -> {}", subject, to);
                return Ok(());
            }
            Err(e) => {
                if attempt >= ATTEMPTS || !is_connection_failure(&e) {
                    tracing::error!("email fail [{}]: {}", subject, e);
                    return Err(SendError::Failed);
                }
                tracing::warn!(
                    "寄信連線失敗（第 {}/{} 次），{}ms 後重試 [{}]: {}",
                    attempt,
                    ATTEMPTS,
                    BACKOFF_MS * attempt as u64,
                    subject,
                    e
                );
                tokio::time::sleep(std::time::Duration::from_millis(
                    BACKOFF_MS * attempt as u64,
                ))
                .await;
                attempt += 1;
            }
        }
    }
}

/// 只有「**連線階段**」的失敗才重試。
///
/// 訊息一旦進了 SMTP 對話（對方回了狀態碼、或連線在 DATA 之後斷掉），重試就可能讓
/// 同一封信寄兩次 —— 對通知信來說那比慢一輪更糟。判斷方式是往 source chain 找
/// `io::Error`，只認那幾種「還沒接上」的 kind（`is_timeout` 也是這樣實作的）。
fn is_connection_failure(err: &anyhow::Error) -> bool {
    let mut source: Option<&(dyn std::error::Error + 'static)> = Some(err.as_ref());
    while let Some(e) = source {
        if let Some(io) = e.downcast_ref::<std::io::Error>() {
            return matches!(
                io.kind(),
                std::io::ErrorKind::AddrNotAvailable      // 這次撞的就是這個（os error 99）
                    | std::io::ErrorKind::ConnectionRefused
                    | std::io::ErrorKind::NetworkUnreachable
                    | std::io::ErrorKind::HostUnreachable
                    | std::io::ErrorKind::TimedOut
            );
        }
        source = e.source();
    }
    false
}

/// 已建好的 transport（帶 lettre 的連線池，見 Cargo.toml 的 `pool` feature）。
///
/// 每封信重建一個 transport＝每封信一次完整的 TCP + STARTTLS + AUTH 握手，而標案 /
/// torrent 完成通知可能同一輪接連寄出；憑證沒變就重用同一個，池才留得住連線。
///
/// 用 `std::sync::Mutex` 而非 tokio 的：臨界區只有 clone 與 build，都是同步的，
/// **不跨 `.await`**（`send` 拿到 clone 之後才 await，鎖早已釋放）。
static MAILER: LazyLock<Mutex<Option<CachedMailer>>> = LazyLock::new(|| Mutex::new(None));

struct CachedMailer {
    username: String,
    password: String,
    transport: AsyncSmtpTransport<Tokio1Executor>,
}

/// 憑證與快取相同就重用，否則重建（`smtp_username` / `smtp_password` 是可熱更新的
/// app_settings，改了必須立刻換掉手上這個，不能等重啟）。
fn mailer_for(
    username: &str,
    password: &str,
) -> anyhow::Result<AsyncSmtpTransport<Tokio1Executor>> {
    let mut cached = MAILER
        .lock()
        .map_err(|_| anyhow::anyhow!("mailer lock poisoned"))?;
    if let Some(current) = cached.as_ref() {
        if current.username == username && current.password == password {
            return Ok(current.transport.clone());
        }
    }

    let transport = AsyncSmtpTransport::<Tokio1Executor>::starttls_relay("smtp.gmail.com")?
        .credentials(Credentials::new(username.to_owned(), password.to_owned()))
        .build();
    *cached = Some(CachedMailer {
        username: username.to_owned(),
        password: password.to_owned(),
        transport: transport.clone(),
    });
    Ok(transport)
}

/// 整封信（連線 + TLS + SMTP 對話）的上限。lettre 自己的 timeout 在 tokio 下只管 TCP connect，
/// 對方接了連線卻不回應時 `send` 永遠不返回，呼叫的排程會抱著防重疊鎖、從此每輪都被跳過。
///
/// 逾時不重試（`is_connection_failure` 認不得它）：信可能已經送達，重試會寄兩次。
const SEND_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

async fn send_email(
    username: &str,
    password: &str,
    to: &str,
    subject: &str,
    body: String,
) -> anyhow::Result<()> {
    let email = Message::builder()
        .from(username.parse()?)
        .to(to.parse()?)
        .subject(subject)
        .header(ContentType::TEXT_PLAIN)
        .body(body)?;

    let mailer = mailer_for(username, password)?;
    tokio::time::timeout(SEND_TIMEOUT, mailer.send(email))
        .await
        .map_err(|_| anyhow::anyhow!("SMTP {} 秒內沒有完成", SEND_TIMEOUT.as_secs()))??;
    Ok(())
}
