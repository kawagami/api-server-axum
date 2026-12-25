use crate::{
    errors::AppError,
    repositories::{blog_comments, blogs, members, messages, visitors},
    services::ws as ws_service,
    state::AppState,
    structs::{
        auth::AuthenticatedUser,
        features::Feature,
        roles::Perm,
        stats::{AdminOverview, DailyVisitorStat, VisitorsStats},
    },
};
use chrono::{Duration, NaiveDate};
use std::future::Future;

/// 歷史回看天數上限 —— `count_days` 是一次 `PFCOUNT` 多把 key，天數即 key 數。
const MAX_DAYS: i64 = 365;
const DEFAULT_DAYS: i64 = 30;

/// 網站每日不重複到訪：今日即時值 + 期間合併去重 + 歷史趨勢。
///
/// 三支查詢（Redis 兩支、DB 一支）彼此無依賴，併發跑。
pub async fn visitors_stats(
    state: &AppState,
    days: Option<i64>,
) -> Result<VisitorsStats, AppError> {
    let days = days.unwrap_or(DEFAULT_DAYS).clamp(1, MAX_DAYS);
    let today = crate::utils::date::taipei_today();
    let range: Vec<NaiveDate> = (0..days).map(|i| today - Duration::days(i)).collect();

    let (today_count, last_n_days_unique, history) = tokio::try_join!(
        visitors::count_day(state.get_redis_pool(), today),
        visitors::count_days(state.get_redis_pool(), &range),
        visitors::history(state.get_pool(), days),
    )?;

    Ok(VisitorsStats {
        today: DailyVisitorStat {
            date: today,
            unique_visitors: today_count,
        },
        last_n_days_unique,
        history,
    })
}

/// 後台儀表板的各項數量，一支回齊（取代儀表板逐張卡片借列表端點：那樣會把整份會員 /
/// 連線清單抓回來只為了數筆數，稽核表也被寫成「有人查了會員個資」）。
///
/// 每欄的門檻 = 對應列表頁的權限 + 功能開關，沒過就是 None（整欄省略）。只做 COUNT，併發跑。
pub async fn admin_overview(
    state: &AppState,
    actor: &AuthenticatedUser,
) -> Result<AdminOverview, AppError> {
    let pool = state.get_pool();
    let settings = state.get_settings();
    let allowed = |perm: Perm, feature: Option<Feature>| {
        actor.has_permission(perm) && feature.is_none_or(|f| settings.feature_enabled(f))
    };

    let (blogs, blog_comments, messages, members) = tokio::try_join!(
        count_if(
            allowed(Perm::BlogRead, Some(Feature::Blog)),
            blogs::count_for_owner(pool, actor.owner_filter(), None, None),
        ),
        count_if(
            allowed(Perm::CommentRead, Some(Feature::Blog)),
            blog_comments::count_all(pool),
        ),
        count_if(
            allowed(Perm::MessageRead, Some(Feature::Message)),
            messages::count(pool),
        ),
        count_if(
            allowed(Perm::MemberRead, None),
            members::count_members(pool)
        ),
    )?;
    let connections = allowed(Perm::WsRead, None).then(|| ws_service::connection_count(state));

    Ok(AdminOverview {
        blogs,
        blog_comments,
        messages,
        members,
        connections,
    })
}

/// future 是惰性的：`allowed` 為 false 時查詢根本不會送出
async fn count_if(
    allowed: bool,
    query: impl Future<Output = Result<i64, AppError>>,
) -> Result<Option<i64>, AppError> {
    if allowed {
        query.await.map(Some)
    } else {
        Ok(None)
    }
}

/// 把某台北日的不重複到訪（Redis HLL）落地 `daily_visitor_stats`（每日 `AggregateVisitors`）。
/// `upsert_daily` 是 upsert，重試安全。
pub async fn aggregate_day(state: &AppState, day: NaiveDate) -> Result<(), AppError> {
    let count = visitors::count_day(state.get_redis_pool(), day).await?;
    visitors::upsert_daily(state.get_pool(), day, count).await?;
    tracing::info!("aggregate_visitors: {} unique={}", day, count);
    Ok(())
}

/// WS 握手成功時記一次到訪（best-effort，失敗只 warn，不阻塞連線）。
///
/// 採集點在 WS 而不是 HTTP：前台頁載入即連 WS，天然濾掉不跑 JS 的 bot/爬蟲。
pub async fn record_visit(state: &AppState, ip: &str, user_agent: &str) {
    if crate::utils::user_agent::is_bot(user_agent) {
        return;
    }
    visitors::record_visit(state.get_redis_pool(), ip, user_agent).await;
}
