use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;

/// DB 的一列：`value` 欄是 text（儲存層的限制），不直接出站
#[derive(FromRow)]
pub struct AppSetting {
    pub key: String,
    pub value: String,
    pub description: String,
    pub category: String,
}

/// `GET/PATCH /admin/settings` 回應的一筆：`value` 已轉成該 key 的型別
/// （布林、整數、物件／陣列、字串，見 `services::app_settings::SettingKind`）
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct SettingView {
    pub key: String,
    #[cfg_attr(
        test,
        ts(type = "string | number | boolean | string[] | Record<string, string>")
    )]
    pub value: Value,
    pub description: String,
    pub category: String,
}

/// `PATCH /admin/settings/{key}` 的 body：`value` 照該 key 的型別送
#[derive(Deserialize)]
pub struct UpdateSetting {
    pub value: Value,
}

/// 批次更新 body：`{ "values": { key: value, … } }`
#[derive(Deserialize)]
pub struct UpdateSettings {
    pub values: std::collections::BTreeMap<String, Value>,
}
