use super::engine::{
    day_start, exp_for_level, level_for_exp, period_start, streak_from_days, DAILY_TOTAL,
};
use super::run::daily_lock_key;
use crate::repositories::redis;
use crate::{
    errors::AppError,
    repositories::vocab as vocab_repo,
    state::AppState,
    structs::{
        pagination::PageQuery,
        vocab::{
            DailyResponse, Language, LeaderboardPeriod, LeaderboardResponse, MistakeListQuery,
            MistakesResponse, VocabMe, MISTAKES_DEFAULT_PER_PAGE,
        },
    },
};
use chrono::Utc;

pub async fn mistakes(
    state: &AppState,
    member_id: i64,
    q: &MistakeListQuery,
    page: &PageQuery,
) -> Result<MistakesResponse, AppError> {
    let (limit, offset) = page.to_limit_offset(MISTAKES_DEFAULT_PER_PAGE);
    let (data, (total, reviewable)) = tokio::try_join!(
        vocab_repo::mistakes(state.get_pool(), member_id, q, limit, offset),
        vocab_repo::mistake_counts(state.get_pool(), member_id, q),
    )?;
    Ok(MistakesResponse {
        data,
        total,
        reviewable,
    })
}

/// 排行榜 top N 名額
const LEADERBOARD_SIZE: i64 = 20;

pub async fn leaderboard(
    state: &AppState,
    member_id: Option<i64>,
    language: Language,
    period: LeaderboardPeriod,
) -> Result<LeaderboardResponse, AppError> {
    let from = period_start(Utc::now(), period);
    let lang = language.as_str();
    let top = vocab_repo::leaderboard_top(state.get_pool(), lang, from, LEADERBOARD_SIZE).await?;
    let me = match member_id {
        Some(mid) => vocab_repo::leaderboard_me(state.get_pool(), lang, from, mid).await?,
        None => None,
    };
    Ok(LeaderboardResponse { top, me })
}

/// 每日挑戰榜名額
const DAILY_BOARD_SIZE: i64 = 10;

/// 今天的每日挑戰:榜單 + (登入時)自己的名次與是否已開過局
pub async fn daily(
    state: &AppState,
    member_id: Option<i64>,
    language: Language,
) -> Result<DailyResponse, AppError> {
    let now = Utc::now();
    let from = day_start(now);
    let date = crate::utils::date::taipei_today();
    let lang = language.as_str();
    let top = vocab_repo::daily_top(state.get_pool(), lang, from, DAILY_BOARD_SIZE).await?;
    let (me, played) = match member_id {
        Some(mid) => {
            let me = vocab_repo::daily_me(state.get_pool(), lang, from, mid).await?;
            let locked =
                redis::cache_get(state.get_redis_pool(), &daily_lock_key(language, date, mid))
                    .await?
                    .is_some();
            let played = locked || me.is_some();
            (me, played)
        }
        None => (None, false),
    };
    Ok(DailyResponse {
        date,
        total: DAILY_TOTAL,
        top,
        me,
        played,
    })
}

/// 連續天數往回看幾天就好 —— 再長的紀錄對「連續」沒有意義,查詢也不該無界
const STREAK_LOOKBACK_DAYS: i32 = 400;

pub async fn me(state: &AppState, member_id: i64, language: Language) -> Result<VocabMe, AppError> {
    let lang = language.as_str();
    let exp = vocab_repo::vocab_exp(state.get_pool(), member_id, lang).await?;
    let level = level_for_exp(exp);
    let bests = vocab_repo::bests(state.get_pool(), member_id, lang).await?;
    let (total_runs, words_learned) =
        vocab_repo::member_stats(state.get_pool(), member_id, lang).await?;
    let days =
        vocab_repo::played_days(state.get_pool(), member_id, lang, STREAK_LOOKBACK_DAYS).await?;
    let today = crate::utils::date::taipei_today();

    Ok(VocabMe {
        exp,
        level,
        level_exp: exp_for_level(level),
        next_level_exp: exp_for_level(level + 1),
        bests,
        total_runs,
        words_learned,
        streak_days: streak_from_days(&days, today),
        played_today: days.first() == Some(&today),
    })
}
