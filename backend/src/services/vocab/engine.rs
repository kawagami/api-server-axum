use crate::structs::vocab::{LeaderboardPeriod, QuestionKind};
use chrono::{DateTime, Datelike, Duration, NaiveDate, TimeZone, Utc};
use rand::Rng;

// ---------- 等級曲線 / 經驗值公式(純函式) ----------

/// 升到 level n 所需的累積 exp:100 × (n-1)^1.5,level 1 = 0
pub fn exp_for_level(level: i32) -> i64 {
    if level <= 1 {
        return 0;
    }
    (100.0 * f64::from(level - 1).powf(1.5)).round() as i64
}

pub fn level_for_exp(exp: i64) -> i32 {
    let mut level = 1;
    while exp_for_level(level + 1) <= exp {
        level += 1;
    }
    level
}

/// 單題得分:基礎依難度、combo 連對加成(封頂)、拼字題 ×1.5、讀音題 / 反向選擇題 ×1.25
/// combo 傳入「本題答對後」的連對數
pub fn answer_exp(difficulty: i16, combo: i32, kind: QuestionKind) -> i64 {
    let base = 10 + i64::from(difficulty - 1) * 5;
    let combo_bonus = i64::from(combo.min(10)) * 2;
    let raw = base + combo_bonus;
    match kind {
        QuestionKind::Choice => raw,
        QuestionKind::Spelling => raw * 3 / 2,
        QuestionKind::Reading | QuestionKind::Reverse => raw * 5 / 4,
    }
}

/// 有命模式的命數上限(開局也是這個數)
pub const MAX_LIVES: i32 = 3;
/// 每連對幾題回一條命
const LIFE_REGEN_COMBO: i32 = 10;
/// 每局最多回幾次命。不設上限的話,準確率 95% 的玩家生存局平均從 60 題拉長到 160+ 題、
/// 97% 更到 500+ 題(蒙地卡羅模擬),等於打不完;上限 2 次約 90 / 160 題
const MAX_LIFE_REGAINS: i32 = 2;

/// 答對後是否回一條命:連對每滿 10 題、命沒滿、本局回命次數未達上限。
/// 讓「掉過命」的局有追回來的目標,連對不只是經驗加成。
pub fn regains_life(combo: i32, lives: i32, regained: i32) -> bool {
    combo > 0 && combo % LIFE_REGEN_COMBO == 0 && lives < MAX_LIVES && regained < MAX_LIFE_REGAINS
}

/// 生存模式難度曲線:依已答題數決定出題難度區間
fn difficulty_window(answered: i32) -> (i16, i16) {
    match answered {
        0..=9 => (1, 2),
        10..=19 => (1, 3),
        20..=29 => (2, 4),
        _ => (2, 5),
    }
}

/// 難度窗口 clamp 到該語言題庫的實際上下界。
/// 曲線是照英文難度 1–5 全分布調的;日文題庫可能只有 N5+N4(難度 1–2),
/// 不 clamp 的話中後段窗口會整個落在題庫外抽不到字。
pub(super) fn clamped_window(answered: i32, diff_min: i16, diff_max: i16) -> (i16, i16) {
    let (lo, hi) = difficulty_window(answered);
    (lo.clamp(diff_min, diff_max), hi.clamp(diff_min, diff_max))
}

/// 出題題型。`alt` = 這個字可出的語言專屬點選題:日文含漢字 → `Reading`、英文 → `Reverse`、
/// 其他(日文純假名詞)→ None。
///
/// - 前 5 題暖身不出拼字(要打字),專屬點選題照出——日文漢字詞的「看字選意思」
///   對中文母語者幾乎送分,英文「看字選意思」只考認不認得,暖身全出它們很無聊
/// - 第 20 題起拼字 / 讀音比例拉高,題庫只有兩個難度的日文也有後段升溫
pub(super) fn pick_kind(answered: i32, alt: Option<QuestionKind>) -> QuestionKind {
    pick_kind_with(rand::rng().random::<f64>(), answered, alt)
}

/// `pick_kind` 的純函式版:roll 為 [0, 1) 的亂數
fn pick_kind_with(roll: f64, answered: i32, alt: Option<QuestionKind>) -> QuestionKind {
    let late = answered >= 20;
    let spelling = match answered {
        0..=4 => 0.0,
        _ if late => 0.4,
        _ => 0.3,
    };
    let alt_p = match (alt, late) {
        (Some(QuestionKind::Reading), false) => 0.4,
        (Some(QuestionKind::Reading), true) => 0.45,
        (Some(QuestionKind::Reverse), _) => 0.3,
        _ => 0.0,
    };
    match alt {
        _ if roll < spelling => QuestionKind::Spelling,
        Some(kind) if roll < spelling + alt_p => kind,
        _ => QuestionKind::Choice,
    }
}

// ---------- 速度加成 ----------

/// 前端答後回饋停留秒數(**與 frontend `vocab/config.ts` 的 FEEDBACK_MS_* 對齊**)。
/// 下一題在伺服器產生時玩家還看不到,`issued_at` 要往後推這段才是「題目出現」的時間
pub const FEEDBACK_SECS_CORRECT: f64 = 1.0;
pub const FEEDBACK_SECS_WRONG: f64 = 2.2;
/// 網路往返寬限(經 Cloudflare 時 RTT 可到 1 秒左右)
const SPEED_GRACE_SECS: f64 = 1.0;

/// 快答窗口(從題目出現起算):點選題 4 秒、拼字題 8 秒。**與前端計時條長度一致**
pub fn speed_window_secs(kind: QuestionKind) -> f64 {
    match kind {
        QuestionKind::Spelling => 8.0,
        _ => 4.0,
    }
}

/// 答對時的速度加成:扣掉寬限後仍在窗口內 → 本題基礎分的一半;否則 0。只加不扣
pub fn speed_bonus(base: i64, kind: QuestionKind, elapsed_secs: f64) -> i64 {
    if elapsed_secs - SPEED_GRACE_SECS <= speed_window_secs(kind) {
        base / 2
    } else {
        0
    }
}

// ---------- 道具 / 錯字回頭 ----------

/// 開局送的道具數(讓玩家一開始就看得到這個機制)
pub const START_ITEMS: i32 = 1;
/// 道具持有上限
pub const MAX_ITEMS: i32 = 3;
/// 每連對幾題換一個道具
const ITEM_COMBO: i32 = 5;

/// 答對後是否得到道具:連對每滿 5 題、且沒滿
pub fn item_earned(combo: i32, items: i32) -> bool {
    combo > 0 && combo % ITEM_COMBO == 0 && items < MAX_ITEMS
}

/// 答錯的字隔幾題回頭再考:4–6 題(r 為任意亂數)
pub fn revenge_delay(r: u32) -> i32 {
    4 + (r % 3) as i32
}

/// 錯字回頭答對的加成:本題基礎分的一半
pub fn revenge_bonus(base: i64) -> i64 {
    base / 2
}

// ---------- 每日挑戰 ----------

/// 每日挑戰一局題數
pub const DAILY_TOTAL: i32 = 20;

/// 每日挑戰的種子:台北日期 + 語言。抽字(SQL md5 排序)與題型都由它決定,全站同題
pub fn daily_seed(date: NaiveDate, language: &str) -> String {
    format!("{date}:{language}")
}

/// 由種子與題號算出 [0, 1) 的固定亂數(FNV-1a)。不用 std 的 hasher:它不保證跨版本穩定
pub fn daily_roll(seed: &str, index: i32) -> f64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in seed.bytes().chain(index.to_le_bytes()) {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    (h >> 11) as f64 / (1u64 << 53) as f64
}

/// 每日挑戰第 index 題(0 起算)的題型:同 pick_kind 的比例,但亂數固定
pub(super) fn daily_kind(seed: &str, index: i32, alt: Option<QuestionKind>) -> QuestionKind {
    pick_kind_with(daily_roll(seed, index), index, alt)
}

/// 台北時間今天 00:00(轉 UTC),每日挑戰榜的起點
pub fn day_start(now: DateTime<Utc>) -> DateTime<Utc> {
    let tz = crate::utils::date::taipei_offset();
    let today = now.with_timezone(&tz).date_naive();
    tz.from_local_datetime(&today.and_hms_opt(0, 0, 0).expect("00:00:00 合法"))
        .single()
        .expect("固定偏移無 DST,本地時間唯一")
        .with_timezone(&Utc)
}

/// 編輯距離(Levenshtein,不分大小寫):反向選擇題挑「拼法相近」的干擾字
pub(super) fn edit_distance(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.to_lowercase().chars().collect();
    let b: Vec<char> = b.to_lowercase().chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut cur = vec![i + 1; b.len() + 1];
        for (j, cb) in b.iter().enumerate() {
            let sub = prev[j] + usize::from(ca != cb);
            cur[j + 1] = sub.min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        prev = cur;
    }
    prev[b.len()]
}

/// 兩個中文釋義是否有重疊的義項(以、；;，,/ 切開比對,或一方整串包含另一方)。
/// 重疊的字不能當干擾項:economic「經濟的」對 economical「經濟的、節約的」會有兩個正解
pub(super) fn meanings_overlap(a: &str, b: &str) -> bool {
    let split = |s: &str| -> Vec<String> {
        s.split(['、', '；', ';', '，', ',', '/'])
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect()
    };
    let (sa, sb) = (split(a), split(b));
    a.contains(b) || b.contains(a) || sa.iter().any(|x| sb.contains(x))
}

/// 把例句中的單字挖空(不分大小寫);找不到就不給例句
pub(super) fn mask_sentence(sentence: &str, word: &str) -> Option<String> {
    let lower_sentence = sentence.to_lowercase();
    let lower_word = word.to_lowercase();
    let pos = lower_sentence.find(&lower_word)?;
    let mut masked = String::with_capacity(sentence.len());
    masked.push_str(&sentence[..pos]);
    masked.push_str(&"_".repeat(word.chars().count()));
    masked.push_str(&sentence[pos + lower_word.len()..]);
    Some(masked)
}

/// 限時時長:只接受 3 / 5 / 10 分,其他一律回退 10
pub(super) fn resolve_duration_minutes(m: Option<i64>) -> i64 {
    match m {
        Some(3) => 3,
        Some(5) => 5,
        _ => 10,
    }
}

/// 週期起點:台北時間(UTC+8)本週一 00:00 / 本月 1 日 00:00,轉回 UTC 給查詢用
pub(super) fn period_start(now: DateTime<Utc>, period: LeaderboardPeriod) -> DateTime<Utc> {
    let tz = crate::utils::date::taipei_offset();
    let today = now.with_timezone(&tz).date_naive();
    let start = match period {
        LeaderboardPeriod::Weekly => {
            today - Duration::days(i64::from(today.weekday().num_days_from_monday()))
        }
        LeaderboardPeriod::Monthly => today.with_day(1).expect("每月必有 1 日"),
        // 總榜:早於任何一局的起點即可(vocab 功能 2026-07 才上線)
        LeaderboardPeriod::All => NaiveDate::from_ymd_opt(1970, 1, 1).expect("1970-01-01 合法"),
    };
    tz.from_local_datetime(&start.and_hms_opt(0, 0, 0).expect("00:00:00 合法"))
        .single()
        .expect("固定偏移無 DST,本地時間唯一")
        .with_timezone(&Utc)
}

/// 從「有玩過的台北日」清單算連續天數(純函式,可測)
///
/// `days` 需為去重且新到舊排序。今天還沒玩但昨天玩了 → 連續紀錄仍算延續
/// (今天內補打即可保住),中間斷一天以上就歸零。
pub fn streak_from_days(days: &[NaiveDate], today: NaiveDate) -> i32 {
    let Some(&latest) = days.first() else {
        return 0;
    };
    // 最後一次遊玩早於昨天 → 連續已斷
    let gap = (today - latest).num_days();
    if gap > 1 {
        return 0;
    }
    let mut streak = 1;
    let mut cursor = latest;
    for &day in &days[1..] {
        if (cursor - day).num_days() == 1 {
            streak += 1;
            cursor = day;
        } else {
            break;
        }
    }
    streak
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn level_curve_is_monotonic() {
        assert_eq!(exp_for_level(1), 0);
        assert_eq!(exp_for_level(2), 100);
        for level in 2..=50 {
            assert!(exp_for_level(level) > exp_for_level(level - 1));
        }
    }

    #[test]
    fn level_for_exp_matches_thresholds() {
        assert_eq!(level_for_exp(0), 1);
        assert_eq!(level_for_exp(99), 1);
        assert_eq!(level_for_exp(100), 2);
        for level in 1..=30 {
            let threshold = exp_for_level(level);
            assert_eq!(level_for_exp(threshold), level);
            if threshold > 0 {
                assert_eq!(level_for_exp(threshold - 1), level - 1);
            }
        }
    }

    #[test]
    fn answer_exp_scales_with_difficulty_combo_and_kind() {
        // 難度 1、首題答對(combo 1):10 + 2
        assert_eq!(answer_exp(1, 1, QuestionKind::Choice), 12);
        // 難度 5:10 + 20 = 30,再加 combo
        assert_eq!(answer_exp(5, 1, QuestionKind::Choice), 32);
        // combo 加成封頂在 10 連對
        assert_eq!(
            answer_exp(1, 10, QuestionKind::Choice),
            answer_exp(1, 99, QuestionKind::Choice)
        );
        // 拼字題 ×1.5、讀音題 ×1.25
        assert_eq!(answer_exp(1, 1, QuestionKind::Spelling), 18);
        assert_eq!(answer_exp(1, 1, QuestionKind::Reading), 15);
        assert_eq!(answer_exp(1, 1, QuestionKind::Reverse), 15);
    }

    #[test]
    fn regains_life_every_ten_combo_when_not_full() {
        assert!(regains_life(10, 2, 0));
        assert!(regains_life(20, 1, 1));
        assert!(!regains_life(10, MAX_LIVES, 0), "命滿不回");
        assert!(!regains_life(9, 1, 0));
        assert!(!regains_life(0, 1, 0));
        assert!(!regains_life(10, 1, MAX_LIFE_REGAINS), "每局回命有上限");
    }

    const READING: Option<QuestionKind> = Some(QuestionKind::Reading);
    const REVERSE: Option<QuestionKind> = Some(QuestionKind::Reverse);

    #[test]
    fn pick_kind_warmup_has_no_spelling() {
        for roll in [0.0, 0.2, 0.5, 0.99] {
            assert!(pick_kind_with(roll, 0, None) == QuestionKind::Choice);
            assert!(pick_kind_with(roll, 4, READING) != QuestionKind::Spelling);
            assert!(pick_kind_with(roll, 4, REVERSE) != QuestionKind::Spelling);
        }
        // 暖身期專屬點選題照出
        assert!(pick_kind_with(0.1, 0, READING) == QuestionKind::Reading);
        assert!(pick_kind_with(0.1, 0, REVERSE) == QuestionKind::Reverse);
    }

    #[test]
    fn pick_kind_only_returns_the_given_alt() {
        for answered in [0, 5, 30] {
            for i in 0..100 {
                let roll = f64::from(i) / 100.0;
                assert!(pick_kind_with(roll, answered, None) != QuestionKind::Reading);
                assert!(pick_kind_with(roll, answered, None) != QuestionKind::Reverse);
                assert!(pick_kind_with(roll, answered, REVERSE) != QuestionKind::Reading);
                assert!(pick_kind_with(roll, answered, READING) != QuestionKind::Reverse);
            }
        }
    }

    #[test]
    fn pick_kind_ramps_up_later() {
        // 第 5–19 題:拼字 30%;第 20 題起 40%
        assert!(pick_kind_with(0.35, 10, None) == QuestionKind::Choice);
        assert!(pick_kind_with(0.35, 20, None) == QuestionKind::Spelling);
        // 日文後段:拼字 40% + 讀音 45%,看字選意思只剩 15%
        assert!(pick_kind_with(0.84, 20, READING) == QuestionKind::Reading);
        assert!(pick_kind_with(0.86, 20, READING) == QuestionKind::Choice);
        // 英文中段:拼字 30% + 反向 30%;後段拼字 40% + 反向 30%
        assert!(pick_kind_with(0.55, 10, REVERSE) == QuestionKind::Reverse);
        assert!(pick_kind_with(0.65, 10, REVERSE) == QuestionKind::Choice);
        assert!(pick_kind_with(0.65, 20, REVERSE) == QuestionKind::Reverse);
        assert!(pick_kind_with(0.75, 20, REVERSE) == QuestionKind::Choice);
    }

    #[test]
    fn speed_bonus_within_window_plus_grace() {
        // 點選題窗口 4 秒 + 寬限 1 秒
        assert_eq!(speed_bonus(20, QuestionKind::Choice, 4.9), 10);
        assert_eq!(speed_bonus(20, QuestionKind::Choice, 5.1), 0);
        // 拼字題 8 秒
        assert_eq!(speed_bonus(30, QuestionKind::Spelling, 8.5), 15);
        assert_eq!(speed_bonus(30, QuestionKind::Spelling, 9.5), 0);
        assert_eq!(speed_bonus(20, QuestionKind::Reverse, 0.0), 10);
    }

    #[test]
    fn items_earned_every_five_combo_until_full() {
        assert!(item_earned(5, 0));
        assert!(item_earned(10, 2));
        assert!(!item_earned(10, MAX_ITEMS));
        assert!(!item_earned(4, 0));
        assert!(!item_earned(0, 0));
    }

    #[test]
    fn revenge_delay_is_four_to_six() {
        for r in 0..30 {
            assert!((4..=6).contains(&revenge_delay(r)));
        }
        assert_eq!(revenge_bonus(21), 10);
    }

    #[test]
    fn daily_roll_is_deterministic_and_in_range() {
        let seed = daily_seed(NaiveDate::from_ymd_opt(2026, 12, 10).unwrap(), "en");
        assert_eq!(seed, "2026-12-10:en");
        for i in 0..50 {
            let r = daily_roll(&seed, i);
            assert!((0.0..1.0).contains(&r));
            assert_eq!(r, daily_roll(&seed, i), "同種子同題號必須一樣");
        }
        // 換日 / 換語言要換一組
        assert_ne!(daily_roll(&seed, 3), daily_roll("2026-12-11:en", 3));
        assert_ne!(daily_roll(&seed, 3), daily_roll("2026-12-10:ja", 3));
        // 前 5 題沒有拼字
        for i in 0..5 {
            assert!(daily_kind(&seed, i, Some(QuestionKind::Reverse)) != QuestionKind::Spelling);
        }
    }

    #[test]
    fn day_start_uses_taipei_midnight() {
        // UTC 12-09 20:00 = 台北 12-10 04:00 → 起點 UTC 12-09 16:00
        let now = Utc.with_ymd_and_hms(2026, 12, 9, 20, 0, 0).unwrap();
        assert_eq!(
            day_start(now),
            Utc.with_ymd_and_hms(2026, 12, 9, 16, 0, 0).unwrap()
        );
    }

    #[test]
    fn edit_distance_basics() {
        assert_eq!(edit_distance("adapt", "adopt"), 1);
        assert_eq!(edit_distance("affect", "effect"), 1);
        assert_eq!(edit_distance("Kitten", "sitting"), 3);
        assert_eq!(edit_distance("", "abc"), 3);
        assert_eq!(edit_distance("same", "SAME"), 0);
    }

    #[test]
    fn meanings_overlap_detects_shared_senses() {
        assert!(meanings_overlap("經濟的", "經濟的、節約的"));
        assert!(
            meanings_overlap("採用、收養", "收養;領養"),
            "半形分號也要切"
        );
        assert!(meanings_overlap("採用、收養", "收養"));
        assert!(!meanings_overlap("適應、改編", "採用、收養"));
        assert!(!meanings_overlap("影響", "效果、結果"));
    }

    #[test]
    fn difficulty_window_ramps_up() {
        assert_eq!(difficulty_window(0), (1, 2));
        assert_eq!(difficulty_window(10), (1, 3));
        assert_eq!(difficulty_window(25), (2, 4));
        assert_eq!(difficulty_window(100), (2, 5));
    }

    #[test]
    fn clamped_window_respects_language_bounds() {
        // 日文只 seed N5+N4(難度 1–2):中後段窗口不能整個落在題庫外
        assert_eq!(clamped_window(0, 1, 2), (1, 2));
        assert_eq!(clamped_window(25, 1, 2), (2, 2));
        assert_eq!(clamped_window(100, 1, 2), (2, 2));
        // 英文全分布(1–5):clamp 後行為不變
        assert_eq!(clamped_window(0, 1, 5), (1, 2));
        assert_eq!(clamped_window(100, 1, 5), (2, 5));
    }

    #[test]
    fn period_start_uses_taipei_boundaries() {
        // 2026-07-11(六)台北中午:週起點 = 台北 07-06(一)00:00 = UTC 07-05 16:00
        let now = Utc.with_ymd_and_hms(2026, 7, 11, 4, 0, 0).unwrap();
        assert_eq!(
            period_start(now, LeaderboardPeriod::Weekly),
            Utc.with_ymd_and_hms(2026, 7, 5, 16, 0, 0).unwrap()
        );
        // 月起點 = 台北 07-01 00:00 = UTC 06-30 16:00
        assert_eq!(
            period_start(now, LeaderboardPeriod::Monthly),
            Utc.with_ymd_and_hms(2026, 6, 30, 16, 0, 0).unwrap()
        );
    }

    #[test]
    fn period_start_respects_taipei_date_line() {
        // UTC 週日 20:00 = 台北週一 04:00,已跨進新的一週
        let now = Utc.with_ymd_and_hms(2026, 7, 5, 20, 0, 0).unwrap();
        assert_eq!(
            period_start(now, LeaderboardPeriod::Weekly),
            Utc.with_ymd_and_hms(2026, 7, 5, 16, 0, 0).unwrap()
        );
        // UTC 06-30 20:00 = 台北 07-01 04:00,月榜已換到 7 月
        let now = Utc.with_ymd_and_hms(2026, 6, 30, 20, 0, 0).unwrap();
        assert_eq!(
            period_start(now, LeaderboardPeriod::Monthly),
            Utc.with_ymd_and_hms(2026, 6, 30, 16, 0, 0).unwrap()
        );
    }

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn streak_counts_consecutive_days_back_from_today() {
        let today = d(2026, 8, 21);
        let days = vec![d(2026, 8, 21), d(2026, 8, 20), d(2026, 8, 19)];
        assert_eq!(streak_from_days(&days, today), 3);
    }

    /// 今天還沒玩、昨天玩了 —— 連續紀錄還活著,不能顯示 0 逼使用者以為斷了
    #[test]
    fn streak_survives_a_day_not_yet_played() {
        let today = d(2026, 8, 21);
        let days = vec![d(2026, 8, 20), d(2026, 8, 19)];
        assert_eq!(streak_from_days(&days, today), 2);
    }

    #[test]
    fn streak_breaks_on_gap() {
        let today = d(2026, 8, 21);
        // 前天之後就沒玩 → 已斷
        assert_eq!(streak_from_days(&[d(2026, 8, 19)], today), 0);
        // 中間缺 08-19 → 只算回到 08-20
        let days = vec![d(2026, 8, 21), d(2026, 8, 20), d(2026, 8, 18)];
        assert_eq!(streak_from_days(&days, today), 2);
    }

    #[test]
    fn streak_of_no_history_is_zero() {
        assert_eq!(streak_from_days(&[], d(2026, 8, 21)), 0);
    }

    /// 總榜起點必須早於任何一局,否則總榜會漏資料
    #[test]
    fn period_start_all_predates_everything() {
        let now = Utc.with_ymd_and_hms(2026, 7, 11, 4, 0, 0).unwrap();
        assert!(
            period_start(now, LeaderboardPeriod::All)
                < Utc.with_ymd_and_hms(2000, 1, 1, 0, 0, 0).unwrap()
        );
    }

    #[test]
    fn mask_sentence_hides_word_case_insensitive() {
        assert_eq!(
            mask_sentence("Apples are red.", "apple").as_deref(),
            Some("_____s are red.")
        );
        assert_eq!(mask_sentence("I like tea.", "coffee"), None);
    }
}
