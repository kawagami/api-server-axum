//! Markdown → HTML，以及從 markdown 算出的摘要、閱讀時間等。
//! 編輯器預覽用的是 `web-ui/libs/blog-markdown.ts`，改規則時兩邊要一致。

use crate::api::ImagePlaceholder;
use crate::highlight::highlight;
use crate::image::srcset;
use comrak::adapters::{HeadingAdapter, HeadingMeta, SyntaxHighlightMeta, SyntaxHighlighterAdapter};
use comrak::nodes::{AstNode, NodeValue};
use comrak::{format_html_with_plugins, options::Plugins, parse_document, Anchorizer, Arena, Options};
use maud::{html, Html};
use regex::Regex;
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};
use std::fmt::{self, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::LazyLock;

pub struct Heading {
    pub level: u8,
    pub text: String,
    pub slug: String,
}

pub struct Rendered {
    pub html: String,
    /// 右側目錄用：不含文章標題（第一個 h1）
    pub toc: Vec<Heading>,
}

macro_rules! re {
    ($name:ident, $pat:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pat).unwrap());
    };
}
re!(FENCE, r"(?s)```.*?```");
re!(INLINE_CODE, r"`[^`]*`");
re!(IMAGE, r"!\[[^\]]*\]\([^)]*\)");
re!(IMAGE_URL, r"!\[[^\]]*\]\(([^)\s]+)");
re!(FOOTNOTE, r"(?m)^\[\^[^\]\s]+\]:.*$|\[\^[^\]\s]+\]");
re!(LINK, r"\[([^\]]*)\]\([^)]*\)");
re!(HEADING_MARK, r"(?m)^#{1,6}\s+");
re!(QUOTE_MARK, r"(?m)^\s*>+\s?");
re!(BULLET, r"(?m)^\s*[-*+]\s+");
re!(EMPHASIS, r"[*_~]");
re!(SPACES, r"\s+");
re!(READING_MARKS, r"[#>*_`~|-]");
re!(
    CJK,
    r"[\u{3000}-\u{303f}\u{3040}-\u{30ff}\u{3400}-\u{4dbf}\u{4e00}-\u{9fff}\u{f900}-\u{faff}\u{ff00}-\u{ffef}]"
);
re!(WORD, r"[A-Za-z0-9]+(?:['.][A-Za-z0-9]+)*");

/// meta description 用的摘要
pub fn excerpt(md: &str) -> String {
    const MAX: usize = 155;
    let s = FENCE.replace_all(md, " ");
    let s = INLINE_CODE.replace_all(&s, " ");
    let s = FOOTNOTE.replace_all(&s, "");
    let s = IMAGE.replace_all(&s, " ");
    let s = LINK.replace_all(&s, "$1");
    let s = HEADING_MARK.replace_all(&s, "");
    let s = QUOTE_MARK.replace_all(&s, "");
    let s = BULLET.replace_all(&s, "");
    let s = EMPHASIS.replace_all(&s, "");
    let s = SPACES.replace_all(&s, " ");
    let s = s.trim();
    match s.char_indices().nth(MAX) {
        None => s.to_string(),
        Some((end, _)) => format!("{}…", s[..end].trim_end()),
    }
}

pub fn first_image(md: &str) -> Option<&str> {
    IMAGE_URL.captures(md).map(|c| c.get(1).unwrap().as_str())
}

pub fn count_images(md: &str) -> usize {
    IMAGE.find_iter(md).count()
}

/// 閱讀分鐘數；字太少（相簿文）回 None
pub fn reading_minutes(md: &str) -> Option<u32> {
    let s = IMAGE.replace_all(md, " ");
    let s = LINK.replace_all(&s, "$1");
    let s = READING_MARKS.replace_all(&s, " ");
    let cjk = CJK.find_iter(&s).count();
    let words = WORD.find_iter(&CJK.replace_all(&s, " ")).count();
    if cjk + words * 2 < 200 {
        return None;
    }
    Some((cjk as f64 / 400.0 + words as f64 / 200.0).ceil().max(1.0) as u32)
}

/// 只放行網頁圖片網址。comrak 會擋危險的連結，但圖片是自己組 HTML，要自己擋
fn is_safe_image(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

/// 內文圖片，外面包一層放大鈕（`web-ui/components/blogs/image-lightbox.tsx` 讀 `data-zoom-*`）
fn image_html(url: &str, alt: &str, meta: Option<&ImagePlaceholder>, first: bool, zoom_label: Option<&str>) -> Html {
    let (w, h) = meta.map_or((None, None), |m| (Some(m.width), Some(m.height)));
    let blur = meta.and_then(|m| m.blur_data_url.as_deref());
    let style = format!("max-width:100%;height:auto;{}", blur.and_then(blur_background).unwrap_or_default());
    let set = meta.and_then(|m| srcset(url, m.width));
    let sizes = set.is_some().then_some("(max-width: 768px) 100vw, 768px");
    // 第一張通常在首屏，不延後載入
    let loading = if first { "eager" } else { "lazy" };
    let img =
        html! { img src=(url) srcset=[set] sizes=[sizes] alt=(alt) width=[w] height=[h] loading=(loading) decoding="async" style=(style); };
    let Some(label) = zoom_label else {
        return img;
    };
    html! {
        button type="button" data-zoom-src=(url) data-zoom-alt=(alt) data-zoom-w=[w] data-zoom-h=[h] data-zoom-blur=[blur] aria-label=(label)
            class="inline-block max-w-full cursor-zoom-in rounded-sm align-top focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500" { (img) }
    }
}

/// 圖片載入前的模糊底圖。只接受 base64 字元，避免值裡的引號跳出 `url("…")`
pub fn blur_background(data_url: &str) -> Option<String> {
    let body = data_url.strip_prefix("data:image/webp;base64,")?;
    let ok = body.bytes().all(|c| c.is_ascii_alphanumeric() || b"+/=".contains(&c));
    ok.then(|| format!("background:url(\"{data_url}\") center/cover no-repeat"))
}

/// 沒有資訊量的 alt（編輯器上傳圖片預設插 `![image](url)`）
fn is_generic_alt(alt: &str) -> bool {
    ["", "image", "img", "photo", "picture", "圖片", "图片", "画像"].contains(&alt.trim().to_lowercase().as_str())
}

/// 標題加 id，並在文章標題（唯一的 h1）後面插入手機版目錄
struct Headings {
    slugs: Vec<String>,
    next: AtomicUsize,
    after_title: String,
}

impl HeadingAdapter for Headings {
    fn enter(&self, out: &mut dyn Write, h: &HeadingMeta) -> fmt::Result {
        let i = self.next.fetch_add(1, Ordering::Relaxed);
        let slug = self.slugs.get(i).map_or("", String::as_str);
        write!(out, "<h{} id=\"{}\">", h.level, html! { (slug) }.into_string())
    }

    fn exit(&self, out: &mut dyn Write, h: &HeadingMeta) -> fmt::Result {
        write!(out, "</h{}>", h.level)?;
        if h.level == 1 {
            out.write_str(&self.after_title)?;
        }
        Ok(())
    }
}

struct Highlighter;

impl SyntaxHighlighterAdapter for Highlighter {
    fn write_highlighted(&self, out: &mut dyn Write, h: &SyntaxHighlightMeta<'_>) -> fmt::Result {
        out.write_str(&highlight(h.code, h.lang))
    }

    fn write_pre_tag(&self, out: &mut dyn Write, _: &SyntaxHighlightMeta<'_>, _: BTreeMap<&str, Cow<'_, str>>) -> fmt::Result {
        out.write_str("<pre>")
    }

    fn write_code_tag(&self, out: &mut dyn Write, _: &SyntaxHighlightMeta<'_>, _: BTreeMap<&str, Cow<'_, str>>) -> fmt::Result {
        out.write_str("<code class=\"hl\">")
    }
}

fn inside_link<'a>(node: &'a AstNode<'a>) -> bool {
    node.ancestors().skip(1).any(|n| matches!(n.data().value, NodeValue::Link(..)))
}

/// `zoom_label`：替代文字 → 放大鈕的名稱。`mobile_toc`：目錄 → 插在標題下的 HTML
pub fn render(
    md: &str,
    images: &HashMap<String, ImagePlaceholder>,
    zoom_label: impl Fn(&str) -> String,
    mobile_toc: impl Fn(&[Heading]) -> Html,
) -> Rendered {
    let arena = Arena::new();
    let mut options = Options::default();
    options.extension.table = true;
    options.extension.strikethrough = true;
    options.extension.autolink = true;
    options.extension.tasklist = true;
    options.extension.footnotes = true;
    // 內文的 HTML 標籤當文字顯示（react-markdown 的預設行為）；`unsafe` 維持關閉，危險連結會被清空
    options.render.escape = true;
    let root = parse_document(&arena, md, &options);

    // 一頁只留一個 h1，之後的降成 h2
    let mut anchorizer = Anchorizer::new();
    let mut headings = Vec::new();
    let mut title = None;
    for node in root.descendants() {
        let NodeValue::Heading(mut h) = node.data().value.clone() else {
            continue;
        };
        let text = node.collect_text();
        if h.level == 1 {
            if title.is_none() {
                title = Some(text.clone());
            } else {
                h.level = 2;
                node.data_mut().value = NodeValue::Heading(h.clone());
            }
        }
        headings.push(Heading {
            level: h.level,
            slug: anchorizer.anchorize(&text),
            text,
        });
    }

    // 先收集再改：走訪途中拆掉子節點會讓走訪提早結束
    let targets: Vec<_> = root
        .descendants()
        .filter_map(|n| match &n.data().value {
            NodeValue::Image(link) => Some((n, link.url.clone())),
            _ => None,
        })
        .collect();
    let mut generic = 0;
    for (i, (node, url)) in targets.into_iter().enumerate() {
        let mut alt = node.collect_text();
        if let (true, Some(title)) = (is_generic_alt(&alt), &title) {
            generic += 1;
            alt = format!("{title} {generic}");
        }
        let out = if is_safe_image(&url) {
            // 已經包在連結裡就不能再放按鈕
            let label = (!inside_link(node)).then(|| zoom_label(&alt));
            image_html(&url, &alt, images.get(&url), i == 0, label.as_deref())
        } else {
            html! { (alt) }
        };
        for child in node.children().collect::<Vec<_>>() {
            child.detach();
        }
        node.data_mut().value = NodeValue::Raw(out.into_string());
    }

    let slugs = headings.iter().map(|h| h.slug.clone()).collect();
    if headings.first().is_some_and(|h| h.level == 1) {
        headings.remove(0);
    }
    let toc_html = mobile_toc(&headings).into_string();
    let has_title = title.is_some();
    let adapter = Headings {
        slugs,
        next: AtomicUsize::new(0),
        after_title: toc_html.clone(),
    };
    let mut plugins = Plugins::default();
    plugins.render.heading_adapter = Some(&adapter);
    plugins.render.codefence_syntax_highlighter = Some(&Highlighter);

    let mut out = String::with_capacity(md.len() * 2);
    if !has_title {
        out.push_str(&toc_html);
    }
    format_html_with_plugins(root, &options, &mut out, &plugins).expect("寫入 String 不會失敗");
    // 註腳的返回箭頭指定用文字樣式，否則有些系統會畫成彩色表情符號
    let html = out.replace("↩</a>", "↩\u{fe0e}</a>");
    Rendered { html, toc: headings }
}

pub fn raw(html: String) -> Html {
    Html::from_already_escaped(html)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn render_plain(md: &str) -> Rendered {
        render(md, &HashMap::new(), str::to_string, |_| html! {})
    }

    #[test]
    fn dangerous_input_is_neutralised() {
        let h = render_plain(
            "# t\n\n<script>alert(1)</script>\n\na <img src=x onerror=alert(1)> b\n\n[x](javascript:alert(1))\n\n![\"><script>](https://e.com/a.png)\n\n![y](javascript:alert(1))",
        )
        .html;
        assert!(!h.contains("<script"), "{h}");
        assert!(!h.contains("<img src=x"), "{h}");
        assert!(!h.contains("javascript:"), "{h}");
    }

    #[test]
    fn single_h1_and_slugs() {
        let r = render_plain("# 標題 A\n\n# 圖片紀錄\n\n## Step 1: `go`!\n\n## 圖片紀錄");
        assert_eq!(r.html.matches("<h1").count(), 1);
        let slugs: Vec<_> = r.toc.iter().map(|h| h.slug.as_str()).collect();
        assert_eq!(slugs, ["圖片紀錄", "step-1-go", "圖片紀錄-1"]);
        assert_eq!(r.toc[0].level, 2);
        assert!(r.html.contains("<h2 id=\"step-1-go\">"));
    }

    #[test]
    fn generic_alt_gets_title_and_all_images_are_kept() {
        let r = render_plain("# 早餐\n\n![image](https://e.com/1.webp)\n\n![image](https://e.com/2.webp)\n\n結尾");
        assert!(r.html.contains("alt=\"早餐 1\"") && r.html.contains("alt=\"早餐 2\""), "{}", r.html);
        assert!(r.html.contains("結尾"));
    }

    #[test]
    fn gfm_and_code() {
        let r = render_plain("| a | b |\n|---|---|\n| 1 | 2 |\n\n~~x~~ https://e.com\n\n```rust\nfn main() {}\n```\n\n```text\n<b>\n```");
        for want in ["<table>", "<del>x</del>", "href=\"https://e.com\"", "class=\"hl-k\"", "&lt;b&gt;"] {
            assert!(r.html.contains(want), "缺 {want}: {}", r.html);
        }
    }

    #[test]
    fn footnotes_link_both_ways() {
        let r = render_plain("# t\n\n內文[^1]，再提[^a]。\n\n[^1]: 第一個註腳\n[^a]: 第二個");
        for want in [
            "href=\"#fn-1\"",
            "id=\"fn-1\"",
            "href=\"#fnref-1\"",
            "id=\"fn-a\"",
            "class=\"footnotes\"",
            "第二個",
        ] {
            assert!(r.html.contains(want), "缺 {want}: {}", r.html);
        }
        assert!(!r.html.contains("[^"), "{}", r.html);
    }

    #[test]
    fn excerpt_and_reading_time() {
        assert_eq!(excerpt("內文[^1]。\n\n[^1]: 註腳 https://e.com"), "內文。");
        assert_eq!(
            excerpt("# 標題\n\n- **粗** [連結](https://e.com) ![x](y)\n> 引用"),
            "標題 粗 連結 引用"
        );
        assert_eq!(excerpt(&"字".repeat(200)).chars().count(), 156);
        assert_eq!(reading_minutes("短"), None);
        assert_eq!(reading_minutes(&"字".repeat(401)), Some(2));
    }
}
