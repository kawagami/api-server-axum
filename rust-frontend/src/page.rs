//! 部落格的 HTML（內容部分；導覽列與頁尾由 `pages.rs` 套上）。
//! 需要互動的幾塊放 `data-island`，React 接手後換成元件（`web/blog.tsx`），裡面的 HTML 是沒有 JavaScript 時用的。

use crate::api::{Blog, Filter, List, ListItem, Tag, TagCount, TagCounts, PER_PAGE};
use crate::i18n::Locale;
use crate::image::srcset;
use crate::markdown::{self, Heading};
use chrono::{DateTime, FixedOffset, NaiveDate};
use maud::{html, Html};
use serde_json::{json, Value};
use std::collections::HashSet;

const SITE_NAME: &str = "Kawa's Homes";
/// 標準網址與分享資訊用
pub const MAIN_SITE: &str = "https://kawa.homes";
const COLLAPSED_TAGS: usize = 15;
const PHOTO_POST_MIN_IMAGES: usize = 3;

struct Meta<'a> {
    locale: Locale,
    title: &'a str,
    description: &'a str,
    /// 語系之後的路徑，開頭有 `/`
    path: &'a str,
    kind: &'a str,
    image: &'a str,
    /// 有內容的語系，原文在最前
    available: Vec<&'a str>,
}

/// `<head>` 與內容
pub type Page = (Html, Html);

fn taipei(iso: &str) -> Option<NaiveDate> {
    let tz = FixedOffset::east_opt(8 * 3600)?;
    Some(DateTime::parse_from_rfc3339(iso).ok()?.with_timezone(&tz).date_naive())
}

fn format_day(d: NaiveDate, locale: Locale) -> String {
    d.format(if locale == Locale::En { "%m/%d/%Y" } else { "%Y/%m/%d" }).to_string()
}

pub fn tag_name<'a>(slug: &'a str, tags: &'a [Tag], locale: &str) -> &'a str {
    let label = |t: &'a Tag, l: &str| t.labels.get(l).and_then(|v| v.as_deref());
    tags.iter()
        .find(|t| t.slug == slug)
        .and_then(|t| label(t, locale).or_else(|| label(t, "zh-TW")))
        .unwrap_or(slug)
}

fn icon(paths: &'static str, size: u32) -> Html {
    html! {
        svg width=(size) height=(size) viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" { (Html::from_already_escaped_const(paths)) }
    }
}
const CLOCK: &str = r#"<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>"#;
const IMAGES: &str = r#"<path d="m22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16"/><path d="M4 8a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2"/><circle cx="13" cy="7" r="1"/><rect x="8" y="2" width="14" height="14" rx="2"/>"#;
const ARROW: &str = r#"<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>"#;
const LEFT: &str = r#"<path d="m15 18-6-6 6-6"/>"#;
const RIGHT: &str = r#"<path d="m9 18 6-6-6-6"/>"#;

fn head(m: &Meta) -> Html {
    let l = m.locale.code();
    let original = m.available.first().copied().unwrap_or("zh-TW");
    let url = |lang: &str| format!("{MAIN_SITE}/{lang}{}", m.path);
    let canonical = url(if m.available.contains(&l) { l } else { original });
    html! {
        title { (m.title) "｜" (SITE_NAME) }
        meta name="description" content=(m.description);
        link rel="canonical" href=(canonical);
        @for lang in &m.available { link rel="alternate" hreflang=(lang) href=(url(lang)); }
        link rel="alternate" hreflang="x-default" href=(url(original));
        meta property="og:type" content=(m.kind);
        meta property="og:title" content=(m.title);
        meta property="og:description" content=(m.description);
        meta property="og:url" content=(canonical);
        meta property="og:image" content=(m.image);
        meta name="twitter:card" content="summary_large_image";
        meta name="twitter:title" content=(m.title);
        meta name="twitter:description" content=(m.description);
        meta name="twitter:image" content=(m.image);
    }
}

/// `contents`：外層不佔位置，排版與直接放元件時相同
fn island(name: &str, props: &Value, fallback: Html) -> Html {
    html! { div data-island=(name) data-props=(props.to_string()) class="contents" { (fallback) } }
}

/// 封面縮圖。裝飾用：標題就在旁邊，alt 留空免得螢幕閱讀器重複念
fn cover(b: &ListItem, sizes: &str, class: &str) -> Html {
    html! {
        @if let Some(c) = &b.cover {
            img src=(c.url) srcset=[srcset(&c.url, c.width)] sizes=(sizes) alt="" width=(c.width) height=(c.height) loading="lazy" decoding="async"
                style={ "object-fit:cover;" (c.blur_data_url.as_deref().and_then(markdown::blur_background).unwrap_or_default()) } class=(class);
        }
    }
}

fn toc_list(headings: &[Heading]) -> Html {
    html! {
        ul class="space-y-1.5 border-l border-neutral-200 dark:border-neutral-700" {
            @for h in headings {
                li style=(format!("padding-left:{}rem", f32::from(h.level.saturating_sub(2)) * 0.75 + 0.75)) {
                    a href={ "#" (h.slug) } class="block py-0.5 text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-400 transition-colors" { (h.text) }
                }
            }
        }
    }
}

pub fn article(b: &Blog, id: &str, locale: Locale, tags: &[Tag], is_member: bool) -> Page {
    let ns = "BlogArticle";
    let l = locale.code();
    let toc_label = locale.t(ns, "toc");
    let rendered = markdown::render(
        &b.markdown,
        &b.images,
        |alt| locale.tf(ns, "zoomImage", &[("alt", alt)]),
        |toc| {
            html! {
                @if toc.len() >= 2 {
                    details class="not-prose lg:hidden my-6 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-neutral-800/60 px-4 py-2 text-sm" {
                        summary class="cursor-pointer py-1 font-semibold text-neutral-600 dark:text-neutral-300" { (toc_label) }
                        nav aria-label=(toc_label) class="mt-2 mb-1" { (toc_list(toc)) }
                    }
                }
            }
        },
    );
    let title = b.title.as_deref().unwrap_or_else(|| locale.t(ns, "untitled"));
    let description = markdown::excerpt(&b.markdown);
    let path = format!("/blogs/{id}");
    let image = markdown::first_image(&b.markdown).map_or_else(|| format!("{MAIN_SITE}/opengraph-image"), str::to_string);
    let content_locale = Locale::parse(&b.locale).unwrap_or(Locale::Zh);
    let names: Vec<_> = b.tags.iter().map(|t| tag_name(t, tags, &b.locale)).collect();
    let ld = json!({
        "@context": "https://schema.org", "@type": "BlogPosting",
        "headline": title, "description": description,
        "datePublished": b.created_at, "dateModified": b.updated_at,
        "inLanguage": b.locale, "keywords": names.join(", "),
        "author": { "@type": "Person", "name": "Kawa" },
    });
    // `<` 必須 escape，否則文章標題裡的 `</script>` 能跳出這個元素
    let ld = ld.to_string().replace('<', "\\u003c");
    let created = taipei(&b.created_at);
    let updated = taipei(&b.updated_at).filter(|u| Some(*u) != created);
    let minutes = markdown::reading_minutes(&b.markdown);
    let photos = markdown::count_images(&b.markdown);

    let body = html! {
        div class="mx-auto w-full max-w-5xl px-4 py-6 sm:py-8" {
            div class="flex gap-8" {
                div class="max-w-prose min-w-0 flex-1" {
                    @if content_locale != locale {
                        p role="note" class="mb-4 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-neutral-800/60 px-4 py-3 text-sm text-neutral-600 dark:text-neutral-300" {
                            (locale.tf(ns, "notTranslated", &[("language", locale.name_of(content_locale))]))
                        }
                    }
                    article lang=(b.locale) class="prose prose-stone dark:prose-invert prose-code:before:content-none prose-code:after:content-none max-w-prose [&_:is(h1,h2,h3,h4,h5,h6)]:scroll-mt-16.5 [&_.footnotes]:mt-12 [&_.footnotes]:border-t [&_.footnotes]:border-neutral-200 dark:[&_.footnotes]:border-neutral-700 [&_.footnotes]:text-sm" {
                        div class="not-prose mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-neutral-500 dark:text-neutral-400" {
                            @if let Some(d) = created { time datetime=(b.created_at) { (format_day(d, locale)) } }
                            @if let Some(d) = updated { span { (locale.t(ns, "updated")) " " time datetime=(b.updated_at) { (format_day(d, locale)) } } }
                            @for slug in &b.tags {
                                a href={ "/" (l) "/blogs?tag=" (slug) } class="rounded-sm bg-primary-100 px-2.5 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-200 dark:bg-primary-900 dark:text-primary-300 dark:hover:bg-primary-800" { (tag_name(slug, tags, l)) }
                            }
                            @if let Some(m) = minutes {
                                span class="inline-flex items-center gap-1" { (icon(CLOCK, 14)) (locale.tf(ns, "readingTime", &[("minutes", &m.to_string())])) }
                            } @else if photos >= PHOTO_POST_MIN_IMAGES {
                                span class="inline-flex items-center gap-1" { (icon(IMAGES, 14)) (locale.tf(ns, "photos", &[("count", &photos.to_string())])) }
                            }
                        }
                        (markdown::raw(rendered.html))
                    }
                }
                @if !rendered.toc.is_empty() {
                    aside class="hidden lg:block w-56 shrink-0 self-start sticky top-16.5 max-h-[calc(100svh-(--spacing(20.5)))] overflow-y-auto" {
                        nav aria-label=(toc_label) class="text-sm" {
                            p class="font-semibold text-neutral-500 dark:text-neutral-400 mb-2" { (toc_label) }
                            (toc_list(&rendered.toc))
                        }
                    }
                }
            }
            @if b.prev.is_some() || b.next.is_some() { nav aria-label=(locale.t(ns, "postNav")) class="max-w-prose mt-12 border-t border-neutral-200 dark:border-neutral-700 pt-6" {
                div class="grid gap-3 sm:grid-cols-2" {
                    @for (n, rel, key, align) in [(&b.prev, "prev", "prevPost", ""), (&b.next, "next", "nextPost", " items-end text-right")] {
                        @if let Some(n) = n {
                            a href={ "/" (l) "/blogs/" (n.id) } rel=(rel) class={ "group flex flex-col gap-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-neutral-800/60 p-4 hover:border-primary-500 dark:hover:border-primary-400 transition-colors" (align) } {
                                span class="inline-flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400" {
                                    @if rel == "prev" { (icon(LEFT, 14)) }
                                    (locale.t(ns, key))
                                    @if rel == "next" { (icon(RIGHT, 14)) }
                                }
                                span class="font-semibold text-neutral-800 dark:text-neutral-100 line-clamp-2 group-hover:text-primary-700 dark:group-hover:text-primary-300" { (n.title.as_deref().unwrap_or_else(|| locale.t(ns, "untitled"))) }
                            }
                        } @else { div class="hidden sm:block" {} }
                    }
                }
                p class="mt-4 text-center" {
                    a href={ "/" (l) "/blogs" } class="inline-block py-1 text-sm font-semibold text-primary-700 dark:text-primary-300 hover:underline" { (locale.t(ns, "backToList")) }
                }
            } }
            div class="max-w-prose" { (island("comments", &json!({ "blogId": id, "isMember": is_member }), html! {})) }
        }
    };
    let head = html! {
        (head(&Meta {
            locale,
            title,
            description: &description,
            path: &path,
            kind: "article",
            image: &image,
            available: b.locales.iter().map(String::as_str).collect(),
        }))
        meta property="article:published_time" content=(b.created_at);
        meta property="article:modified_time" content=(b.updated_at);
        script type="application/ld+json" { (Html::from_already_escaped(ld)) }
    };
    (head, body)
}

fn card(b: &ListItem, locale: Locale, tags: &[Tag], show_author: bool) -> Html {
    let l = locale.code();
    let ns = "BlogListCard";
    let created = taipei(&b.created_at);
    let updated = taipei(&b.updated_at).filter(|u| Some(*u) != created);
    html! {
        article class="relative flex gap-4 p-5 bg-white dark:bg-neutral-800 shadow-md rounded-xl hover:shadow-lg hover:scale-[1.01] transition-all duration-300 has-[.card-link:focus-visible]:ring-2 has-[.card-link:focus-visible]:ring-primary-500" {
            div class="min-w-0 flex-1" {
                h2 class="text-lg font-semibold text-neutral-800 dark:text-neutral-100 mb-2 line-clamp-2" {
                    a href={ "/" (l) "/blogs/" (b.id) } class="card-link focus-visible:outline-none after:absolute after:inset-0 after:rounded-xl" { (b.title.as_deref().unwrap_or_else(|| locale.t("BlogList", "untitled"))) }
                }
                @if !b.excerpt.is_empty() {
                    p class="text-sm text-neutral-600 dark:text-neutral-400 mb-3 line-clamp-2 leading-relaxed" { (b.excerpt) }
                } @else if b.image_count > 0 {
                    p class="flex items-center gap-1.5 text-sm text-neutral-600 dark:text-neutral-400 mb-3" { (icon(IMAGES, 15)) (locale.tf(ns, "photos", &[("count", &b.image_count.to_string())])) }
                }
                div class="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-neutral-500 dark:text-neutral-400" {
                    @if let Some(d) = created { time datetime=(b.created_at) { (format_day(d, locale)) } }
                    @if let Some(d) = updated { span { (locale.t(ns, "updated")) " " (format_day(d, locale)) } }
                    @for slug in &b.tags { span class="bg-primary-100 dark:bg-primary-900 text-primary-700 dark:text-primary-300 font-semibold px-2.5 py-0.5 rounded-sm" { (tag_name(slug, tags, l)) } }
                    @if let (true, Some(a)) = (show_author, &b.author_name) {
                        span { (locale.t(ns, "author")) ": " a href=(list_path(locale, Some(a))) class="relative z-10 -my-1.5 inline-block py-1.5 text-primary-700 dark:text-primary-300 hover:underline" { (a) } }
                    }
                }
            }
            (cover(b, "112px", "size-20 sm:size-28 shrink-0 self-center rounded-lg"))
        }
    }
}

/// 標籤列。`variant`：`bar` 手機橫條、`sidebar` 桌機側欄
fn tag_bar(counts: &TagCounts, f: &Filter, locale: Locale, tags: &[Tag], variant: &str) -> Html {
    let bar = variant == "bar";
    let selected = f.tag.as_deref();
    let named: Vec<_> = counts
        .tags
        .iter()
        .map(|t| json!({ "slug": t.tag, "name": tag_name(&t.tag, tags, locale.code()), "count": t.count }))
        .collect();
    let mut props = json!({ "tags": named, "selectedTag": selected, "variant": variant });
    if !bar {
        props["totalCount"] = counts.total.into();
    }
    let base = if bar {
        "text-xs font-semibold px-2.5 py-1 rounded whitespace-nowrap shrink-0 border"
    } else {
        "text-xs font-semibold px-2.5 py-1 rounded flex items-center justify-between gap-2 text-left"
    };
    let color = |on: bool| match (on, bar) {
        (true, true) => "border-primary-700 bg-primary-700 text-white",
        (true, false) => "bg-primary-700 text-white",
        (false, true) => "border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200",
        (false, false) => "text-neutral-700 dark:text-neutral-200",
    };
    let link = |tag: Option<&str>, name: &str, count: u32| {
        let on = selected == tag;
        let muted = if on { "" } else { " text-neutral-500 dark:text-neutral-400" };
        let to = Filter {
            page: 1,
            tag: tag.filter(|_| !on).map(str::to_string),
            ..f.clone()
        };
        html! {
            a href=(list_href(locale, &to)) aria-current=[on.then_some("true")] class={ (base) " " (color(on)) } {
                span class=[(!bar).then_some("truncate")] { (name) }
                @if !bar { span class={ "tabular-nums font-normal shrink-0" (muted) } { (count) } }
            }
        }
    };
    // 與 React 版的初始樣子一致，接手時不會跳動
    let shown = |(i, t): &(usize, &TagCount)| *i < COLLAPSED_TAGS || selected == Some(t.tag.as_str());
    let hidden = counts.tags.iter().enumerate().filter(|x| !shown(x)).count();
    let wrap = if bar {
        "flex gap-1.5 overflow-x-auto pb-1 pr-6 mask-[linear-gradient(to_right,black_calc(100%-2rem),transparent)]"
    } else {
        "sticky top-2 flex flex-col gap-1.5"
    };
    let html = html! {
        div class=(wrap) {
            (link(None, locale.t("BlogList", "all"), counts.total))
            @for (_, t) in counts.tags.iter().enumerate().filter(shown) { (link(Some(&t.tag), tag_name(&t.tag, tags, locale.code()), t.count)) }
            @if hidden > 0 {
                span class={ (base) " " (if bar { color(false) } else { "text-primary-700 dark:text-primary-300" }) } { (locale.tf("BlogList", "moreTags", &[("count", &hidden.to_string())])) }
            }
        }
    };
    island("tags", &props, html)
}

/// 文章列表或某位作者的列表
pub fn list_path(locale: Locale, author: Option<&str>) -> String {
    let mut url = reqwest::Url::parse("http://site.invalid").expect("固定字串");
    {
        let mut path = url.path_segments_mut().expect("固定字串");
        path.clear().push(locale.code()).push("blogs");
        if let Some(a) = author {
            path.push("author").push(a);
        }
    }
    url.path().to_string()
}

pub fn list_href(locale: Locale, f: &Filter) -> String {
    let mut query = reqwest::Url::parse("http://site.invalid").expect("固定字串");
    {
        let mut q = query.query_pairs_mut();
        for (k, v) in [("tag", &f.tag), ("q", &f.q), ("sort", &f.sort)] {
            if let Some(v) = v {
                q.append_pair(k, v);
            }
        }
        if f.page > 1 {
            q.append_pair("page", &f.page.to_string());
        }
    }
    let path = list_path(locale, f.author.as_deref());
    match query.query() {
        Some(q) if !q.is_empty() => format!("{path}?{q}"),
        _ => path,
    }
}

fn search_bar(f: &Filter, locale: Locale) -> Html {
    let ns = "BlogList";
    let label = locale.t(ns, "searchPlaceholder");
    let box_class = "rounded-lg border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 py-2 text-sm";
    let oldest = f.sort.is_some();
    let html = html! {
        form action=(list_path(locale, f.author.as_deref())) class="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center" {
            @if let Some(t) = &f.tag { input type="hidden" name="tag" value=(t); }
            input type="search" name="q" maxlength="100" value=(f.q.as_deref().unwrap_or_default()) placeholder=(label) aria-label=(label)
                class={ (box_class) " flex-1 min-w-0 pl-9 pr-9 text-neutral-800 dark:text-neutral-100 placeholder:text-neutral-400" };
            select name="sort" aria-label=(locale.t(ns, "sortLabel")) class={ (box_class) " px-3 text-neutral-700 dark:text-neutral-200" } {
                option value="newest" { (locale.t(ns, "sortNewest")) }
                option value="oldest" selected[oldest] { (locale.t(ns, "sortOldest")) }
            }
        }
    };
    island(
        "search",
        &json!({ "q": f.q.as_deref().unwrap_or_default(), "sort": f.sort.as_deref().unwrap_or_default() }),
        html,
    )
}

fn reset(f: &Filter, locale: Locale, props: &Value, class: &str) -> Html {
    let html = html! {
        a href=(list_path(locale, f.author.as_deref())) class={ (class) " text-sm font-semibold text-primary-700 dark:text-primary-300 hover:underline" } { (locale.t("BlogList", "clearFilters")) }
    };
    island("reset", props, html)
}

pub fn list(list: &List, counts: &TagCounts, tags: &[Tag], f: &Filter, locale: Locale) -> Page {
    let ns = "BlogList";
    let tag = f.tag.as_deref().map(|s| tag_name(s, tags, locale.code()));
    let author = f.author.as_deref();
    let title = match (author, tag) {
        (Some(a), _) => locale.tf(ns, "metaAuthorTitle", &[("author", a)]),
        (None, Some(n)) => locale.tf(ns, "metaTaggedTitle", &[("tag", n)]),
        (None, None) => locale.t(ns, "metaTitle").to_string(),
    };
    let count = list.total.to_string();
    let results = match (tag, f.q.as_deref()) {
        (Some(t), Some(q)) => Some(locale.tf(ns, "resultsBoth", &[("tag", t), ("q", q), ("count", &count)])),
        (Some(t), None) => Some(locale.tf(ns, "resultsTag", &[("tag", t), ("count", &count)])),
        (None, Some(q)) => Some(locale.tf(ns, "resultsSearch", &[("q", q), ("count", &count)])),
        (None, None) => None,
    };
    let pages = list.total.div_ceil(PER_PAGE);
    let authors: HashSet<_> = list.data.iter().filter_map(|b| b.author_name.as_deref()).collect();
    let show_author = author.is_none() && authors.len() > 1;
    let step = |page: u32, rel: &str, paths| {
        html! { a rel=(rel) href=(list_href(locale, &Filter { page, ..f.clone() })) aria-label=(locale.t("Pagination", rel)) class="p-1 rounded-sm text-neutral-500 dark:text-neutral-400" { (icon(paths, 20)) } }
    };
    let body = html! {
        div class="mx-auto w-full max-w-4xl px-4 py-6 sm:py-8 flex flex-col gap-4" {
            @if let Some(a) = author {
                h1 class="text-center text-lg font-semibold text-neutral-700 dark:text-neutral-200" { (locale.tf(ns, "authorHeading", &[("author", a)])) }
            } @else {
                h1 class="sr-only" { (locale.t(ns, "heading")) }
            }
            (search_bar(f, locale))
            div class="flex gap-6" {
                div class="flex-1 min-w-0 flex flex-col gap-4" {
                    @if !counts.tags.is_empty() { div class="sm:hidden" { (tag_bar(counts, f, locale, tags, "bar")) } }
                    @if let (Some(text), false) = (&results, list.data.is_empty()) {
                        div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-1" {
                            p role="status" class="text-sm text-neutral-600 dark:text-neutral-300" { (text) }
                            (reset(f, locale, &json!({ "className": "" }), ""))
                        }
                    }
                    @if list.data.is_empty() {
                        div class="text-center text-neutral-500 dark:text-neutral-400 py-16" {
                            p { (locale.t(ns, "empty")) }
                            @if results.is_some() { (reset(f, locale, &json!({}), "mt-3")) }
                        }
                    }
                    @for b in &list.data { (card(b, locale, tags, show_author)) }
                    @if pages > 1 {
                        (island("pagination", &json!({ "page": f.page, "totalPages": pages }), html! {
                            nav class="flex items-center justify-center gap-1.5 py-4 flex-wrap" {
                                @if f.page > 1 { (step(f.page - 1, "prev", LEFT)) }
                                span class="h-8 content-center text-sm tabular-nums" { (f.page) " / " (pages) }
                                @if f.page < pages { (step(f.page + 1, "next", RIGHT)) }
                            }
                        }))
                    }
                }
                aside class="hidden sm:block w-44 shrink-0 self-start sticky top-16.5 max-h-[calc(100svh-(--spacing(20.5)))] overflow-y-auto" { (tag_bar(counts, f, locale, tags, "sidebar")) }
            }
        }
    };
    let full = list_path(locale, author);
    let head = head(&Meta {
        locale,
        title: &title,
        description: locale.t(ns, "metaDescription"),
        path: &full[locale.code().len() + 1..],
        kind: "website",
        image: &format!("{MAIN_SITE}/opengraph-image"),
        available: Locale::ALL.map(Locale::code).to_vec(),
    });
    (head, body)
}

/// 首頁「最新文章」，與 `frontend/app/[locale]/(public)/latest-posts.tsx` 相同
pub fn latest_posts(posts: &[ListItem], tags: &[Tag], locale: Locale) -> Html {
    let (ns, l) = ("Home", locale.code());
    html! {
        @if !posts.is_empty() {
            section class="flex flex-col gap-4" {
                div class="flex items-baseline justify-between gap-3" {
                    h2 class="text-xl font-semibold text-neutral-800 dark:text-neutral-100" { (locale.t(ns, "latest.title")) }
                    a href=(list_path(locale, None)) class="group inline-flex items-center gap-1 text-sm text-primary-700 dark:text-primary-300 hover:underline underline-offset-4" { (locale.t(ns, "latest.viewAll")) (icon(ARROW, 14)) }
                }
                ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" {
                    @for (i, b) in posts.iter().enumerate() {
                        // 第 4 篇只在兩欄時補滿第二列
                        li class=(if i < 3 { "flex" } else { "hidden sm:flex lg:hidden" }) {
                            a href={ "/" (l) "/blogs/" (b.id) } class="group flex w-full flex-col gap-2 rounded-xl bg-white dark:bg-neutral-800 p-5 shadow-md hover:shadow-lg transition-shadow duration-300" {
                                div class="flex items-start gap-3" {
                                    div class="flex min-w-0 flex-1 flex-col gap-2" {
                                        h3 class="line-clamp-2 font-semibold text-neutral-800 dark:text-neutral-100 group-hover:text-primary-700 dark:group-hover:text-primary-300 transition-colors" { (b.title.as_deref().unwrap_or_else(|| locale.t(ns, "latest.untitled"))) }
                                        @if !b.excerpt.is_empty() {
                                            p class="line-clamp-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400" { (b.excerpt) }
                                        } @else if b.image_count > 0 {
                                            p class="flex items-center gap-1.5 text-sm text-neutral-600 dark:text-neutral-400" { (icon(IMAGES, 15)) (locale.tf(ns, "latest.photos", &[("count", &b.image_count.to_string())])) }
                                        }
                                    }
                                    (cover(b, "72px", "size-18 shrink-0 rounded-lg"))
                                }
                                div class="mt-auto flex flex-wrap items-center gap-2 pt-1" {
                                    @if let Some(d) = taipei(&b.created_at) { time datetime=(b.created_at) class="text-xs text-neutral-500 dark:text-neutral-400" { (format_day(d, locale)) } }
                                    @for slug in b.tags.iter().take(2) { span class="rounded-sm bg-primary-100 dark:bg-primary-900 px-2 py-0.5 text-xs font-semibold text-primary-700 dark:text-primary-300" { (tag_name(slug, tags, l)) } }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/// backend 沒回應。站內換頁時由 React 顯示自己的錯誤畫面，這是直接打開網址看到的
pub fn error(locale: Locale) -> Page {
    let ns = "Error";
    let head = html! { title { (locale.t(ns, "title")) "｜" (SITE_NAME) } };
    let body = html! {
        div class="mx-auto flex max-w-4xl flex-col items-center gap-4 px-4 py-24 text-center" {
            h1 class="text-xl font-semibold" { (locale.t(ns, "title")) }
            p class="text-sm text-neutral-600 dark:text-neutral-300" { (locale.t(ns, "description")) }
            a href="" class="rounded-lg bg-primary-700 px-4 py-2 text-sm text-white hover:bg-primary-800" { (locale.t(ns, "retry")) }
        }
    };
    (head, body)
}

/// 用代號或任一語系的名稱找標籤：舊網址 `?tag=經濟` 靠這個找到 `economy`
pub fn find_tag<'a>(raw: &str, tags: &'a [Tag]) -> Option<&'a str> {
    let key = raw.trim().to_lowercase();
    let labelled = |t: &&Tag| t.labels.values().flatten().any(|l| l.trim().to_lowercase() == key);
    let found = tags.iter().find(|t| t.slug == key).or_else(|| tags.iter().find(labelled));
    found.map(|t| t.slug.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_tag_names_lead_to_the_slug() {
        let labels = [
            ("zh-TW".to_string(), Some("經濟".to_string())),
            ("en".to_string(), Some("Economy ".to_string())),
        ];
        let tags = [Tag {
            slug: "money".into(),
            labels: labels.into(),
        }];
        for raw in ["money", " Money", "經濟", "economy"] {
            assert_eq!(find_tag(raw, &tags), Some("money"), "{raw}");
        }
        assert_eq!(find_tag("x", &tags), None);
    }

    #[test]
    fn visitor_input_stays_inside_the_url() {
        let f = Filter {
            page: 2,
            tag: Some("a&b".into()),
            q: Some("x\"y#".into()),
            author: Some("100% ../作者?".into()),
            ..Filter::default()
        };
        assert_eq!(
            list_href(Locale::En, &f),
            "/en/blogs/author/100%25%20..%2F%E4%BD%9C%E8%80%85%3F?tag=a%26b&q=x%22y%23&page=2"
        );
        assert_eq!(
            list_href(
                Locale::En,
                &Filter {
                    page: 1,
                    ..Filter::default()
                }
            ),
            "/en/blogs"
        );
    }
}
