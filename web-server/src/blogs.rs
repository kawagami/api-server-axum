//! 部落格的路由：抓資料、決定轉址或 404，畫面在 `page.rs`。

use crate::api::{self, Error, Filter, List};
use crate::i18n::Locale;
use crate::page::{self, Page};
use crate::pages::{public, Content, Visit};
use crate::{is_uuid, App, Shared};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Redirect, Response};
use maud::html;
use serde::Deserialize;

/// 對齊 backend 的搜尋字數上限；標籤與作者也用這個擋太長的輸入
const MAX_TEXT: usize = 100;

#[derive(Deserialize, Default)]
pub struct ListQuery {
    page: Option<String>,
    tag: Option<String>,
    q: Option<String>,
    sort: Option<String>,
}

fn text(raw: Option<String>) -> Option<String> {
    raw.map(|t| t.trim().chars().take(MAX_TEXT).collect::<String>())
        .filter(|t| !t.is_empty())
}

impl App {
    async fn blog_page(&self, headers: &HeaderMap, visit: &Visit, status: StatusCode, (head, body): Page) -> Response {
        let ok = status == StatusCode::OK;
        let body = html! { div data-page { (body) } }.into_string();
        self.public_page(
            headers,
            visit,
            Content {
                head,
                body: &body,
                status,
                index: ok,
            },
            false,
        )
        .await
    }

    async fn blog_error(&self, headers: &HeaderMap, visit: &Visit, e: Error) -> Response {
        match e {
            Error::NotFound => self.not_found(headers, visit).await,
            Error::Upstream(msg) => {
                eprintln!("upstream error: {msg}");
                self.blog_page(headers, visit, StatusCode::BAD_GATEWAY, page::error(visit.locale))
                    .await
            }
        }
    }
}

pub async fn article(
    State(app): Shared,
    Path((locale, id)): Path<(String, String)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let Some(locale) = Locale::parse(&locale) else {
        return public(State(app), method, uri, headers).await;
    };
    let visit = match app.enter(locale, "/blogs", &uri, &headers).await {
        Ok(v) => v,
        Err(res) => return res,
    };
    if !is_uuid(&id) {
        return app.not_found(&headers, &visit).await;
    }
    let (blog, tags) = tokio::join!(app.api.blog(&id, locale.code()), app.api.tags());
    match blog {
        Ok(b) => {
            // 標籤名稱抓不到就顯示代號，不讓整篇開不了
            let page = page::article(&b, &id, locale, &tags.unwrap_or_default(), visit.member.id.is_some());
            app.blog_page(&headers, &visit, StatusCode::OK, page).await
        }
        Err(e) => app.blog_error(&headers, &visit, e).await,
    }
}

pub async fn list(
    state: Shared,
    Path(locale): Path<String>,
    q: Query<ListQuery>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    show_list(state, locale, None, q.0, method, uri, headers).await
}

pub async fn author(
    state: Shared,
    Path((locale, name)): Path<(String, String)>,
    q: Query<ListQuery>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    show_list(state, locale, Some(name), q.0, method, uri, headers).await
}

async fn show_list(
    State(app): Shared,
    locale: String,
    author: Option<String>,
    q: ListQuery,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let Some(locale) = Locale::parse(&locale) else {
        return public(State(app), method, uri, headers).await;
    };
    let visit = match app.enter(locale, "/blogs", &uri, &headers).await {
        Ok(v) => v,
        Err(res) => return res,
    };
    if author.as_ref().is_some_and(|a| a.chars().count() > MAX_TEXT) {
        return app.not_found(&headers, &visit).await;
    }
    let mut filter = Filter {
        page: q
            .page
            .and_then(|p| p.parse().ok())
            .filter(|p| (1..=10_000).contains(p))
            .unwrap_or(1),
        tag: text(q.tag),
        q: text(q.q),
        sort: q.sort.filter(|s| s == "oldest"),
        author,
    };
    let (tags, counts) = tokio::join!(app.api.tags(), app.api.tag_counts(filter.author.as_deref()));
    let (tags, counts) = match (tags, counts) {
        (Ok(t), Ok(c)) => (t, c),
        (Err(e), _) | (_, Err(e)) => return app.blog_error(&headers, &visit, e).await,
    };
    // 一篇都沒有的作者：網址是亂打的
    if filter.author.is_some() && counts.total == 0 {
        return app.not_found(&headers, &visit).await;
    }
    let known = match &filter.tag {
        None => true,
        Some(raw) => match page::find_tag(raw, &tags) {
            Some(slug) if slug != raw => {
                filter.tag = Some(slug.to_string());
                return Redirect::temporary(&page::list_href(locale, &filter)).into_response();
            }
            found => found.is_some(),
        },
    };
    let found = if known {
        app.api.list(locale.code(), &filter).await
    } else {
        Ok(List {
            data: Vec::new(),
            total: 0,
        })
    };
    match found {
        // 頁碼超過總頁數：轉到最後一頁
        Ok(l) if l.data.is_empty() && l.total > 0 => {
            filter.page = l.total.div_ceil(api::PER_PAGE);
            Redirect::temporary(&page::list_href(locale, &filter)).into_response()
        }
        Ok(l) => {
            app.blog_page(&headers, &visit, StatusCode::OK, page::list(&l, &counts, &tags, &filter, locale))
                .await
        }
        Err(e) => app.blog_error(&headers, &visit, e).await,
    }
}
