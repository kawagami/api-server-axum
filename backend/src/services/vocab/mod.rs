//! 單字闖關（生存 / 限時 / 限時生存 / 複習 / 每日挑戰，除複習外訪客也能玩）的業務邏輯，依關注點拆成六塊：
//! - `engine`：純函式（等級曲線、經驗值、難度窗口、題型、速度加成、道具、每日種子、例句挖空、限時、週期起點、連續天數）
//! - `question`：出題（抽字、干擾項、複習池）
//! - `run`：對局生命週期（開局、Redis 存取、結算、提早結束）
//! - `answer`：答題判定與續局
//! - `stats`：錯題本、週期排行榜、個人統計
//! - `admin`：後台題庫管理
//!
//! 進行中對局存 Redis、正解只在 server 端；見 ARCHITECTURE.md「單字闖關」。

mod admin;
mod answer;
mod engine;
mod question;
mod run;
mod stats;

pub use admin::*;
pub use answer::*;
pub use run::*;
pub use stats::*;
