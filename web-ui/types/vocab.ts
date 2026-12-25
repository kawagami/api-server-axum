// 單字闖關（/vocab；英文 en / 日文 ja 共用一套對局 API）
export type { AnswerRequest as VocabAnswerInput } from './generated/AnswerRequest';
export type { AnswerResponse as VocabAnswer } from './generated/AnswerResponse';
export type { AssistKind as VocabAssistKind } from './generated/AssistKind';
export type { AssistResponse as VocabAssist } from './generated/AssistResponse';
export type { BestRun as VocabBestRun } from './generated/BestRun';
export type { DailyResponse as VocabDaily } from './generated/DailyResponse';
export type { DailyRow as VocabDailyRow } from './generated/DailyRow';
export type { Language as VocabLanguage } from './generated/Language';
export type { LeaderboardPeriod as VocabLeaderboardPeriod } from './generated/LeaderboardPeriod';
export type { LeaderboardResponse as VocabLeaderboard } from './generated/LeaderboardResponse';
export type { LeaderboardRow as VocabLeaderboardRow } from './generated/LeaderboardRow';
export type { MistakeEntry as VocabMistake } from './generated/MistakeEntry';
export type { MistakeSort as VocabMistakeSort } from './generated/MistakeSort';
export type { MistakesResponse as VocabMistakesPage } from './generated/MistakesResponse';
export type { QuestionDto as VocabQuestion } from './generated/QuestionDto';
export type { QuestionKind as VocabQuestionKind } from './generated/QuestionKind';
export type { RunMode as VocabRunMode } from './generated/RunMode';
export type { RunResult as VocabRunResult } from './generated/RunResult';
export type { StartRunResponse as VocabStartRun } from './generated/StartRunResponse';
export type { VocabMe } from './generated/VocabMe';

// 後台題庫管理（/admin/vocab）
export type { AdminWord as AdminVocabWord } from './generated/AdminWord';
export type { UpdateWordRequest as UpdateVocabWordInput } from './generated/UpdateWordRequest';
