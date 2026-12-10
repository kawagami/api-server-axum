// 單字闖關(/member/vocab;英文 en / 日文 ja 共用一套對局 API)

// reading:日文限定,看漢字選讀音;reverse:英文限定,看中文意思選英文字(兩者都四選一,用 choice_index 作答)
export type VocabQuestionKind = 'choice' | 'spelling' | 'reading' | 'reverse';

// daily:每日挑戰(全站當天同一組 20 題,會員一天一次)
export type VocabRunMode = 'survival' | 'timed' | 'timed_survival' | 'review' | 'daily';

export type VocabLanguage = 'en' | 'ja';

export interface VocabQuestion {
    number: number; // 第幾題,1 起算
    kind: VocabQuestionKind;
    difficulty: number;
    // choice:單字選中文釋義;reading:漢字選讀音(options 是假名);reverse:meaning_zh 選英文字
    word?: string;
    part_of_speech?: string;
    options?: string[];
    // spelling:中文釋義 + 挖空例句拼單字
    // 日文語意:hint_first_letter = 首假名、hint_length = 假名拍數、無挖空例句
    meaning_zh?: string;
    sentence_masked?: string;
    hint_first_letter?: string;
    hint_length?: number;
    revenge?: boolean; // 本局答錯過、回頭再考的字(答對有加成)
}

export interface VocabStartRun {
    run_id: string;
    mode: VocabRunMode;
    language: VocabLanguage;
    lives: number;
    total?: number; // 複習模式的本局題數
    remaining_secs?: number; // 限時模式的剩餘秒數
    items: number; // 持有道具數(只有生存 / 限時 / 限時生存有)
    question: VocabQuestion;
}

export interface VocabRunResult {
    answered_count: number;
    correct_count: number;
    max_combo: number;
    exp_gained: number;
    total_exp: number;
    level: number;
    leveled_up: boolean;
    new_best: boolean;
    graduated?: number; // 複習模式:本局畢業(答對追上答錯)的字數
}

/// 錯題本排序(後端 MistakeSort)
export type VocabMistakeSort = 'wrong' | 'recent' | 'difficulty' | 'word';

/// GET /member/vocab/mistakes 一頁;total 跟著搜尋條件走,reviewable 一律是全部未掌握字數
// `{ data, total }` 與 PaginatedResponse 同形，另多 reviewable
export interface VocabMistakesPage {
    data: VocabMistake[];
    total: number;
    reviewable: number;
}

export interface VocabMistake {
    word: string;
    part_of_speech: string;
    meaning_zh: string;
    reading?: string; // 日文讀音;英文無
    difficulty: number;
    wrong_count: number;
    correct_count: number;
    last_seen_at: string;
}

export interface VocabAnswer {
    correct: boolean;
    correct_choice_index?: number;
    correct_text?: string;
    reading?: string; // 該題讀音(日文局答後回饋)
    meaning_zh?: string; // 答後回饋的中文意思
    word?: string; // 答後回饋的單字表記(本局錯字回顧以它為鍵)
    gained_exp: number; // 已含 speed_bonus / revenge_bonus
    speed_bonus: number;
    revenge_bonus: number;
    items: number;
    lives: number;
    combo: number;
    answered: number;
    correct_count: number;
    run_exp: number;
    finished: boolean;
    question?: VocabQuestion;
    result?: VocabRunResult;
}

export interface VocabBestRun {
    mode: VocabRunMode;
    correct_count: number;
    max_combo: number;
    exp_gained: number;
}

export interface VocabMe {
    exp: number;
    level: number;
    level_exp: number;      // 本級起點累積 exp
    next_level_exp: number; // 升下一級所需累積 exp
    bests: VocabBestRun[];  // 各計分模式的最佳紀錄
    total_runs: number;
    words_learned: number;
    streak_days: number;  // 連續遊玩天數(台北時間)
    played_today: boolean; // 今天是否已玩過
}

// 排行榜週期(台北時間;weekly = 本週一起、monthly = 本月 1 日起、all = 總榜)
export type VocabLeaderboardPeriod = 'weekly' | 'monthly' | 'all';

export interface VocabLeaderboardRow {
    rank: number;
    name: string;
    avatar_url: string | null;
    exp: number;
    runs: number;
}

export interface VocabLeaderboard {
    top: VocabLeaderboardRow[];
    me?: { rank: number; exp: number }; // 登入且該週期有紀錄才有
}

export interface VocabAnswerInput {
    choice_index?: number;
    text?: string;
}

// ---------- 後台題庫管理(/admin/vocab) ----------

export interface AdminVocabWord {
    id: number;
    language: VocabLanguage;
    word: string;
    reading: string | null;
    accepted_readings: string[] | null;
    part_of_speech: string;
    meaning_zh: string;
    example_sentence: string;
    difficulty: number;
    enabled: boolean;
    wrong_total: number;
    correct_total: number;
}

/** 全欄位覆寫;表記與語言不可改 */
export interface UpdateVocabWordInput {
    reading: string | null;
    accepted_readings: string[] | null;
    part_of_speech: string;
    meaning_zh: string;
    example_sentence: string;
    difficulty: number;
    enabled: boolean;
}

/** 道具:刪去兩個錯誤選項 / 跳過這題 */
export type VocabAssistKind = 'fifty' | 'skip';

export interface VocabAssist {
    items: number;
    removed?: number[]; // fifty:被刪去的選項 index
    question?: VocabQuestion; // skip:換上的新題
}

export interface VocabDailyRow {
    rank: number;
    name: string;
    avatar_url: string | null;
    correct_count: number;
    max_combo: number;
    duration_secs: number;
}

/** GET /member/vocab/daily:今天的每日挑戰榜 */
export interface VocabDaily {
    date: string; // 台北日期 YYYY-MM-DD
    total: number;
    top: VocabDailyRow[];
    me?: Omit<VocabDailyRow, 'name' | 'avatar_url'>;
    played: boolean; // 會員今天已開過局(訪客恆 false,由 localStorage 判斷)
}
