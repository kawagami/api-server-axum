use super::engine::{
    answer_exp, item_earned, level_for_exp, regains_life, revenge_bonus, revenge_delay,
    speed_bonus, FEEDBACK_SECS_CORRECT, FEEDBACK_SECS_WRONG,
};
use super::question::{next_scored_question, pop_review_question};
use super::run::{finalize, load_run, respond, run_key, save_run, stamp, Gain, Reveal};
use crate::{
    errors::{AppError, AuthError, RequestError},
    repositories::{redis, vocab as vocab_repo},
    services::vocab_ja,
    state::AppState,
    structs::vocab::{
        AnswerRequest, AnswerResponse, AssistKind, AssistResponse, QuestionKind, RevengeEntry,
        RunMode, RunResult,
    },
};
use rand::{seq::SliceRandom, Rng};
use uuid::Uuid;

/// 點選題固定四個選項
const CHOICE_OPTIONS: usize = 4;

pub async fn answer(
    state: &AppState,
    run_id: Uuid,
    caller: Option<i64>,
    req: &AnswerRequest,
) -> Result<AnswerResponse, AppError> {
    // 先擋長度再做任何事：日文讀音正規化會對整個輸入多趟掃描，而這支端點訪客可用
    req.validate()
        .map_err(crate::errors::RequestError::UnprocessableContent)?;

    let mut run = load_run(state, run_id, caller).await?;
    let now = chrono::Utc::now();

    // 限時已到:棄置此題直接結算(正常由前端倒數歸零呼叫 finish,此為伺服器端安全網)
    if run.mode.has_time() {
        if let Some(dl) = run.deadline {
            if now >= dl {
                let result = finalize(state, run_id, &run).await?;
                return Ok(respond(
                    &run,
                    false,
                    Reveal::default(),
                    Gain::default(),
                    None,
                    Some(result),
                ));
            }
        }
    }

    let current = &run.current;

    let correct = match current.kind {
        QuestionKind::Choice | QuestionKind::Reading | QuestionKind::Reverse => {
            let idx = req.choice_index.ok_or_else(|| {
                AppError::RequestError(RequestError::UnprocessableContent(
                    "選擇題須帶 choice_index".to_string(),
                ))
            })?;
            Some(idx) == current.answer_index
        }
        QuestionKind::Spelling => {
            let text = req.text.as_deref().ok_or_else(|| {
                AppError::RequestError(RequestError::UnprocessableContent(
                    "拼字題須帶 text".to_string(),
                ))
            })?;
            if current.accepted_texts.is_empty() {
                // 英文:忽略大小寫比對
                current
                    .answer_text
                    .as_deref()
                    .is_some_and(|a| a.eq_ignore_ascii_case(text.trim()))
            } else {
                // 日文:轉平假名後與任一合法讀音完全比對
                current
                    .accepted_texts
                    .contains(&vocab_ja::normalize_reading(text))
            }
        }
    };

    let reveal = Reveal::of(current);
    let elapsed_secs = current
        .issued_at
        .map(|t| (now - t).num_milliseconds() as f64 / 1000.0);
    let question_word_id = current.word_id;
    let question_difficulty = current.difficulty;
    let question_kind = current.kind;
    let question_revenge = current.revenge;
    let question_fifty = current.fifty_used;

    run.answered += 1;

    // 學習進度:對錯都記(驅動錯題本與複習畢業判定);訪客不寫 DB
    if let Some(mid) = run.member_id {
        vocab_repo::upsert_word_stat(state.get_pool(), mid, question_word_id, correct).await?;
    }

    if run.mode == RunMode::Review {
        return answer_review(state, run_id, run, correct, reveal).await;
    }

    // 計分模式(生存 / 限時 / 限時生存 / 每日挑戰)
    let gain = if correct {
        run.correct += 1;
        run.combo += 1;
        run.max_combo = run.max_combo.max(run.combo);
        let mut base = answer_exp(question_difficulty, run.combo, question_kind);
        if question_fifty {
            base /= 2;
        }
        let speed = elapsed_secs.map_or(0, |e| speed_bonus(base, question_kind, e));
        let revenge = if question_revenge {
            revenge_bonus(base)
        } else {
            0
        };
        let gained = base + speed + revenge;
        run.exp += gained;
        if run.mode.has_lives() && regains_life(run.combo, run.lives, run.lives_regained) {
            run.lives += 1;
            run.lives_regained += 1;
        }
        if run.mode.has_extras() && item_earned(run.combo, run.items) {
            run.items += 1;
        }
        Gain {
            gained,
            speed,
            revenge,
        }
    } else {
        run.combo = 0;
        if run.mode.has_lives() {
            run.lives -= 1;
        }
        // 答錯的字隔幾題回頭再考(回頭題本身答錯就不再排,一個字只給一次機會)
        if run.mode.has_extras() && !question_revenge {
            let delay = revenge_delay(rand::rng().random());
            run.revenge.push(RevengeEntry {
                word_id: question_word_id,
                due: run.answered + delay,
            });
        }
        Gain::default()
    };

    // 有命模式命數歸零即結束(純限時模式靠時間到 / finish 結束)
    if run.mode.has_lives() && run.lives <= 0 {
        let result = finalize(state, run_id, &run).await?;
        return Ok(respond(&run, correct, reveal, gain, None, Some(result)));
    }

    let next = if run.mode == RunMode::Daily {
        pop_review_question(state, &mut run).await?
    } else {
        let q = next_scored_question(state, &mut run).await?;
        run.seen_word_ids.push(q.0.word_id);
        Some(q)
    };
    let Some((mut current, question)) = next else {
        // 每日挑戰 20 題答完
        let result = finalize(state, run_id, &run).await?;
        return Ok(respond(&run, correct, reveal, gain, None, Some(result)));
    };
    stamp(
        &mut current,
        if correct {
            FEEDBACK_SECS_CORRECT
        } else {
            FEEDBACK_SECS_WRONG
        },
    );
    run.current = current;
    save_run(state, run_id, &run).await?;
    Ok(respond(&run, correct, reveal, gain, Some(question), None))
}

/// 複習模式:不計命、不計 combo、不發經驗;答對只累加正確數(升級靠答對次數追上答錯次數)
async fn answer_review(
    state: &AppState,
    run_id: Uuid,
    mut run: crate::structs::vocab::RunState,
    correct: bool,
    reveal: Reveal,
) -> Result<AnswerResponse, AppError> {
    if correct {
        run.correct += 1;
    }
    run.combo = 0;
    run.exp = 0;

    if let Some((current, question)) = pop_review_question(state, &mut run).await? {
        run.current = current;
        save_run(state, run_id, &run).await?;
        return Ok(respond(
            &run,
            correct,
            reveal,
            Gain::default(),
            Some(question),
            None,
        ));
    }

    redis::cache_del(state.get_redis_pool(), &run_key(run_id)).await?;
    // 複習為 member-only,正常 run.member_id 必為 Some。但 run 是從 Redis
    // 反序列化回來的,不能拿外部狀態當不變式 panic —— 壞狀態回 401(run 已刪)。
    let mid = run.member_id.ok_or(AuthError::Unauthorized)?;
    let graduated =
        vocab_repo::count_mastered_among(state.get_pool(), mid, &run.seen_word_ids).await? as i32;
    let total_exp = vocab_repo::vocab_exp(state.get_pool(), mid, run.language.as_str()).await?;
    let result = RunResult {
        answered_count: run.answered,
        correct_count: run.correct,
        max_combo: 0,
        exp_gained: 0,
        total_exp,
        level: level_for_exp(total_exp),
        leveled_up: false,
        new_best: false,
        graduated: Some(graduated),
    };
    Ok(respond(
        &run,
        correct,
        reveal,
        Gain::default(),
        None,
        Some(result),
    ))
}

/// 用道具:刪去兩個錯誤選項 / 跳過這題。只有隨機出題的三種模式有道具
pub async fn assist(
    state: &AppState,
    run_id: Uuid,
    caller: Option<i64>,
    kind: AssistKind,
) -> Result<AssistResponse, AppError> {
    let reject =
        |msg: &str| AppError::RequestError(RequestError::UnprocessableContent(msg.to_string()));
    let mut run = load_run(state, run_id, caller).await?;
    if !run.mode.has_extras() {
        return Err(reject("這個模式不能用道具"));
    }
    if run.items <= 0 {
        return Err(reject("沒有道具了"));
    }

    match kind {
        AssistKind::Fifty => {
            let current = &mut run.current;
            if current.kind == QuestionKind::Spelling || current.fifty_used {
                return Err(reject("這題不能刪去選項"));
            }
            let answer = current
                .answer_index
                .ok_or_else(|| reject("這題不能刪去選項"))?;
            let mut wrong: Vec<usize> = (0..CHOICE_OPTIONS).filter(|&i| i != answer).collect();
            wrong.shuffle(&mut rand::rng());
            let mut removed: Vec<usize> = wrong.into_iter().take(2).collect();
            removed.sort_unstable();
            current.fifty_used = true;
            run.items -= 1;
            save_run(state, run_id, &run).await?;
            Ok(AssistResponse {
                items: run.items,
                removed: Some(removed),
                question: None,
            })
        }
        AssistKind::Skip => {
            // 換題:不計答題、不斷連對、不記學習進度
            let (mut current, question) = next_scored_question(state, &mut run).await?;
            run.seen_word_ids.push(current.word_id);
            stamp(&mut current, 0.0);
            run.current = current;
            run.items -= 1;
            save_run(state, run_id, &run).await?;
            Ok(AssistResponse {
                items: run.items,
                removed: None,
                question: Some(question),
            })
        }
    }
}
