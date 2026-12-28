//! `/changelog` 的資料：GitHub 公開的 commit 紀錄，快取一小時。回傳形狀對齊 `web-ui/libs/changelog.ts` 的 `ChangelogEntry`。

use crate::{App, Shared};
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::Json;
use regex::Regex;
use serde_json::{json, Value};
use std::sync::LazyLock;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

pub const DEFAULT_REPO: &str = "kawagami/api-server-axum";
const TTL: Duration = Duration::from_secs(3600);
/// 失敗後隔多久再試：GitHub 掛掉時不要每個訪客都等一次逾時
const RETRY: Duration = Duration::from_secs(60);
const MAX_ENTRIES: usize = 40;
/// 只列使用者看得出差別的類型
const TYPES: [&str; 5] = ["feat", "fix", "perf", "refactor", "security"];

static SUBJECT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([a-z]+)(?:\(([^)]*)\))?(!)?:\s*(.+)$").unwrap());

#[derive(Default)]
pub struct Cached(Mutex<Option<(Instant, Value)>>);

fn parse(commit: &Value) -> Option<Value> {
    let c = &commit["commit"];
    let m = SUBJECT.captures(c["message"].as_str()?.lines().next()?.trim())?;
    let scope = m.get(2).map(|s| s.as_str()).filter(|s| !s.is_empty());
    if !TYPES.contains(&&m[1]) || scope == Some("deps") {
        return None;
    }
    let mut entry = json!({
        "sha": commit["sha"].as_str()?.get(..7)?,
        "url": commit["html_url"].as_str()?,
        "date": c["author"]["date"].as_str().or(c["committer"]["date"].as_str())?,
        "type": &m[1],
        "subject": &m[4],
        "breaking": m.get(3).is_some(),
    });
    if let Some(s) = scope {
        entry["scope"] = s.into();
    }
    Some(entry)
}

async fn fetch(app: &App, repo: &str) -> Result<Value, reqwest::Error> {
    let commits: Vec<Value> = app
        .api
        .http
        .get(format!("https://api.github.com/repos/{repo}/commits?per_page=100"))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header("User-Agent", "kawa-homes-changelog")
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(commits.iter().filter_map(parse).take(MAX_ENTRIES).collect())
}

pub async fn changelog(State(app): Shared) -> Response {
    let Some(repo) = &app.github_repo else {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    };
    // 抓的時候一直鎖著：同時進來的人共用同一次結果
    let mut cached = app.changelog.0.lock().await;
    if cached.as_ref().is_none_or(|(until, _)| *until < Instant::now()) {
        *cached = Some(match fetch(&app, repo).await {
            Ok(v) => (Instant::now() + TTL, v),
            Err(e) => {
                eprintln!("upstream error: GitHub: {e}");
                let old = cached.take().map_or_else(|| json!([]), |(_, v)| v);
                (Instant::now() + RETRY, old)
            }
        });
    }
    Json(cached.as_ref().map(|(_, v)| v.clone())).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_visible_changes_only() {
        let commit = |m: &str| json!({ "sha": "0123456789", "html_url": "u", "commit": { "message": m, "author": { "date": "2026-01-01T00:00:00Z" } } });
        let e = parse(&commit("feat(games)!: 新增數獨\n\n內文")).unwrap();
        assert_eq!(
            (e["type"].as_str(), e["scope"].as_str(), e["subject"].as_str()),
            (Some("feat"), Some("games"), Some("新增數獨"))
        );
        assert_eq!((e["breaking"].as_bool(), e["sha"].as_str()), (Some(true), Some("0123456")));
        for hidden in ["chore: x", "fix(deps): bump", "Merge branch 'x'", ""] {
            assert!(parse(&commit(hidden)).is_none(), "{hidden}");
        }
    }
}
