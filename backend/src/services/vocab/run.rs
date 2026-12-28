use super::engine::{
    daily_seed, level_for_exp, resolve_duration_minutes, DAILY_TOTAL, MAX_LIVES, START_ITEMS,
};
use super::question::{next_scored_question, pop_review_question};
use crate::{
    errors::{AppError, AuthError, RequestError},
    repositories::{redis, vocab as vocab_repo},
    state::AppState,
    structs::vocab::{
        AnswerResponse, CurrentQuestion, Language, QuestionDto, RunMode, RunResult, RunState,
        StartRunResponse,
    },
};
use uuid::Uuid;

/// 複習模式單局最多出幾個錯字
const REVIEW_BATCH: i64 = 20;
/// 進行中對局的 Redis TTL(秒),每次答題續期;放著不玩自動蒸發、不結算
const RUN_TTL_SECS: u64 = 1800;
/// 每日挑戰「今天開過局」鎖的 TTL:key 帶台北日期,只要撐過當天就好,兩天是寬鬆值,過期自清
const DAILY_LOCK_TTL_SECS: u64 = 2 * 86_400;

pub(super) fn daily_lock_key(
    language: Language,
    date: chrono::NaiveDate,
    member_id: i64,
) -> String {
    format!("vocab:daily:{}:{date}:{member_id}", language.as_str())
}

pub(super) fn run_key(run_id: Uuid) -> String {
    format!("vocab:run:{run_id}")
}

pub(super) async fn save_run(
    state: &AppState,
    run_id: Uuid,
    run: &RunState,
) -> Result<(), AppError> {
    let json = serde_json::to_string(run)?;
    redis::cache_set(
        state.get_redis_pool(),
        &run_key(run_id),
        &json,
        RUN_TTL_SECS,
    )
    .await
}

pub(super) async fn load_run(
    state: &AppState,
    run_id: Uuid,
    caller: Option<i64>,
) -> Result<RunState, AppError> {
    let json = redis::cache_get(state.get_redis_pool(), &run_key(run_id))
        .await?
        .ok_or(AppError::RequestError(RequestError::NotFound))?;
    let run: RunState = serde_json::from_str(&json)?;
    // member 的局只有本人能操作;訪客的局(None)憑 run_id 即可,不做擁有者檢查
    if let Some(owner) = run.member_id {
        if caller != Some(owner) {
            return Err(AppError::RequestError(RequestError::NotFound));
        }
    }
    Ok(run)
}

// ---------- 對外服務 ----------

pub async fn start_run(
    state: &AppState,
    member_id: Option<i64>,
    mode: RunMode,
    language: Language,
    duration_minutes: Option<i64>,
) -> Result<StartRunResponse, AppError> {
    // 複習模式需要已存的錯字紀錄,訪客不可用
    if mode == RunMode::Review && member_id.is_none() {
        return Err(AppError::AuthError(crate::errors::AuthError::Unauthorized));
    }

    // 該語言題庫的難度上下界(窗口 clamp 用);題庫為空直接擋下
    let (diff_min, diff_max) = vocab_repo::difficulty_bounds(state.get_pool(), language.as_str())
        .await?
        .ok_or_else(|| {
            AppError::RequestError(RequestError::UnprocessableContent(
                "題庫沒有可出題的單字".to_string(),
            ))
        })?;

    let now = chrono::Utc::now();
    // 與 started_at 同一個時間點取日期:種子、鎖、當日榜歸日才不會在午夜前後對到不同天
    let today = now
        .with_timezone(&crate::utils::date::taipei_offset())
        .date_naive();
    let mut run = RunState {
        member_id,
        mode,
        language,
        diff_min,
        diff_max,
        lives: MAX_LIVES,
        lives_regained: 0,
        items: if mode.has_extras() { START_ITEMS } else { 0 },
        revenge: vec![],
        combo: 0,
        max_combo: 0,
        answered: 0,
        correct: 0,
        exp: 0,
        started_at: now,
        deadline: None,
        seen_word_ids: vec![],
        review_queue: vec![],
        current: CurrentQuestion::default(),
        last_answer: None,
    };

    let mut remaining_secs = None;
    if mode.has_time() {
        let mins = resolve_duration_minutes(duration_minutes);
        run.deadline = Some(now + chrono::Duration::minutes(mins));
        remaining_secs = Some(mins * 60);
    }

    let (total, question) = match mode {
        RunMode::Review => {
            // 上方已保證 member 存在
            let mid = member_id.expect("review mode requires member");
            run.review_queue =
                vocab_repo::review_word_ids(state.get_pool(), mid, language.as_str(), REVIEW_BATCH)
                    .await?;
            let total = run.review_queue.len() as i32;
            let (current, question) =
                pop_review_question(state, &mut run).await?.ok_or_else(|| {
                    AppError::RequestError(RequestError::UnprocessableContent(
                        "目前沒有需要複習的錯字".to_string(),
                    ))
                })?;
            run.current = current;
            (Some(total), question)
        }
        // 每日挑戰:全站當天同一組字;會員一天一局(鎖在最後面上)
        RunMode::Daily => {
            let seed = daily_seed(today, language.as_str());
            run.review_queue =
                vocab_repo::daily_word_ids(state.get_pool(), language.as_str(), &seed, DAILY_TOTAL)
                    .await?;
            let total = run.review_queue.len() as i32;
            let (current, question) =
                pop_review_question(state, &mut run).await?.ok_or_else(|| {
                    AppError::RequestError(RequestError::UnprocessableContent(
                        "題庫沒有可出題的單字".to_string(),
                    ))
                })?;
            run.current = current;
            (Some(total), question)
        }
        // 生存 / 限時 / 限時生存:都是隨機出題
        _ => {
            let (current, question) = next_scored_question(state, &mut run).await?;
            run.seen_word_ids.push(current.word_id);
            run.current = current;
            (None, question)
        }
    };
    stamp(&mut run.current, 0.0);

    let run_id = Uuid::new_v4();
    save_run(state, run_id, &run).await?;

    // 每日挑戰的一天一局鎖:開局就算,開了不打也算,免得先偷看題目再重開。
    // 一定要是最後一步:先上鎖的話,後面任何一步失敗會員當天就不能玩了。
    // 沒搶到鎖時題目與 run_id 都不會回出去,剛存的對局碰不到,等 TTL 過期即可。
    if let (RunMode::Daily, Some(mid)) = (mode, member_id) {
        let fresh = redis::cache_set_nx(
            state.get_redis_pool(),
            &daily_lock_key(language, today, mid),
            "1",
            DAILY_LOCK_TTL_SECS,
        )
        .await?;
        if !fresh {
            return Err(AppError::RequestError(RequestError::Conflict(
                "今天的每日挑戰已經玩過了".to_string(),
            )));
        }
    }

    Ok(StartRunResponse {
        run_id,
        mode,
        language,
        lives: run.lives,
        total,
        remaining_secs,
        items: run.items,
        question,
    })
}

/// 結算計分模式的對局:算新紀錄、落地、發經驗、清 Redis、回結算
///
/// ⚠️ **Redis 的對局狀態必須最後才刪**。先刪再寫 DB 的話，落地失敗就再也重試不了
/// (正解與進度只存在 Redis)，成績與經驗直接消失。落地兩張表也必須同一個 transaction:
/// insert_run 成功但 upsert_vocab_exp 失敗會讓 vocab_runs 有紀錄(排行榜聚合看得到)
/// 而 member_vocab_exp 沒加,排行榜總和與玩家等級從此長期不一致。
pub(super) async fn finalize(
    state: &AppState,
    run_id: Uuid,
    run: &RunState,
) -> Result<RunResult, AppError> {
    // 訪客:不入 DB,結算只回本局成績(經驗值當登入誘餌)
    let Some(mid) = run.member_id else {
        redis::cache_del(state.get_redis_pool(), &run_key(run_id)).await?;
        return Ok(RunResult {
            answered_count: run.answered,
            correct_count: run.correct,
            max_combo: run.max_combo,
            exp_gained: run.exp,
            total_exp: 0,
            level: 0,
            leveled_up: false,
            new_best: false,
            graduated: None,
        });
    };

    let previous_best = vocab_repo::best_run(
        state.get_pool(),
        mid,
        run.language.as_str(),
        run.mode.as_str(),
    )
    .await?;
    let new_best = is_new_best(
        previous_best
            .as_ref()
            .map(|b| (b.correct_count, b.max_combo)),
        run.correct,
        run.max_combo,
    );

    let mut tx = state.get_pool().begin().await?;
    vocab_repo::insert_run_in_tx(&mut tx, run_id, mid, run).await?;
    let total_exp =
        vocab_repo::upsert_vocab_exp_in_tx(&mut tx, mid, run.language.as_str(), run.exp).await?;
    tx.commit().await?;

    // 成績確定落地後才清掉 Redis 的對局狀態(在此之前失敗都還能重試 —— 每條進 finalize
    // 的路徑都先 load_run,Redis 還在就重試得到)。殘留窗口:commit 成功但這行失敗時,
    // 重試會撞 vocab_runs 的 PK 衝突而報錯,但成績已經存好了,且 key 有 TTL 會自清。
    redis::cache_del(state.get_redis_pool(), &run_key(run_id)).await?;

    let level = level_for_exp(total_exp);
    let leveled_up = run.exp > 0 && level > level_for_exp(total_exp - run.exp);

    Ok(RunResult {
        answered_count: run.answered,
        correct_count: run.correct,
        max_combo: run.max_combo,
        exp_gained: run.exp,
        total_exp,
        level,
        leveled_up,
        new_best,
        graduated: None,
    })
}

/// 複習局結算（全部答完或中途結束）：不進 `vocab_runs`、不發經驗，只算這輪畢業幾個字。
pub(super) async fn finish_review(
    state: &AppState,
    run_id: Uuid,
    run: &RunState,
) -> Result<RunResult, AppError> {
    redis::cache_del(state.get_redis_pool(), &run_key(run_id)).await?;
    // 複習為 member-only,正常 run.member_id 必為 Some。但 run 是從 Redis
    // 反序列化回來的,不能拿外部狀態當不變式 panic —— 壞狀態回 401(run 已刪)。
    let mid = run.member_id.ok_or(AuthError::Unauthorized)?;
    let graduated =
        vocab_repo::count_mastered_among(state.get_pool(), mid, &run.seen_word_ids).await? as i32;
    let total_exp = vocab_repo::vocab_exp(state.get_pool(), mid, run.language.as_str()).await?;
    Ok(RunResult {
        answered_count: run.answered,
        correct_count: run.correct,
        max_combo: 0,
        exp_gained: 0,
        total_exp,
        level: level_for_exp(total_exp),
        leveled_up: false,
        new_best: false,
        graduated: Some(graduated),
    })
}

/// 答後揭曉的正解資訊(從 CurrentQuestion 取出;主動結束 / 時間到為全空)
#[derive(Default)]
pub(super) struct Reveal {
    pub correct_choice_index: Option<usize>,
    pub correct_text: Option<String>,
    pub reading: Option<String>,
    pub meaning_zh: Option<String>,
    pub word: Option<String>,
}

impl Reveal {
    pub fn of(q: &CurrentQuestion) -> Self {
        Self {
            correct_choice_index: q.answer_index,
            correct_text: q.answer_text.clone(),
            reading: q.reading.clone(),
            meaning_zh: q.meaning_zh.clone(),
            word: q.word.clone(),
        }
    }
}

/// 本題得分拆項(gained 已含兩種加成)
#[derive(Default, Clone, Copy)]
pub(super) struct Gain {
    pub gained: i64,
    pub speed: i64,
    pub revenge: i64,
}

/// 組 AnswerResponse:有 result = 本局結束,有 question = 續局
pub(super) fn respond(
    run: &RunState,
    correct: bool,
    reveal: Reveal,
    gain: Gain,
    question: Option<QuestionDto>,
    result: Option<RunResult>,
) -> AnswerResponse {
    AnswerResponse {
        correct,
        correct_choice_index: reveal.correct_choice_index,
        correct_text: reveal.correct_text,
        reading: reveal.reading,
        meaning_zh: reveal.meaning_zh,
        word: reveal.word,
        gained_exp: gain.gained,
        speed_bonus: gain.speed,
        revenge_bonus: gain.revenge,
        items: run.items,
        lives: run.lives,
        combo: run.combo,
        answered: run.answered,
        correct_count: run.correct,
        run_exp: run.exp,
        finished: result.is_some(),
        question,
        result,
    }
}

/// 標記題目「預計出現」的時間:伺服器現在 + 前端回饋停留秒數(速度加成以它起算)
pub(super) fn stamp(q: &mut CurrentQuestion, delay_secs: f64) {
    q.issued_at =
        Some(chrono::Utc::now() + chrono::Duration::milliseconds((delay_secs * 1000.0) as i64));
}

/// 限時到時或玩家主動結束:結算並回結果。
///
/// 所有模式都接受(否則生存局只能等命用完或直接離開、經驗白做)。
/// 沒有可鑽的漏洞:提早結束只是在當下結算已拿到的經驗,不會比繼續玩到命用完拿得多;
/// 複習局本來就不計排行榜。
pub async fn finish(
    state: &AppState,
    run_id: Uuid,
    caller: Option<i64>,
) -> Result<AnswerResponse, AppError> {
    let run = load_run(state, run_id, caller).await?;
    let result = if run.mode == RunMode::Review {
        finish_review(state, run_id, &run).await?
    } else {
        finalize(state, run_id, &run).await?
    };
    Ok(respond(
        &run,
        false,
        Reveal::default(),
        Gain::default(),
        None,
        Some(result),
    ))
}

/// 這局是否刷新個人紀錄（先比答對數、同分再比最高連對）。
/// 第一局（沒有前紀錄）要至少答對 1 題才算，否則 0 題答對也跳「新的個人紀錄！」還放慶祝特效。
fn is_new_best(previous: Option<(i32, i32)>, correct: i32, max_combo: i32) -> bool {
    match previous {
        None => correct > 0,
        Some((best_correct, best_combo)) => {
            correct > best_correct || (correct == best_correct && max_combo > best_combo)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::is_new_best;

    #[test]
    fn first_run_needs_at_least_one_correct() {
        assert!(!is_new_best(None, 0, 0));
        assert!(is_new_best(None, 1, 1));
    }

    #[test]
    fn compares_correct_then_combo() {
        assert!(is_new_best(Some((5, 3)), 6, 1));
        assert!(is_new_best(Some((5, 3)), 5, 4));
        assert!(!is_new_best(Some((5, 3)), 5, 3));
        assert!(!is_new_best(Some((5, 3)), 4, 9));
        assert!(!is_new_best(Some((0, 0)), 0, 0));
    }
}
