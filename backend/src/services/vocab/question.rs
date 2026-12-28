use super::engine::{
    clamped_window, daily_kind, daily_seed, edit_distance, mask_sentence, meanings_overlap,
    pick_kind,
};
use crate::structs::vocab::RunMode;
use crate::{
    errors::{AppError, RequestError},
    repositories::vocab as vocab_repo,
    services::vocab_ja,
    state::AppState,
    structs::vocab::{CurrentQuestion, Language, QuestionDto, QuestionKind, RunState, Word},
};
use rand::{seq::SliceRandom, Rng};

// ---------- 出題 ----------

/// 出一題。答後回饋用的表記與意思一律記在 CurrentQuestion(本局錯字回顧以表記為鍵)
async fn build_question(
    state: &AppState,
    run: &RunState,
    word: &Word,
    kind: QuestionKind,
) -> Result<(CurrentQuestion, QuestionDto), AppError> {
    let (mut cq, dto) = Box::pin(build_question_raw(state, run, word, kind)).await?;
    cq.word = Some(word.word.clone());
    cq.meaning_zh = Some(word.meaning_zh.clone());
    Ok((cq, dto))
}

async fn build_question_raw(
    state: &AppState,
    run: &RunState,
    word: &Word,
    kind: QuestionKind,
) -> Result<(CurrentQuestion, QuestionDto), AppError> {
    let number = run.answered + 1;
    match kind {
        QuestionKind::Choice => {
            let distractors = vocab_repo::distractor_meanings(
                state.get_pool(),
                word.id,
                run.language.as_str(),
                word.difficulty,
                &word.meaning_zh,
                &word.part_of_speech,
            )
            .await?;
            // 干擾項不足(題庫太小)退回拼字題,不出殘缺選擇題
            if distractors.len() < 3 {
                return Box::pin(build_question(state, run, word, QuestionKind::Spelling)).await;
            }
            let answer_index = rand::rng().random_range(0..=distractors.len());
            let mut options = distractors;
            options.insert(answer_index, word.meaning_zh.clone());

            Ok((
                CurrentQuestion {
                    word_id: word.id,
                    kind,
                    difficulty: word.difficulty,
                    answer_index: Some(answer_index),
                    answer_text: None,
                    accepted_texts: vec![],
                    // 題面不下發 reading(讀音題視其為正解),答後才回饋
                    reading: word.reading.clone(),
                    meaning_zh: None,
                    ..Default::default()
                },
                QuestionDto {
                    number,
                    kind,
                    difficulty: word.difficulty,
                    word: Some(word.word.clone()),
                    part_of_speech: Some(word.part_of_speech.clone()),
                    options: Some(options),
                    meaning_zh: None,
                    sentence_masked: None,
                    hint_first_letter: None,
                    hint_length: None,
                    revenge: false,
                },
            ))
        }
        // 日文讀音題:看漢字選讀音。假讀音 2 個(長音／促音／濁音變形,JLPT 式混淆)
        // + 真讀音 1 個(別的字的讀音,形狀相近),補不滿再用變形頂上;還是不滿退回選擇題
        QuestionKind::Reading => {
            let Some(reading) = word.reading.clone().filter(|_| reading_ok(run, word)) else {
                return Box::pin(build_question(state, run, word, QuestionKind::Choice)).await;
            };
            let accepted: Vec<String> = word
                .accepted_readings
                .clone()
                .unwrap_or_default()
                .iter()
                .chain(std::iter::once(&reading))
                .map(|r| vocab_ja::normalize_reading(r))
                .collect();
            let mut fakes: Vec<String> = vocab_ja::reading_variants(&word.word, &reading)
                .into_iter()
                .filter(|v| !accepted.contains(&vocab_ja::normalize_reading(v)))
                .collect();
            fakes.shuffle(&mut rand::rng());
            let mut options: Vec<String> = fakes.drain(..fakes.len().min(2)).collect();

            let (prefix, suffix) = vocab_ja::visible_affixes(&word.word, &reading);
            let exclude: Vec<String> = accepted.iter().chain(&options).cloned().collect();
            let real = vocab_repo::similar_readings(
                state.get_pool(),
                word.id,
                &prefix,
                &suffix,
                &exclude,
                (3 - options.len()) as i64,
                &reading,
            )
            .await?;
            options.extend(real);
            while options.len() < 3 {
                let Some(f) = fakes.pop() else { break };
                options.push(f);
            }
            if options.len() < 3 {
                return Box::pin(build_question(state, run, word, QuestionKind::Choice)).await;
            }
            let answer_index = rand::rng().random_range(0..=options.len());
            options.insert(answer_index, reading.clone());

            Ok((
                CurrentQuestion {
                    word_id: word.id,
                    kind,
                    difficulty: word.difficulty,
                    answer_index: Some(answer_index),
                    answer_text: None,
                    accepted_texts: vec![],
                    reading: Some(reading),
                    meaning_zh: Some(word.meaning_zh.clone()),
                    ..Default::default()
                },
                QuestionDto {
                    number,
                    kind,
                    difficulty: word.difficulty,
                    word: Some(word.word.clone()),
                    part_of_speech: Some(word.part_of_speech.clone()),
                    options: Some(options),
                    meaning_zh: None,
                    sentence_masked: None,
                    hint_first_letter: None,
                    hint_length: None,
                    revenge: false,
                },
            ))
        }
        // 英文反向選擇題:看中文意思選英文字。干擾項挑拼法最近的字(adapt / adopt / adept),
        // 意思有重疊的剔除(否則兩個正解);近似字不足 3 個用同詞性隨機字補,還不滿退回選擇題
        QuestionKind::Reverse => {
            if run.language != Language::En {
                return Box::pin(build_question(state, run, word, QuestionKind::Choice)).await;
            }
            let lang = run.language.as_str();
            let usable = |w: &Word, picked: &[String]| {
                !meanings_overlap(&w.meaning_zh, &word.meaning_zh)
                    && !picked.iter().any(|p| p.eq_ignore_ascii_case(&w.word))
            };
            let mut near = vocab_repo::reverse_candidates(state.get_pool(), lang, word).await?;
            near.retain(|w| usable(w, &[]));
            // 分數 = 編輯距離 + 詞性不同罰 1;取最近的 5 個再隨機挑,同一個字不會每次都配同一組
            near.sort_by_cached_key(|w| {
                edit_distance(&w.word, &word.word)
                    + usize::from(w.part_of_speech != word.part_of_speech)
            });
            near.truncate(5);
            near.shuffle(&mut rand::rng());
            let mut options: Vec<String> = Vec::with_capacity(4);
            for w in near {
                if options.len() < 3 && usable(&w, &options) {
                    options.push(w.word);
                }
            }
            if options.len() < 3 {
                for w in vocab_repo::reverse_fillers(state.get_pool(), lang, word).await? {
                    if options.len() < 3 && usable(&w, &options) {
                        options.push(w.word);
                    }
                }
            }
            if options.len() < 3 {
                return Box::pin(build_question(state, run, word, QuestionKind::Choice)).await;
            }
            let answer_index = rand::rng().random_range(0..=options.len());
            options.insert(answer_index, word.word.clone());

            Ok((
                CurrentQuestion {
                    word_id: word.id,
                    kind,
                    difficulty: word.difficulty,
                    answer_index: Some(answer_index),
                    answer_text: None,
                    accepted_texts: vec![],
                    reading: None,
                    meaning_zh: None,
                    ..Default::default()
                },
                QuestionDto {
                    number,
                    kind,
                    difficulty: word.difficulty,
                    word: None,
                    part_of_speech: Some(word.part_of_speech.clone()),
                    options: Some(options),
                    meaning_zh: Some(word.meaning_zh.clone()),
                    sentence_masked: None,
                    hint_first_letter: None,
                    hint_length: None,
                    revenge: false,
                },
            ))
        }
        QuestionKind::Spelling => match run.language {
            Language::En => Ok((
                CurrentQuestion {
                    word_id: word.id,
                    kind,
                    difficulty: word.difficulty,
                    answer_index: None,
                    answer_text: Some(word.word.clone()),
                    accepted_texts: vec![],
                    reading: None,
                    meaning_zh: None,
                    ..Default::default()
                },
                QuestionDto {
                    number,
                    kind,
                    difficulty: word.difficulty,
                    word: None,
                    part_of_speech: Some(word.part_of_speech.clone()),
                    options: None,
                    meaning_zh: Some(word.meaning_zh.clone()),
                    sentence_masked: mask_sentence(&word.example_sentence, &word.word),
                    hint_first_letter: word.word.chars().next().map(|c| c.to_string()),
                    hint_length: Some(word.word.chars().count()),
                    revenge: false,
                },
            )),
            // 日文拼字題 = 意思 → 讀音:輸入羅馬字/假名,轉平假名後比對;
            // 不做例句挖空(例句是變化形,洞的形狀對不上辭書形讀音)
            Language::Ja => {
                let reading = word.reading.clone().ok_or_else(|| {
                    AppError::RequestError(RequestError::UnprocessableContent(
                        "日文單字缺讀音,無法出拼字題".to_string(),
                    ))
                })?;
                let accepted_texts: Vec<String> = word
                    .accepted_readings
                    .clone()
                    .unwrap_or_else(|| vec![reading.clone()])
                    .iter()
                    .map(|r| vocab_ja::normalize_reading(r))
                    .collect();
                Ok((
                    CurrentQuestion {
                        word_id: word.id,
                        kind,
                        difficulty: word.difficulty,
                        answer_index: None,
                        answer_text: Some(reading.clone()),
                        accepted_texts,
                        reading: Some(reading.clone()),
                        meaning_zh: None,
                        ..Default::default()
                    },
                    QuestionDto {
                        number,
                        kind,
                        difficulty: word.difficulty,
                        word: None,
                        part_of_speech: Some(word.part_of_speech.clone()),
                        options: None,
                        meaning_zh: Some(word.meaning_zh.clone()),
                        sentence_masked: None,
                        // 提示用假名維度:首假名 + 假名數(玩家看的是轉換後的假名框)
                        hint_first_letter: reading.chars().next().map(|c| c.to_string()),
                        hint_length: Some(reading.chars().count()),
                        revenge: false,
                    },
                ))
            }
        },
    }
}

pub(super) async fn next_question(
    state: &AppState,
    run: &RunState,
) -> Result<(CurrentQuestion, QuestionDto), AppError> {
    let (min_d, max_d) = clamped_window(run.answered, run.diff_min, run.diff_max);
    let word = vocab_repo::random_word(
        state.get_pool(),
        run.member_id,
        run.language.as_str(),
        min_d,
        max_d,
        &run.seen_word_ids,
    )
    .await?
    .ok_or_else(|| {
        AppError::RequestError(RequestError::UnprocessableContent(
            "題庫沒有可出題的單字".to_string(),
        ))
    })?;
    build_question(
        state,
        run,
        &word,
        pick_kind(run.answered, alt_kind(run, &word)),
    )
    .await
}

/// 隨機出題模式的下一題:有到期的「錯字回頭」先出,否則照常抽字。
/// 回頭題的字已在 seen_word_ids 裡,呼叫端再 push 一次無妨
pub(super) async fn next_scored_question(
    state: &AppState,
    run: &mut RunState,
) -> Result<(CurrentQuestion, QuestionDto), AppError> {
    if run.mode.has_extras() {
        while let Some(pos) = run.revenge.iter().position(|e| e.due <= run.answered) {
            let entry = run.revenge.remove(pos);
            // 字被下架就跳過,看下一個到期的
            if let Some(word) = vocab_repo::word_by_id(state.get_pool(), entry.word_id).await? {
                let kind = pick_kind(run.answered, alt_kind(run, &word));
                let (mut cq, mut dto) = build_question(state, run, &word, kind).await?;
                cq.revenge = true;
                dto.revenge = true;
                return Ok((cq, dto));
            }
        }
    }
    next_question(state, run).await
}

/// 這個字可出的語言專屬點選題:英文 → 反向選擇題、日文含漢字 → 讀音題
fn alt_kind(run: &RunState, word: &Word) -> Option<QuestionKind> {
    match run.language {
        Language::En => Some(QuestionKind::Reverse),
        Language::Ja => reading_ok(run, word).then_some(QuestionKind::Reading),
    }
}

/// 這個字能不能出讀音題:日文、有讀音、題面含漢字。
/// 接頭／接尾詞除外:連濁讓兩種讀音都對(建て:たて／だて),濁音變形會出現第二個正解
fn reading_ok(run: &RunState, word: &Word) -> bool {
    run.language == Language::Ja
        && word.reading.is_some()
        && vocab_ja::has_kanji(&word.word)
        && !word.part_of_speech.starts_with("接頭")
        && !word.part_of_speech.starts_with("接尾")
}

/// 複習 / 每日挑戰:從佇列取下一個字出題;佇列空(或剩餘字都已下架)回 None。
/// 每日挑戰的題型由當天種子決定(全站同題);複習照常隨機
pub(super) async fn pop_review_question(
    state: &AppState,
    run: &mut RunState,
) -> Result<Option<(CurrentQuestion, QuestionDto)>, AppError> {
    while !run.review_queue.is_empty() {
        let id = run.review_queue.remove(0);
        if let Some(word) = vocab_repo::word_by_id(state.get_pool(), id).await? {
            run.seen_word_ids.push(id);
            let alt = alt_kind(run, &word);
            let kind = if run.mode == RunMode::Daily {
                let date = run
                    .started_at
                    .with_timezone(&crate::utils::date::taipei_offset())
                    .date_naive();
                daily_kind(&daily_seed(date, run.language.as_str()), run.answered, alt)
            } else {
                pick_kind(run.answered, alt)
            };
            let q = build_question(state, run, &word, kind).await?;
            return Ok(Some(q));
        }
    }
    Ok(None)
}
