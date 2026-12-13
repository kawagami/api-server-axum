use crate::{
    errors::{unprocessable, AppError},
    repositories::app_settings as repo,
    state::AppState,
    state::Settings,
    structs::{
        app_settings::{AppSetting, SettingView},
        features::Feature,
    },
};
use serde_json::Value;
use sqlx::{Pool, Postgres};
use std::collections::BTreeMap;

/// 設定值在 API 上的型別（`GET /settings/public` 與 `GET/PATCH /admin/settings` 共用）。
///
/// `app_settings` 的 value 欄是 text，那是**儲存層**的限制，不該滲進 API 契約：
/// 整包回 `{key: string}` 的話 `theme_rotation` / `home_features` / `enabled_features` 會是
/// 「JSON 字串包在 JSON 裡」，每個消費端各自 parse、寫入前各自 stringify。出站前轉成該有的型別，
/// 入站時由 `storage_value` 轉回字串再走同一套 `validate`。
#[derive(Clone, Copy)]
enum SettingKind {
    /// 原樣輸出字串
    Text,
    /// `"true"` / `"false"` → JSON bool
    Bool,
    /// 整數字串 → JSON number
    Int,
    /// JSON 字面值 → 解析後的物件/陣列；**parse 失敗保留原字串**
    /// （`enabled_features` 的合法值 `all` 就不是 JSON，靠這條走 Text 路徑）
    Json,
}

/// 不是純字串的 key 與其型別 —— 新增布林／數字／JSON 類設定時在此加一行，沒列的一律 `Text`
const TYPED_KEYS: &[(&str, SettingKind)] = &[
    ("theme_rotation", SettingKind::Json),
    ("home_features", SettingKind::Json),
    ("enabled_features", SettingKind::Json),
    ("image_client_compress", SettingKind::Bool),
    ("image_client_quality", SettingKind::Int),
    ("image_client_max_edge", SettingKind::Int),
    ("image_webp_quality", SettingKind::Int),
    ("torrent_max_active", SettingKind::Int),
    ("torrent_retention_days", SettingKind::Int),
    ("torrent_max_total_size_gb", SettingKind::Int),
    ("torrent_link_ttl_minutes", SettingKind::Int),
    ("torrent_metadata_timeout_seconds", SettingKind::Int),
];

fn kind_of(key: &str) -> SettingKind {
    TYPED_KEYS
        .iter()
        .find(|(k, _)| *k == key)
        .map_or(SettingKind::Text, |(_, kind)| *kind)
}

/// 可由無認證端點讀取的設定白名單 — 新增公開設定時在此加一行（型別看 `TYPED_KEYS`）
const PUBLIC_KEYS: &[&str] = &[
    "site_theme",
    "default_color_mode",
    "theme_rotation",
    "home_features",
    "enabled_features",
    // 前端上傳前壓縮參數（image_webp_quality 只後端讀，不公開）
    "image_client_compress",
    "image_client_quality",
    "image_client_max_edge",
];

/// 平台保留設定 — 只有 platform:read 能在 GET /admin/settings 看到、platform:update 能改。
/// 商家 instance 的管理員拿 setting:read/update 管日常設定，碰不到這些 key。
/// `new_user_default_roles` 決定「新建管理員預設掛哪些角色」，那是平台層的權限決策，
/// 不該只要 setting:update 就能改（否則等於另開一條指派角色的門）。
const RESERVED_KEYS: &[&str] = &[
    "enabled_features",
    "webauthn_rp_id",
    "webauthn_rp_origin",
    "new_user_default_roles",
];

pub fn is_reserved(key: &str) -> bool {
    RESERVED_KEYS.contains(&key)
}

/// 只寫不讀的設定：GET /admin/settings 會把 value 遮掉，PATCH 仍可寫入。
///
/// smtp_password 是 Gmail App Password。不遮的話任何持 setting:read 的人都拿得到明文，
/// 而 instance-per-merchant 正是要讓商家管理員拿 setting:* 管日常設定。
const SECRET_KEYS: &[&str] = &["smtp_password"];

pub fn is_secret(key: &str) -> bool {
    SECRET_KEYS.contains(&key)
}

/// 遮蔽後的顯示值。用固定字串而非空字串，前端才分得出「有設定但不給看」與「沒設定」。
const SECRET_MASK: &str = "********";

/// 全部主題清單 — 與前端 libs/site-theme.ts 的 SITE_THEMES 一致
const SITE_THEMES: &[&str] = &[
    "forest", "ocean", "sky", "sunset", "sakura", "grape", "mono",
];

/// theme_rotation 驗證：JSON 物件，key 剛好 "0".."6"，value 為 SITE_THEMES 之一（拒 auto）
fn validate_theme_rotation(value: &str) -> Result<(), AppError> {
    let map: std::collections::HashMap<String, String> = serde_json::from_str(value)
        .map_err(|_| unprocessable("theme_rotation 必須是合法 JSON 物件"))?;

    let expected: std::collections::HashSet<&str> =
        ["0", "1", "2", "3", "4", "5", "6"].into_iter().collect();
    let got: std::collections::HashSet<&str> = map.keys().map(String::as_str).collect();
    if got != expected {
        return Err(unprocessable(
            "theme_rotation 的 key 必須剛好為 \"0\"–\"6\"",
        ));
    }

    for v in map.values() {
        if !SITE_THEMES.contains(&v.as_str()) {
            return Err(unprocessable(format!(
                "theme_rotation 主題只接受 {}",
                SITE_THEMES.join(" / ")
            )));
        }
    }
    Ok(())
}

/// home_features 驗證：JSON 字串陣列、不重複。只驗形狀不驗 key 名 ——
/// 功能清單由前端 registry（libs/home-features.ts）定義，未知 key 前端會忽略，
/// 新增卡片只需改前端、後端不用同步。
fn validate_home_features(value: &str) -> Result<(), AppError> {
    let items: Vec<String> = serde_json::from_str(value)
        .map_err(|_| unprocessable("home_features 必須是 JSON 字串陣列"))?;

    if items.len() > 50 {
        return Err(unprocessable("home_features 最多 50 項"));
    }
    let mut seen = std::collections::HashSet::new();
    for item in &items {
        if item.is_empty() || item.len() > 64 {
            return Err(unprocessable("home_features 項目須為 1–64 字元的字串"));
        }
        if !seen.insert(item.as_str()) {
            return Err(unprocessable(format!("home_features 有重複項目 {item}")));
        }
    }
    Ok(())
}

/// enabled_features 驗證：`all`，或全部是合法 feature key 的不重複 JSON 字串陣列。
/// 與 home_features 相反這裡驗 key 名 —— feature key 權威在後端 Feature enum，
/// 未知 key = 打錯字或前後端不同步，直接擋下。
fn validate_enabled_features(value: &str) -> Result<(), AppError> {
    if value == "all" {
        return Ok(());
    }
    let items: Vec<String> = serde_json::from_str(value)
        .map_err(|_| unprocessable("enabled_features 必須是 \"all\" 或 JSON 字串陣列"))?;

    let mut seen = std::collections::HashSet::new();
    for item in &items {
        let Some(feature) = Feature::from_key(item) else {
            let allowed: Vec<&str> = Feature::ALL.iter().map(|f| f.as_str()).collect();
            return Err(unprocessable(format!(
                "enabled_features 有未知功能 {item}，只接受 {}",
                allowed.join(" / ")
            )));
        };
        if !seen.insert(feature) {
            return Err(unprocessable(format!("enabled_features 有重複項目 {item}")));
        }
    }
    // 依賴規則：portfolio 的市價/股名靠 stocks 的排程 job 餵資料
    if seen.contains(&Feature::Portfolio) && !seen.contains(&Feature::Stocks) {
        return Err(unprocessable(
            "enabled_features 啟用 portfolio 時必須同時啟用 stocks",
        ));
    }
    Ok(())
}

/// 這兩支只驗**單值形狀**；兩 key 的配對規則在 `validate_webauthn_pair`。
/// 拆開是因為逐 key PATCH 的中間狀態必然違反配對，整組換網域會死鎖 ——
/// 解法是批次端點 `PATCH /admin/settings` 一次寫兩個 key，配對就驗最終狀態。
fn validate_webauthn_rp_id(value: &str) -> Result<(), AppError> {
    if value.is_empty() || value.contains('/') || value.contains(':') || value.contains(' ') {
        return Err(unprocessable(
            "webauthn_rp_id 必須是裸網域（如 kawa.homes，不含 scheme / port / 路徑）",
        ));
    }
    Ok(())
}

fn validate_webauthn_rp_origin(value: &str) -> Result<(), AppError> {
    let ok = webauthn_rs::prelude::Url::parse(value)
        .map(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some())
        .unwrap_or(false);
    if !ok {
        return Err(unprocessable(
            "webauthn_rp_origin 必須是合法 http(s) URL（如 https://kawa.homes）",
        ));
    }
    Ok(())
}

/// 設定值驗證 — key 不在表內就不驗證
/// 整數且落在 [min, max]（含）內，否則 422。
fn validate_int_range(key: &str, value: &str, min: u32, max: u32) -> Result<(), AppError> {
    match value.parse::<u32>() {
        Ok(n) if n >= min && n <= max => Ok(()),
        _ => Err(unprocessable(format!("{key} 必須是 {min}–{max} 的整數"))),
    }
}

/// cors_allowed_origins 驗證：逗號分隔，每項必須是 `http(s)://host[:port]`。
///
/// 為什麼一定要擋 `*`：`routes.rs` 啟動時把這個值餵給 tower-http 的
/// `AllowOrigin::list`，而那個建構子**遇到 `*` 會 panic**
/// （tower-http 0.7 的 cors/allow_origin.rs）。CORS 只在啟動時讀，所以改成 `*`
/// 當下不會報錯，但**下一次部署或重啟就會 panic**，配上 compose 的
/// `restart: unless-stopped` 變成無限重啟迴圈，只能直接改 DB 才救得回來。
///
/// 順便擋掉靜默失敗：別用 `filter_map(parse::<HeaderValue>)`，那會把打錯的項目
/// 無聲丟掉，最壞變成空清單（所有跨源被拒）而沒有任何告警。
fn validate_cors_allowed_origins(value: &str) -> Result<(), AppError> {
    let items: Vec<&str> = value
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if items.is_empty() {
        return Err(unprocessable("cors_allowed_origins 不可為空"));
    }
    for item in items {
        if item.contains('*') {
            return Err(unprocessable(
                "cors_allowed_origins 不接受 *（會讓後端啟動時 panic）；請逐一列出來源",
            ));
        }
        let rest = item
            .strip_prefix("https://")
            .or_else(|| item.strip_prefix("http://"))
            .ok_or_else(|| {
                unprocessable(format!(
                    "cors_allowed_origins 的 {item} 必須以 http:// 或 https:// 開頭"
                ))
            })?;
        // origin 只有 scheme://host[:port]，不含路徑／query／fragment
        if rest.is_empty() || rest.contains('/') || rest.contains('?') || rest.contains('#') {
            return Err(unprocessable(format!(
                "cors_allowed_origins 的 {item} 必須是 scheme://host[:port]，不含路徑"
            )));
        }
        // HeaderValue 是最終消費者，先在這裡確認轉得過去
        if item.parse::<axum::http::HeaderValue>().is_err() {
            return Err(unprocessable(format!(
                "cors_allowed_origins 的 {item} 含非法字元"
            )));
        }
    }
    Ok(())
}

fn validate(key: &str, value: &str) -> Result<(), AppError> {
    if key == "theme_rotation" {
        return validate_theme_rotation(value);
    }
    if key == "image_webp_quality" || key == "image_client_quality" {
        return validate_int_range(key, value, 1, 100);
    }
    if key == "image_client_max_edge" {
        // 上限對齊 libwebp 單邊上限 16383
        return validate_int_range(key, value, 64, 16383);
    }
    if key == "image_client_compress" {
        return match value {
            "true" | "false" => Ok(()),
            _ => Err(unprocessable(format!("{key} 只接受 true / false"))),
        };
    }
    if key == "home_features" {
        return validate_home_features(value);
    }
    if key == "enabled_features" {
        return validate_enabled_features(value);
    }
    if key == "webauthn_rp_id" {
        return validate_webauthn_rp_id(value);
    }
    if key == "webauthn_rp_origin" {
        return validate_webauthn_rp_origin(value);
    }
    if key == "cors_allowed_origins" {
        return validate_cors_allowed_origins(value);
    }
    if key == "log_db_level" {
        // 大小寫不敏感（logs 表存的是 tracing 的 "WARN" 這種大寫形），但存進去的值
        // 照原樣 —— set_db_level 自己會 uppercase
        let ok = crate::logging::DB_LEVEL_VALUES
            .iter()
            .any(|v| v.eq_ignore_ascii_case(value));
        return if ok {
            Ok(())
        } else {
            Err(unprocessable(format!(
                "log_db_level 只接受 {}（DEBUG 不開放：會把每個 4xx 寫進 logs 表，請改用 RUST_LOG 看 stdout）",
                crate::logging::DB_LEVEL_VALUES.join(" / ")
            )))
        };
    }

    let allowed: Vec<&str> = match key {
        // site_theme = 7 套主題 ＋ auto（auto = 走每日輪播）
        "site_theme" => SITE_THEMES
            .iter()
            .copied()
            .chain(std::iter::once("auto"))
            .collect(),
        "default_color_mode" => vec!["light", "dark", "system"],
        _ => return Ok(()),
    };
    if allowed.contains(&value) {
        Ok(())
    } else {
        Err(unprocessable(format!(
            "{} 只接受 {}",
            key,
            allowed.join(" / ")
        )))
    }
}

/// 跨欄位不變式：rp_id 必須是 rp_origin hostname 本身或其上層網域，
/// 否則 WebAuthn ceremony 一律失敗（等於全站 passkey 登入壞掉）。
///
/// 必須在後端擋（只靠前端表單的話直接打 API 就能存進互斥的一組值）。檢查的是寫入後的
/// 最終狀態，換新網域要用 `PATCH /admin/settings` 批次一次寫兩個 key，否則會死鎖。
///
/// 任一邊為空 = 尚未設定完成（全新安裝），此時不檢查配對，讓管理員能逐一填入。
fn validate_webauthn_pair(rp_id: &str, rp_origin: &str) -> Result<(), AppError> {
    if rp_id.is_empty() || rp_origin.is_empty() {
        return Ok(());
    }
    let host = webauthn_rs::prelude::Url::parse(rp_origin)
        .ok()
        .and_then(|u| u.host_str().map(String::from));
    let Some(host) = host else {
        // 形狀本身的錯誤由 validate_webauthn_rp_origin 負責報，這裡不重複
        return Ok(());
    };
    if host == rp_id || host.ends_with(&format!(".{rp_id}")) {
        return Ok(());
    }
    Err(unprocessable(format!(
        "webauthn_rp_id（{rp_id}）必須是 webauthn_rp_origin 網域（{host}）本身或其上層網域"
    )))
}

/// 套用這批更新後的最終狀態是否自洽。目前只有 webauthn 這一組跨欄位規則。
fn validate_cross(settings: &Settings, updates: &BTreeMap<String, String>) -> Result<(), AppError> {
    let effective = |key: &str| -> String {
        updates
            .get(key)
            .cloned()
            .or_else(|| settings.get(key))
            .unwrap_or_default()
    };
    if updates.contains_key("webauthn_rp_id") || updates.contains_key("webauthn_rp_origin") {
        validate_webauthn_pair(
            &effective("webauthn_rp_id"),
            &effective("webauthn_rp_origin"),
        )?;
    }
    Ok(())
}

/// 把 DB 存的字串轉成出站型別；轉不動一律退回字串（壞值不該讓整個端點壞掉，
/// 前端各 resolver 本來就有 fallback）
fn typed_value(kind: SettingKind, raw: String) -> Value {
    match kind {
        SettingKind::Text => Value::String(raw),
        SettingKind::Bool => match raw.as_str() {
            "true" => Value::Bool(true),
            "false" => Value::Bool(false),
            _ => Value::String(raw),
        },
        SettingKind::Int => match raw.parse::<i64>() {
            Ok(n) => Value::Number(n.into()),
            Err(_) => Value::String(raw),
        },
        SettingKind::Json => serde_json::from_str(&raw).unwrap_or(Value::String(raw)),
    }
}

/// API 收到的值轉回儲存用的字串，之後一律走 `validate`（型別對不對由它把關：
/// 例如整數 key 收到 `true` 會變成 `"true"`，在範圍檢查被擋下）。
/// 字串原樣收：`enabled_features` 的合法值 `"all"` 本來就是字串。
fn storage_value(key: &str, value: Value) -> Result<String, AppError> {
    match value {
        Value::String(s) => Ok(s),
        Value::Bool(b) => Ok(b.to_string()),
        Value::Number(n) => Ok(n.to_string()),
        Value::Array(_) | Value::Object(_) => Ok(value.to_string()),
        Value::Null => Err(unprocessable(format!("{key} 不能是 null"))),
    }
}

fn view(setting: AppSetting) -> SettingView {
    SettingView {
        value: typed_value(kind_of(&setting.key), setting.value),
        key: setting.key,
        description: setting.description,
        category: setting.category,
    }
}

/// 公開設定 — 直接讀記憶體中的 settings map（PATCH 時已自動 reload），不打 DB
pub fn get_public(settings: &Settings) -> BTreeMap<String, Value> {
    PUBLIC_KEYS
        .iter()
        .filter_map(|key| {
            settings
                .get(key)
                .map(|raw| (key.to_string(), typed_value(kind_of(key), raw)))
        })
        .collect()
}

/// include_reserved = caller 是否有 platform:read；無則濾掉平台保留 key
pub async fn get_all(
    pool: &Pool<Postgres>,
    include_reserved: bool,
) -> Result<BTreeMap<String, Vec<SettingView>>, AppError> {
    let rows = repo::get_all(pool).await?;
    let mut grouped: BTreeMap<String, Vec<SettingView>> = BTreeMap::new();
    for mut setting in rows {
        if !include_reserved && is_reserved(&setting.key) {
            continue;
        }
        // 秘密值一律不出站；有值才遮，沒值就讓它保持空字串（秘密 key 都是 Text，遮罩照字串出去）
        if is_secret(&setting.key) && !setting.value.is_empty() {
            setting.value = SECRET_MASK.to_string();
        }
        grouped
            .entry(setting.category.clone())
            .or_default()
            .push(view(setting));
    }
    Ok(grouped)
}

pub async fn update(state: &AppState, key: &str, value: Value) -> Result<SettingView, AppError> {
    let pool = state.get_pool();
    let store = state.settings_store();
    let value = storage_value(key, value)?;
    validate(key, &value)?;
    let mut one = BTreeMap::new();
    one.insert(key.to_string(), value.clone());
    validate_cross(&store.current(), &one)?;
    let setting = repo::update(pool, key, &value).await?;
    store.reload(pool).await;
    Ok(view(setting))
}

/// 批次更新：全部驗證通過（含跨欄位）才在同一 transaction 寫入，最後 reload 一次。
///
/// 存在的理由是「互相約束的設定組」—— 逐 key PATCH 時，中間狀態必然違反不變式，
/// 沒有這支就只能把檢查搬到前端（那等於沒有檢查）。
pub async fn update_many(
    state: &AppState,
    updates: BTreeMap<String, Value>,
) -> Result<Vec<SettingView>, AppError> {
    let pool = state.get_pool();
    let store = state.settings_store();
    if updates.is_empty() {
        return Err(unprocessable("沒有要更新的設定"));
    }
    let updates = updates
        .into_iter()
        .map(|(key, value)| storage_value(&key, value).map(|v| (key, v)))
        .collect::<Result<BTreeMap<_, _>, _>>()?;
    for (key, value) in &updates {
        validate(key, value)?;
    }
    validate_cross(&store.current(), &updates)?;

    let pairs: Vec<(String, String)> = updates
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    let written = repo::update_many(pool, &pairs).await?;
    store.reload(pool).await;
    Ok(written.into_iter().map(view).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_features_accepts_string_array() {
        assert!(validate("home_features", r#"["blog","vocab","about"]"#).is_ok());
        assert!(validate("home_features", "[]").is_ok());
        // 未知 key 名不驗（由前端 registry 過濾）
        assert!(validate("home_features", r#"["not_a_feature"]"#).is_ok());
    }

    #[test]
    fn enabled_features_accepts_all_or_valid_keys() {
        assert!(validate("enabled_features", "all").is_ok());
        assert!(validate("enabled_features", "[]").is_ok());
        assert!(validate("enabled_features", r#"["blog","tools","games"]"#).is_ok());
        assert!(validate("enabled_features", r#"["portfolio","stocks"]"#).is_ok());
    }

    #[test]
    fn enabled_features_rejects_bad_values() {
        assert!(validate("enabled_features", "not json").is_err());
        assert!(validate("enabled_features", r#"{"blog":true}"#).is_err());
        // 未知 key（權威在後端 enum）
        assert!(validate("enabled_features", r#"["not_a_feature"]"#).is_err());
        // 重複
        assert!(validate("enabled_features", r#"["blog","blog"]"#).is_err());
        // portfolio 依賴 stocks
        assert!(validate("enabled_features", r#"["portfolio"]"#).is_err());
    }

    #[test]
    fn webauthn_settings_validate_shape_only() {
        // rp_id：裸網域
        assert!(validate("webauthn_rp_id", "kawa.homes").is_ok());
        assert!(validate("webauthn_rp_id", "localhost").is_ok());
        assert!(validate("webauthn_rp_id", "").is_err());
        assert!(validate("webauthn_rp_id", "https://kawa.homes").is_err());
        assert!(validate("webauthn_rp_id", "kawa.homes/admin").is_err());

        // origin：合法 http(s) URL
        assert!(validate("webauthn_rp_origin", "https://kawa.homes").is_ok());
        assert!(validate("webauthn_rp_origin", "http://localhost:3000").is_ok());
        assert!(validate("webauthn_rp_origin", "not-a-url").is_err());
        assert!(validate("webauthn_rp_origin", "ftp://kawa.homes").is_err());
        assert!(validate("webauthn_rp_origin", "").is_err());

        // 單值 validate 只看形狀，配對交給 validate_webauthn_pair（見下）
        assert!(validate("webauthn_rp_id", "totally-unrelated.example").is_ok());
    }

    /// `GET /settings/public` 的出站型別：DB 存字串，但契約上該是布林/數字/物件。
    /// 壞值一律退回字串 —— 前端 resolver 本來就有 fallback，不該讓整個端點噴掉
    #[test]
    fn public_values_are_typed_not_stringly() {
        use serde_json::json;

        assert_eq!(
            typed_value(SettingKind::Text, "forest".into()),
            json!("forest")
        );
        assert_eq!(typed_value(SettingKind::Bool, "true".into()), json!(true));
        assert_eq!(typed_value(SettingKind::Bool, "false".into()), json!(false));
        assert_eq!(typed_value(SettingKind::Int, "80".into()), json!(80));
        assert_eq!(
            typed_value(SettingKind::Json, r#"["blog","vocab"]"#.into()),
            json!(["blog", "vocab"])
        );
        assert_eq!(
            typed_value(SettingKind::Json, r#"{"0":"forest"}"#.into()),
            json!({"0": "forest"})
        );
    }

    #[test]
    fn unparseable_public_values_fall_back_to_the_raw_string() {
        use serde_json::json;

        // enabled_features 的合法值 "all" 不是 JSON —— 必須原樣傳出去
        assert_eq!(typed_value(SettingKind::Json, "all".into()), json!("all"));
        assert_eq!(
            typed_value(SettingKind::Json, "壞掉的值".into()),
            json!("壞掉的值")
        );
        assert_eq!(typed_value(SettingKind::Bool, "yes".into()), json!("yes"));
        assert_eq!(typed_value(SettingKind::Int, "abc".into()), json!("abc"));
    }

    /// 後台讀到的型別值原樣送回 PATCH，存進去的字串要跟原本一模一樣 ——
    /// 否則「打開設定頁什麼都沒改就按儲存」也會改到 DB
    #[test]
    fn typed_values_round_trip_to_storage() {
        for (key, raw) in [
            (
                "theme_rotation",
                r#"{"0":"forest","1":"ocean","2":"sky","3":"sunset","4":"sakura","5":"grape","6":"mono"}"#,
            ),
            ("home_features", r#"["vocab","blog","about"]"#),
            ("enabled_features", r#"["blog","tools"]"#),
            ("enabled_features", "all"),
            ("image_client_compress", "false"),
            ("torrent_max_active", "2"),
            ("site_theme", "forest"),
        ] {
            let typed = typed_value(kind_of(key), raw.to_string());
            assert_eq!(storage_value(key, typed).unwrap(), raw, "{key}");
        }
    }

    #[test]
    fn storage_value_rejects_null_and_leaves_type_checks_to_validate() {
        use serde_json::json;

        assert!(storage_value("site_theme", json!(null)).is_err());
        // 整數 key 收到布林：轉得過去，但 validate 會擋
        let v = storage_value("image_client_quality", json!(true)).unwrap();
        assert!(validate("image_client_quality", &v).is_err());
        // 舊客戶端送 JSON 字串也收（存進去的內容一樣）
        assert_eq!(
            storage_value("home_features", json!(r#"["blog"]"#)).unwrap(),
            r#"["blog"]"#
        );
    }

    /// 配對規則：rp_id 必須是 origin hostname 本身或其上層網域。
    /// 存進互斥的一組值 → passkey 全站失效
    #[test]
    fn webauthn_pair_must_be_consistent() {
        assert!(validate_webauthn_pair("kawa.homes", "https://kawa.homes").is_ok());
        // origin 是子網域、rp_id 是上層 → 合法
        assert!(validate_webauthn_pair("kawa.homes", "https://www.kawa.homes").is_ok());
        assert!(validate_webauthn_pair("localhost", "http://localhost:3000").is_ok());

        // 完全不相干
        assert!(validate_webauthn_pair("kawa.homes", "https://evil.example").is_err());
        // 方向相反：rp_id 比 origin 更深一層
        assert!(validate_webauthn_pair("www.kawa.homes", "https://kawa.homes").is_err());
        // 後綴字串相同但不是網域邊界（kawa.homes vs notkawa.homes）
        assert!(validate_webauthn_pair("kawa.homes", "https://notkawa.homes").is_err());

        // 任一邊尚未設定 → 不檢查，讓全新安裝能逐一填入
        assert!(validate_webauthn_pair("", "https://kawa.homes").is_ok());
        assert!(validate_webauthn_pair("kawa.homes", "").is_ok());
    }

    #[test]
    fn image_compression_settings_validate() {
        // 品質：1–100 整數
        for key in ["image_webp_quality", "image_client_quality"] {
            assert!(validate(key, "80").is_ok());
            assert!(validate(key, "1").is_ok());
            assert!(validate(key, "100").is_ok());
            assert!(validate(key, "0").is_err());
            assert!(validate(key, "101").is_err());
            assert!(validate(key, "80.5").is_err());
            assert!(validate(key, "high").is_err());
        }
        // 長邊：64–16383 整數
        assert!(validate("image_client_max_edge", "2560").is_ok());
        assert!(validate("image_client_max_edge", "64").is_ok());
        assert!(validate("image_client_max_edge", "16383").is_ok());
        assert!(validate("image_client_max_edge", "63").is_err());
        assert!(validate("image_client_max_edge", "16384").is_err());
        // 開關：true / false
        assert!(validate("image_client_compress", "true").is_ok());
        assert!(validate("image_client_compress", "false").is_ok());
        assert!(validate("image_client_compress", "1").is_err());
        assert!(validate("image_client_compress", "yes").is_err());
    }

    #[test]
    fn home_features_rejects_bad_shape() {
        assert!(validate("home_features", "not json").is_err());
        assert!(validate("home_features", r#"{"blog":true}"#).is_err());
        assert!(validate("home_features", r#"[1,2]"#).is_err());
        assert!(validate("home_features", r#"[""]"#).is_err());
        assert!(validate("home_features", r#"["blog","blog"]"#).is_err());
    }

    /// smtp_password 是 Gmail App Password，不可經 GET /admin/settings 出站
    #[test]
    fn secret_keys_are_masked() {
        assert!(is_secret("smtp_password"));
        assert!(!is_secret("smtp_username"));
        assert!(!is_secret("site_theme"));
    }

    /// new_user_default_roles 決定新管理員的預設角色，屬平台層設定
    #[test]
    fn reserved_keys_cover_role_defaults() {
        assert!(is_reserved("new_user_default_roles"));
        assert!(is_reserved("enabled_features"));
        assert!(!is_reserved("site_theme"));
    }

    /// DEBUG 被擋下是這條驗證的重點：開下去每個 4xx（含 bot 掃的 404）都會寫進 logs 表
    #[test]
    fn log_db_level_accepts_only_error_warn_info() {
        assert!(validate("log_db_level", "WARN").is_ok());
        assert!(validate("log_db_level", "ERROR").is_ok());
        assert!(validate("log_db_level", "INFO").is_ok());
        assert!(validate("log_db_level", "info").is_ok()); // 大小寫不敏感

        assert!(validate("log_db_level", "DEBUG").is_err());
        assert!(validate("log_db_level", "TRACE").is_err());
        assert!(validate("log_db_level", "").is_err());
        assert!(validate("log_db_level", "WARN,ERROR").is_err());
    }

    #[test]
    fn cors_accepts_valid_origin_lists() {
        assert!(validate("cors_allowed_origins", "https://kawa.homes").is_ok());
        assert!(validate(
            "cors_allowed_origins",
            "https://kawa.homes,http://localhost:3000"
        )
        .is_ok());
        assert!(validate(
            "cors_allowed_origins",
            " https://a.example , https://b.example "
        )
        .is_ok());
    }

    /// 這條是重點：`*` 會讓 AllowOrigin::list 在下次啟動時 panic → 無限重啟迴圈
    #[test]
    fn cors_rejects_wildcard() {
        assert!(validate("cors_allowed_origins", "*").is_err());
        assert!(validate("cors_allowed_origins", "https://kawa.homes,*").is_err());
        assert!(validate("cors_allowed_origins", "https://*.kawa.homes").is_err());
    }

    #[test]
    fn cors_rejects_malformed_entries() {
        assert!(validate("cors_allowed_origins", "").is_err());
        assert!(validate("cors_allowed_origins", "kawa.homes").is_err()); // 缺 scheme
        assert!(validate("cors_allowed_origins", "https://kawa.homes/path").is_err()); // 含路徑
        assert!(validate("cors_allowed_origins", "https://").is_err());
    }
}
