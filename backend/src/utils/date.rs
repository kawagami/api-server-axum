use chrono::{DateTime, FixedOffset, NaiveDate, Utc};

/// 台北時區偏移（UTC+8，無 DST）。
///
/// 「今天」在這個專案裡一律以台北日為準：資料來源（政府採購網）照台北營業日
/// 發佈，統計的日界也是台北 00:00。
///
/// **為什麼不用 `chrono::Local`**：它的結果取決於行程的 `TZ` 環境變數。生產 image 目前
/// 有設（`Dockerfile` 的 `ENV TZ=Asia/Taipei`），但那條規則發生在部署層、不在版控的
/// Rust 程式碼裡 —— 拿掉或換基底 image 少了 tzdata，`Local` 就悄悄退回 UTC，
/// 台北 00:00–08:00 那八小時的「今天」全部算成昨天，而且沒有任何編譯期或啟動期徵兆。
/// 明寫偏移量不依賴環境。
///
/// **偏移量只在這裡出現一次**：不要再寫第二個 `FixedOffset::east_opt(8 * 3600)`，也不要在
/// 任何地方用 `Local::now()` 當「今天」。
pub fn taipei_offset() -> FixedOffset {
    FixedOffset::east_opt(8 * 3600).expect("UTC+8 是合法偏移")
}

/// 台北時間的「現在」
pub fn taipei_now() -> DateTime<FixedOffset> {
    Utc::now().with_timezone(&taipei_offset())
}

/// 台北時間的「今天」
pub fn taipei_today() -> NaiveDate {
    taipei_now().date_naive()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 守住「台北 = UTC+8」這件事本身：偏移寫錯會讓所有日界（訪客統計、排行榜週界）
    /// 整批偏移，而那種錯不會有任何編譯或執行期徵兆。
    #[test]
    fn taipei_is_utc_plus_eight() {
        assert_eq!(taipei_offset().local_minus_utc(), 8 * 3600);
    }

    /// 台北日必為 UTC 日或其後一日 —— 不可能落在 UTC 日之前。
    #[test]
    fn taipei_today_is_never_behind_utc() {
        let utc_today = Utc::now().date_naive();
        let diff = (taipei_today() - utc_today).num_days();
        assert!((0..=1).contains(&diff), "台北日與 UTC 日相差 {diff} 天");
    }
}
