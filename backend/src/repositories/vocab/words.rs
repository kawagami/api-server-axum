use crate::{errors::AppError, structs::vocab::Word};
use sqlx::{Pool, Postgres};

const WORD_COLS: &str =
    "id, word, part_of_speech, meaning_zh, example_sentence, difficulty, reading, accepted_readings";

/// 依 id 取單字(複習模式指定出題用);已下架回 None
pub async fn word_by_id(pool: &Pool<Postgres>, id: i64) -> Result<Option<Word>, AppError> {
    let row = sqlx::query_as(&format!(
        "SELECT {WORD_COLS} FROM words WHERE id = $1 AND enabled"
    ))
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

/// 在難度區間內隨機抽一字,排除本局已出過的;抽不到(題庫被出光)放寬排除重抽
pub async fn random_word(
    pool: &Pool<Postgres>,
    member_id: Option<i64>,
    language: &str,
    min_difficulty: i16,
    max_difficulty: i16,
    exclude_ids: &[i64],
) -> Result<Option<Word>, AppError> {
    // 加權隨機(Efraimidis–Spirakis):key = random()^(1/權重),取最大。
    // 會員「沒測過」(member_word_stats 無 row)權重 4、測過權重 1 → 對應指數 0.25 / 1.0。
    // 訪客 member_id 為 None,LEFT JOIN 全不命中 → 全部權重 4 → 退化成均勻隨機。
    let row: Option<Word> = sqlx::query_as(&format!(
        "SELECT {WORD_COLS} FROM words w
         LEFT JOIN member_word_stats s ON s.word_id = w.id AND s.member_id = $1
         WHERE w.enabled AND w.language = $2
           AND w.difficulty BETWEEN $3 AND $4 AND NOT (w.id = ANY($5))
         ORDER BY power(random(), CASE WHEN s.word_id IS NULL THEN 0.25 ELSE 1.0 END) DESC
         LIMIT 1"
    ))
    .bind(member_id)
    .bind(language)
    .bind(min_difficulty)
    .bind(max_difficulty)
    .bind(exclude_ids)
    .fetch_optional(pool)
    .await?;

    if row.is_some() {
        return Ok(row);
    }

    // 回退:整個難度區間都被本局出光,放寬本局已出過的排除
    let row = sqlx::query_as(&format!(
        "SELECT {WORD_COLS} FROM words
         WHERE enabled AND language = $1 AND difficulty BETWEEN $2 AND $3
         ORDER BY random() LIMIT 1"
    ))
    .bind(language)
    .bind(min_difficulty)
    .bind(max_difficulty)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

/// 該語言題庫的難度上下界(開局查一次,窗口 clamp 用);題庫為空回 None
pub async fn difficulty_bounds(
    pool: &Pool<Postgres>,
    language: &str,
) -> Result<Option<(i16, i16)>, AppError> {
    let (min, max): (Option<i16>, Option<i16>) = sqlx::query_as(
        "SELECT MIN(difficulty), MAX(difficulty) FROM words WHERE language = $1 AND enabled",
    )
    .bind(language)
    .fetch_one(pool)
    .await?;
    Ok(min.zip(max))
}

/// 抽 3 個干擾選項:鄰近難度、排除正解字、排除同釋義,**同詞性優先**
/// (詞性不同的選項一眼就能刪:問動詞時混進「…的」形容詞、名詞)
pub async fn distractor_meanings(
    pool: &Pool<Postgres>,
    word_id: i64,
    language: &str,
    difficulty: i16,
    meaning_zh: &str,
    part_of_speech: &str,
) -> Result<Vec<String>, AppError> {
    // language 必濾:跨語言會撞同義釋義(en "eat" 的「吃」對上 ja 食べる)
    let rows: Vec<(String,)> = sqlx::query_as(
        "SELECT meaning_zh FROM words
         WHERE enabled AND language = $5 AND id <> $1 AND meaning_zh <> $2
           AND difficulty BETWEEN $3 AND $4
         ORDER BY (part_of_speech = $6) DESC, random() LIMIT 3",
    )
    .bind(word_id)
    .bind(meaning_zh)
    .bind((difficulty - 1).max(1))
    .bind((difficulty + 1).min(5))
    .bind(language)
    .bind(part_of_speech)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|(m,)| m).collect())
}

/// 反向選擇題(看意思選字)的干擾字候選:拼法相近——長度 ±2、開頭 2 字或結尾 3 字相同、
/// 難度 ±2(太冷僻的字當干擾項反而好刪)。排序與意思重疊的過濾在 service 端做(編輯距離)
pub async fn reverse_candidates(
    pool: &Pool<Postgres>,
    language: &str,
    word: &Word,
) -> Result<Vec<Word>, AppError> {
    let rows = sqlx::query_as(&format!(
        "SELECT {WORD_COLS} FROM words
         WHERE enabled AND language = $1 AND id <> $2 AND lower(word) <> lower($3)
           AND char_length(word) BETWEEN char_length($3) - 2 AND char_length($3) + 2
           AND (left(lower(word), 2) = left(lower($3), 2) OR right(lower(word), 3) = right(lower($3), 3))
           AND difficulty BETWEEN $4 - 2 AND $4 + 2
         LIMIT 300"
    ))
    .bind(language)
    .bind(word.id)
    .bind(&word.word)
    .bind(word.difficulty)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// 反向選擇題補位用:拼法相近的不夠時,隨機抽鄰近難度的字,同詞性優先
pub async fn reverse_fillers(
    pool: &Pool<Postgres>,
    language: &str,
    word: &Word,
) -> Result<Vec<Word>, AppError> {
    let rows = sqlx::query_as(&format!(
        "SELECT {WORD_COLS} FROM words
         WHERE enabled AND language = $1 AND id <> $2 AND lower(word) <> lower($3)
           AND difficulty BETWEEN $4 - 1 AND $4 + 1
         ORDER BY (part_of_speech = $5) DESC, random() LIMIT 20"
    ))
    .bind(language)
    .bind(word.id)
    .bind(&word.word)
    .bind(word.difficulty)
    .bind(&word.part_of_speech)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// 讀音題的真讀音干擾項(日文限定):假名數 ±1、純平假名(片假名外來語一眼就刪)、
/// 對得上題面看得到的前後綴假名、**同首字優先**;排除 `exclude`(正解的全部合法讀音 + 已選的假讀音)
pub async fn similar_readings(
    pool: &Pool<Postgres>,
    word_id: i64,
    prefix: &str,
    suffix: &str,
    exclude: &[String],
    limit: i64,
    reading: &str,
) -> Result<Vec<String>, AppError> {
    let rows: Vec<(String,)> = sqlx::query_as(
        "SELECT reading FROM (
             SELECT DISTINCT reading FROM words
             WHERE enabled AND language = 'ja' AND id <> $1 AND reading ~ '^[ぁ-ゖ]+$'
               AND char_length(reading) BETWEEN char_length($6) - 1 AND char_length($6) + 1
               AND starts_with(reading, $2) AND right(reading, char_length($3)) = $3
               AND NOT (reading = ANY($4))
         ) t ORDER BY (left(reading, 1) = left($6, 1)) DESC, random() LIMIT $5",
    )
    .bind(word_id)
    .bind(prefix)
    .bind(suffix)
    .bind(exclude)
    .bind(limit)
    .bind(reading)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|(r,)| r).collect())
}
