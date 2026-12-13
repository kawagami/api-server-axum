use axum::extract::ws::Message;
use bb8::Pool as RedisPool;
use bb8_redis::RedisConnectionManager;
use reqwest::Client;
use serde::Serialize;
use sqlx::{postgres::PgPoolOptions, Pool, Postgres};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex, RwLock},
    time::Duration,
};
use tokio::sync::{mpsc, Notify};

use crate::batch_writer::CHANNEL_CAPACITY as AUDIT_CHANNEL_CAPACITY;
use crate::games::registry::GameRegistry;
use crate::repositories::audit_logs::AuditEntry;
use crate::services::system_metrics::CpuTimes;
use crate::services::torrents::TorrentManager;
use crate::storage::Storage;
use crate::structs::config::AppConfig;
use crate::structs::features::Feature;
use crate::structs::ws::WsEvent;
use std::collections::HashSet;

struct AppStateInner {
    pg_pool: Pool<Postgres>,
    redis_pool: RedisPool<RedisConnectionManager>,
    http_client: Client,
    connections: ConnectionMap,
    storage: Storage,
    config: AppConfig,
    /// runtime 設定（app_settings 表 + 由它衍生的 enabled_features / webauthn），見 [`SettingsStore`]
    settings: SettingsStore,
    torrents: TorrentManager,
    games: GameRegistry,
    /// 稽核紀錄的批次寫入佇列（消費端 = `services::audit_logs::audit_writer`）
    audit_tx: mpsc::Sender<AuditEntry>,
    /// 上一次讀到的 /proc/stat 累計值，`CollectSystemMetrics` 用來算整個採樣間隔的 CPU 平均。
    /// None = 行程剛起來還沒有基準（第一輪不落地）。
    cpu_times: Arc<RwLock<Option<CpuTimes>>>,
}

impl AppStateInner {
    /// 一併回傳稽核佇列的接收端 —— 呼叫端必須把它交給
    /// `services::audit_logs::audit_writer`，否則佇列會塞滿、稽核靜默消失。
    async fn new() -> (Self, mpsc::Receiver<AuditEntry>) {
        let db_connection_str = std::env::var("DATABASE_URL").expect("找不到 DATABASE_URL");

        let pg_pool = PgPoolOptions::new()
            .max_connections(20)
            .acquire_timeout(Duration::from_secs(3))
            .connect(&db_connection_str)
            .await
            .expect("can't connect to database");

        let redis_url = crate::repositories::redis::redis_url_from_env();
        let manager = RedisConnectionManager::new(redis_url)
            .expect("Failed to create Redis connection manager");
        // connection_timeout 對齊 PG 的 acquire_timeout(3s)。bb8 預設是 30 秒：Redis 卡住時
        // 每個 `/admin/*`、登入、限流端點都會掛滿 30 秒才回錯，期間佔著 worker。
        let redis_pool = bb8::Pool::builder()
            .connection_timeout(Duration::from_secs(3))
            .build(manager)
            .await
            .expect("Failed to build Redis connection pool");

        // connect 階段的逾時屬 `is_connect()`，`utils::reqwest::send_retrying` 會重試（最多 4 次）；
        // 整體 30 秒逾時則可能已送達，不重試。3 秒的理由：GitHub 登入序列打 3 支對外 API，
        // 每支最壞 4×3 + 1.75 秒，三支合計約 41 秒，要留在 60 秒 request timeout 內（5 秒會到 65 秒）。
        let http_client = Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(30))
            .build()
            .expect("Failed to build HTTP client");

        let (audit_tx, audit_rx) = mpsc::channel(AUDIT_CHANNEL_CAPACITY);

        let inner = Self {
            pg_pool,
            redis_pool,
            http_client,
            connections: Arc::new(Mutex::new(HashMap::new())),
            storage: Storage::from_env(),
            config: AppConfig::from_env(),
            settings: SettingsStore::default(),
            torrents: TorrentManager::new().await,
            games: GameRegistry::new(),
            audit_tx,
            cpu_times: Arc::new(RwLock::new(None)),
        };
        (inner, audit_rx)
    }
}

/// WS 連線表。**std Mutex，鎖不得跨 `.await`**（clippy `await_holding_lock` 守著）：
/// 送出只是把訊息丟進該連線的 [`WsOutbox`]（同步 `try_send`），所以持鎖期間沒有任何 IO，
/// `send_to` / `broadcast` 也因此可以是同步函式、不必 spawn。
pub type ConnectionMap = Arc<Mutex<HashMap<SocketAddr, TrackedConnection>>>;

/// 每條 WS 連線的送出佇列容量（單位是「批」，見 [`WsOutbox::push`]）。
///
/// 正常客戶端的佇列幾乎恆為空（writer task 一收到就寫）；會塞滿的只有「TCP 還活著但不讀」
/// 的連線 —— 那種連線留著只會讓訊息無限堆積，所以滿了就收線，不擋送出端。
pub const WS_OUTBOX_CAPACITY: usize = 128;

/// 單條 WS 連線的送出端。訊息丟進 bounded channel，由該連線**唯一**的 writer task
/// （`services::ws::socket::write_loop`）依序寫出 —— 沒有 sink 鎖、沒有每則訊息一個 spawn。
///
/// 別改回 `Arc<Mutex<SplitSink>>` + 每則 spawn 搶鎖：對端不讀時 `send().await` 卡住、鎖不釋放，
/// 排隊 task 無上限累積，ping task 也卡在同一把鎖、Pong 逾時判斷跑不到 —— 連線與遊戲桌位永遠清不掉。
#[derive(Clone)]
pub struct WsOutbox {
    tx: mpsc::Sender<Vec<Message>>,
    /// 佇列滿時通知 writer task 收線（`Notify` 會保留一個 permit，writer 還沒在等也不會漏）
    kill: Arc<Notify>,
}

impl WsOutbox {
    /// 回傳送出端與 writer task 要持有的接收端 / 收線訊號。
    pub fn new() -> (Self, mpsc::Receiver<Vec<Message>>, Arc<Notify>) {
        let (tx, rx) = mpsc::channel(WS_OUTBOX_CAPACITY);
        let kill = Arc::new(Notify::new());
        (
            WsOutbox {
                tx,
                kill: kill.clone(),
            },
            rx,
            kill,
        )
    }

    /// 丟一批訊息進佇列。**一批 = channel 的一格**，writer 整批寫完才取下一批，
    /// 所以批內順序保證、別的送出也插不進批次中間（遊戲協定依賴這點，見 [`AppState::send_many`]）。
    ///
    /// 回傳 false = 沒送進去：佇列已滿（已觸發收線）或連線已在收尾。呼叫端通常不必處理 ——
    /// 清理一律由 `handle_socket` 走完。
    pub fn push(&self, batch: Vec<Message>) -> bool {
        match self.tx.try_send(batch) {
            Ok(()) => true,
            Err(mpsc::error::TrySendError::Full(_)) => {
                self.kill.notify_one();
                false
            }
            Err(mpsc::error::TrySendError::Closed(_)) => false,
        }
    }
}

pub struct TrackedConnection {
    pub connected_at: std::time::SystemTime,
    pub sender: WsOutbox,
    pub user_name: Option<String>,
    pub real_ip: String,
    pub user_agent: String,
    /// 是否開著後台檔案傳輸頁（`transfer_join` / `transfer_leave`），見 `services::ws::transfer`
    pub transfer_ready: bool,
}

#[derive(Serialize)]
pub struct DisplayTrackedConnection {
    pub addr: String,
    /// ISO-8601 毫秒 UTC 字串（`SystemTime` 預設序列化成 `{secs,nanos}` 物件，前端不好用）。
    /// 固定寬度，字典序 == 時間序，可直接拿來排序。
    pub connected_at: String,
    pub user_name: Option<String>,
    pub real_ip: String,
    pub user_agent: String,
}

/// 從 settings map 建 Webauthn instance；缺值/無效回 None（只記 log，不擋其他設定重載）
fn build_webauthn(map: &HashMap<String, String>) -> Option<webauthn_rs::Webauthn> {
    let rp_id = map.get("webauthn_rp_id").filter(|v| !v.is_empty())?;
    let rp_origin = map.get("webauthn_rp_origin").filter(|v| !v.is_empty())?;

    let url = match webauthn_rs::prelude::Url::parse(rp_origin) {
        Ok(url) => url,
        Err(e) => {
            tracing::error!("webauthn_rp_origin 不是合法 URL: {:?}", e);
            return None;
        }
    };
    match webauthn_rs::WebauthnBuilder::new(rp_id, &url)
        .and_then(|b| b.rp_name("Kawa Admin").build())
    {
        Ok(webauthn) => Some(webauthn),
        Err(e) => {
            tracing::error!(
                "Webauthn 建構失敗（檢查 webauthn_rp_id / webauthn_rp_origin）: {:?}",
                e
            );
            None
        }
    }
}

/// 某一刻的 runtime 設定快照：app_settings 原始值 + reload 時一併算好的衍生值。
struct SettingsSnapshot {
    map: HashMap<String, String>,
    /// None = 全開；由 enabled_features 設定值 parse 而來，檢查是 sync set lookup
    enabled_features: Option<HashSet<Feature>>,
    /// 由 webauthn_rp_id / webauthn_rp_origin 建構；None = 未設定/無效
    /// （passkey 端點回錯、密碼登入不受影響）
    webauthn: Option<webauthn_rs::Webauthn>,
}

/// runtime 設定的**唯讀快照**（`AppState::get_settings()` 取得）。
///
/// 三樣東西（原始 map / enabled_features / webauthn）住在同一個 `Arc` 裡、reload 時整份換掉，
/// 所以讀到的永遠是同一版本；別拆回三把各自的 `RwLock`，
/// 那會在更新瞬間讀到「新 map + 舊 webauthn」的混合狀態。
///
/// 快照不會跟著 reload 變：一個請求 / 一輪 job 從頭到尾看到同一份設定，這正是要的語意。
/// **不要把它存進長駐結構**，要最新值就每次重新 `get_settings()`。
#[derive(Clone)]
pub struct Settings(Arc<SettingsSnapshot>);

impl Settings {
    pub fn get(&self, key: &str) -> Option<String> {
        self.0.map.get(key).cloned()
    }

    pub fn feature_enabled(&self, feature: Feature) -> bool {
        match self.0.enabled_features.as_ref() {
            None => true,
            Some(set) => set.contains(&feature),
        }
    }

    /// Webauthn instance（Clone 出去用）；None = 設定缺漏或無效
    pub fn webauthn(&self) -> Option<webauthn_rs::Webauthn> {
        self.0.webauthn.clone()
    }
}

/// [`Settings`] 快照的存放處。讀 = 讀鎖內 clone 一個 `Arc`；reload = 在鎖外建好新快照、
/// 進寫鎖只做一次指標替換。鎖從不跨 `.await`。
pub struct SettingsStore(RwLock<Arc<SettingsSnapshot>>);

impl Default for SettingsStore {
    fn default() -> Self {
        SettingsStore(RwLock::new(Arc::new(SettingsSnapshot {
            map: HashMap::new(),
            enabled_features: None,
            webauthn: None,
        })))
    }
}

impl SettingsStore {
    pub fn current(&self) -> Settings {
        Settings(self.0.read().unwrap().clone())
    }

    pub async fn reload(&self, pool: &Pool<Postgres>) {
        match crate::repositories::app_settings::get_all(pool).await {
            Ok(rows) => {
                let map: HashMap<String, String> =
                    rows.into_iter().map(|s| (s.key, s.value)).collect();
                let enabled_features = map
                    .get("enabled_features")
                    .and_then(|v| Feature::parse_setting(v));
                let webauthn = build_webauthn(&map);
                // logs 表的落地門檻。值住在 logging.rs 的 static（subscriber 是 process
                // 全域、且早於 AppState 就存在），這裡只負責把設定推過去。
                if let Some(level) = map.get("log_db_level") {
                    crate::logging::set_db_level(level);
                }
                let snapshot = Arc::new(SettingsSnapshot {
                    map,
                    enabled_features,
                    webauthn,
                });
                *self.0.write().unwrap() = snapshot;
            }
            Err(e) => {
                tracing::error!("Failed to reload app_settings: {:?}", e);
            }
        }
    }
}

#[derive(Clone)]
pub struct AppState(Arc<AppStateInner>);

impl AppState {
    /// 見 [`AppStateInner::new`]：回傳的 receiver 必須交給稽核批次寫入器。
    pub async fn new() -> (Self, mpsc::Receiver<AuditEntry>) {
        let (app_state, audit_rx) = AppStateInner::new().await;
        (AppState(Arc::new(app_state)), audit_rx)
    }

    pub fn get_pool(&self) -> &Pool<Postgres> {
        &self.0.pg_pool
    }

    pub async fn get_redis_conn(
        &self,
    ) -> Result<bb8::PooledConnection<'_, RedisConnectionManager>, redis::RedisError> {
        self.0.redis_pool.get().await.map_err(|e| {
            tracing::error!("Failed to get Redis connection: {:?}", e);
            match e {
                bb8::RunError::User(redis_err) => redis_err,
                bb8::RunError::TimedOut => redis::RedisError::from((
                    redis::ErrorKind::Io,
                    "Redis connection pool timed out",
                )),
            }
        })
    }

    pub fn get_redis_pool(&self) -> &RedisPool<RedisConnectionManager> {
        &self.0.redis_pool
    }

    pub fn get_http_client(&self) -> &Client {
        &self.0.http_client
    }

    pub fn get_connections(&self) -> &ConnectionMap {
        &self.0.connections
    }

    pub fn get_storage(&self) -> &Storage {
        &self.0.storage
    }

    pub fn get_config(&self) -> &AppConfig {
        &self.0.config
    }

    pub fn get_torrents(&self) -> &TorrentManager {
        &self.0.torrents
    }

    pub fn games(&self) -> &GameRegistry {
        &self.0.games
    }

    /// 稽核佇列的送出端（audit middleware 用）
    pub fn get_audit_tx(&self) -> &mpsc::Sender<AuditEntry> {
        &self.0.audit_tx
    }

    /// CPU 採樣基準：上一輪讀到的 /proc/stat 累計值（行程剛起來時為 None）。
    /// 讀寫都只有 `CollectSystemMetrics` 一個呼叫端，而 scheduler 的 per-job guard 保證
    /// 上一輪沒跑完就跳過本輪，所以 get 與 set 分兩次 lock 不會交錯。
    pub fn cpu_times(&self) -> Option<CpuTimes> {
        *self.0.cpu_times.read().unwrap()
    }

    pub fn set_cpu_times(&self, now: CpuTimes) {
        *self.0.cpu_times.write().unwrap() = Some(now);
    }

    /// 點對點送文字訊息給單一連線（找不到連線就靜默丟棄）。
    pub fn send_to(&self, addr: SocketAddr, msg: String) {
        self.send_many(addr, vec![msg]);
    }

    /// 依序送多則訊息給同一連線 —— **抵達順序保證與 `msgs` 的順序一致**，且整批之間
    /// 不會被別的送出插隊。
    ///
    /// 遊戲協定依賴順序（阿瓦隆的私有 `role_assigned` 必須早於公開的階段訊息 —— 前端的
    /// `your_seat` 只從前者取；2 人局的 `move_made` 必須早於 `game_over`），倒序抵達會讓
    /// 客戶端在還不知道自己是誰的狀態下處理階段更新。
    ///
    /// 做法：整批是 [`WsOutbox`] channel 裡的**一格**，由該連線唯一的 writer task 整批寫出。
    /// 送出本身是同步 `try_send`，所以同一個呼叫端連續兩次 `send_to` 也保證先後順序。
    pub fn send_many(&self, addr: SocketAddr, msgs: Vec<String>) {
        if msgs.is_empty() {
            return;
        }
        let Some(outbox) = self.outbox_of(addr) else {
            return;
        };
        if !outbox.push(msgs.into_iter().map(|m| Message::Text(m.into())).collect()) {
            tracing::debug!("send_to {addr} 未送出：佇列已滿或連線收尾中");
        }
    }

    /// 取某連線的送出端（clone 出來後立刻放鎖）
    pub fn outbox_of(&self, addr: SocketAddr) -> Option<WsOutbox> {
        let conns = self.0.connections.lock().unwrap();
        conns.get(&addr).map(|c| c.sender.clone())
    }

    /// 送出一整批 outbox（遊戲框架的統一出口）。
    ///
    /// 同一收件人的多則訊息會併成一批有序送出（見 [`AppState::send_many`]），
    /// 不同收件人各有自己的佇列與 writer —— 慢速客戶端不會拖住其他人。
    pub fn send_outbox(&self, outbox: Vec<(SocketAddr, String)>) {
        for (addr, msgs) in group_by_addr(outbox) {
            self.send_many(addr, msgs);
        }
    }

    /// 當前 runtime 設定的快照（見 [`Settings`]）
    pub fn get_settings(&self) -> Settings {
        self.0.settings.current()
    }

    /// 設定的存放處：只有要 reload 的地方（設定更新 API、啟動）需要它，其餘一律 `get_settings()`
    pub fn settings_store(&self) -> &SettingsStore {
        &self.0.settings
    }

    pub async fn reload_settings(&self) {
        self.0.settings.reload(self.get_pool()).await;
    }

    /// 推給**所有**連線，含匿名訪客 —— 只能用在公開資訊（目前只有 `blog_created`）。
    /// 後台作業的事件（torrent 檔名、股票排程結果）一律 `broadcast_to_admins`，
    /// 否則任何訪客連上 `/ws` 就看得到管理員在下載什麼。
    pub fn broadcast(&self, event: WsEvent, data: serde_json::Value) {
        self.broadcast_filtered(crate::structs::ws::envelope(event.as_str(), data), false);
    }

    /// 只推給已通過 admin 驗證的連線（user_name 有值，即持 `ws:read` 換過 ticket 的）——
    /// 含個資（IP / UA）與後台作業（torrent、股票排程）的事件走這裡
    pub fn broadcast_to_admins(&self, event: WsEvent, data: serde_json::Value) {
        self.broadcast_filtered(crate::structs::ws::envelope(event.as_str(), data), true);
    }

    /// 廣播 — 先複製送出端清單釋放 map 鎖，再逐一丟進各連線的佇列。
    /// 每條連線各有 writer task，慢速客戶端不會卡住其他連線；`Message` 內是 `Bytes`，clone 不複製內容。
    fn broadcast_filtered(&self, msg: String, admins_only: bool) {
        let outboxes: Vec<WsOutbox> = {
            let conns = self.0.connections.lock().unwrap();
            conns
                .values()
                .filter(|c| !admins_only || c.user_name.is_some())
                .map(|c| c.sender.clone())
                .collect()
        };
        let msg = Message::Text(msg.into());
        for outbox in outboxes {
            outbox.push(vec![msg.clone()]);
        }
    }
}

/// 把 outbox 依收件人分組：**每組內維持原順序**，組間維持首次出現的順序。
///
/// 純函式、與 WS 無關，故可單測 —— 順序正確性就是它的全部職責。
/// 一批 outbox 最多幾十則，線性搜尋比 HashMap 省事，也不必再排序。
fn group_by_addr(outbox: Vec<(SocketAddr, String)>) -> Vec<(SocketAddr, Vec<String>)> {
    let mut grouped: Vec<(SocketAddr, Vec<String>)> = Vec::new();
    for (addr, msg) in outbox {
        match grouped.iter_mut().find(|(a, _)| *a == addr) {
            Some((_, msgs)) => msgs.push(msg),
            None => grouped.push((addr, vec![msg])),
        }
    }
    grouped
}

#[cfg(test)]
mod tests {
    use super::*;

    fn addr(last: u8) -> SocketAddr {
        format!("127.0.0.1:{}", 10000 + last as u16)
            .parse()
            .unwrap()
    }

    fn out(pairs: &[(u8, &str)]) -> Vec<(SocketAddr, String)> {
        pairs
            .iter()
            .map(|(a, m)| (addr(*a), m.to_string()))
            .collect()
    }

    /// 同一收件人的訊息必須維持 push 順序 —— 這正是遊戲協定依賴的性質
    /// （私有 `role_assigned` 早於公開階段訊息、`move_made` 早於 `game_over`）。
    #[test]
    fn keeps_order_within_recipient() {
        let grouped = group_by_addr(out(&[
            (1, "role_assigned"),
            (2, "role_assigned"),
            (1, "phase"),
            (2, "phase"),
            (1, "lobby_update"),
        ]));

        assert_eq!(grouped.len(), 2, "兩個收件人應分成兩組");
        assert_eq!(grouped[0].0, addr(1));
        assert_eq!(grouped[0].1, ["role_assigned", "phase", "lobby_update"]);
        assert_eq!(grouped[1].0, addr(2));
        assert_eq!(grouped[1].1, ["role_assigned", "phase"]);
    }

    /// 組的順序＝首次出現順序（決定誰先被 spawn，行為可預期）
    #[test]
    fn keeps_first_appearance_order_between_recipients() {
        let grouped = group_by_addr(out(&[(3, "a"), (1, "b"), (3, "c"), (2, "d")]));
        let addrs: Vec<SocketAddr> = grouped.iter().map(|(a, _)| *a).collect();
        assert_eq!(addrs, [addr(3), addr(1), addr(2)]);
    }

    #[test]
    fn empty_outbox_groups_to_nothing() {
        assert!(group_by_addr(vec![]).is_empty());
    }
}
