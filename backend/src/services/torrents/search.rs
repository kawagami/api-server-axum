//! 後台 torrent 搜尋：代查 sukebei.nyaa.si 的 RSS，把結果轉成可直接丟 `create` 的 magnet。
//!
//! 走 RSS 不爬 HTML：RSS 帶 `nyaa:infoHash` / 做種數 / 大小等結構化欄位，不需要 HTML parser
//! （scraper 已於 2026-08-19 砍掉）。代價是 RSS **忽略 `p`（分頁）與 `s`/`o`（排序）**，
//! 永遠回最新的 75 筆 —— 2026-12-08 實測，排序交給前端在這 75 筆內做。

use crate::{
    errors::{AppError, RequestError},
    state::AppState,
    structs::torrents::{TorrentSearchQuery, TorrentSearchResult},
    utils::reqwest::send_retrying,
};
use chrono::{DateTime, Utc};
use quick_xml::{escape::resolve_predefined_entity, events::Event, Reader};
use std::collections::HashMap;
use std::time::Duration;

const SUKEBEI_BASE: &str = "https://sukebei.nyaa.si/";

/// sukebei 的分類代碼（`c` 參數）。只放行這些，不把任意字串轉給上游
const CATEGORIES: &[&str] = &[
    "0_0", "1_0", "1_1", "1_2", "1_3", "1_4", "1_5", "2_0", "2_1", "2_2",
];

/// sukebei 網頁上 magnet 連結附的 tracker（2026-12-08 自 view 頁擷取）
const TRACKERS: &[&str] = &[
    "http://sukebei.tracker.wf:8888/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://exodus.desync.com:6969/announce",
    "udp://tracker.torrent.eu.org:451/announce",
];

const MAX_QUERY_CHARS: usize = 200;

/// 上游逾時：比全域 http_client 的 30 秒短，搜尋是人在等的互動操作
const UPSTREAM_TIMEOUT: Duration = Duration::from_secs(15);

pub async fn search(state: &AppState, query: &TorrentSearchQuery) -> Result<Vec<TorrentSearchResult>, AppError> {
    let url = build_url(query)?;
    let response = send_retrying(state.get_http_client().get(url).timeout(UPSTREAM_TIMEOUT)).await?;
    let status = response.status();
    if !status.is_success() {
        return Err(AppError::ConnectionError(anyhow::anyhow!("sukebei RSS 回應 {status}")));
    }
    let body = response.text().await?;
    parse_rss(&body)
        .map_err(|e| AppError::ConnectionError(anyhow::anyhow!("sukebei RSS 解析失敗: {e}")))
}

fn build_url(query: &TorrentSearchQuery) -> Result<reqwest::Url, AppError> {
    let q = query.q.trim();
    if q.is_empty() {
        return Err(RequestError::InvalidContent("搜尋關鍵字不可為空".into()).into());
    }
    if q.chars().count() > MAX_QUERY_CHARS {
        return Err(RequestError::InvalidContent(format!("搜尋關鍵字最多 {MAX_QUERY_CHARS} 字")).into());
    }
    let c = query.c.as_deref().unwrap_or("0_0");
    if !CATEGORIES.contains(&c) {
        return Err(RequestError::InvalidContent(format!("未知的分類: {c}")).into());
    }
    let f = query.f.unwrap_or(0);
    if f > 2 {
        return Err(RequestError::InvalidContent(format!("未知的過濾條件: {f}")).into());
    }
    let f = f.to_string();
    reqwest::Url::parse_with_params(SUKEBEI_BASE, [("page", "rss"), ("q", q), ("c", c), ("f", f.as_str())])
        .map_err(|e| RequestError::InvalidContent(e.to_string()).into())
}

/// 把 RSS 的每個 `<item>` 收成「標籤名 → 文字」再轉型。
///
/// 不開 `trim_text`：quick-xml 0.38 起實體參照（`&amp;`、`&#34;`）是獨立的 `GeneralRef` 事件，
/// 文字會被切成好幾段，逐段 trim 會吃掉實體前後的空白（`A &amp; B` → `A&B`）。整段收完才 trim。
fn parse_rss(xml: &str) -> Result<Vec<TorrentSearchResult>, quick_xml::Error> {
    let mut reader = Reader::from_str(xml);
    let mut results = Vec::new();
    let mut fields: HashMap<String, String> = HashMap::new();
    let mut in_item = false;
    let mut current: Option<String> = None;
    let mut text = String::new();

    loop {
        match reader.read_event()? {
            Event::Start(e) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if name == "item" {
                    in_item = true;
                    fields.clear();
                } else if in_item {
                    current = Some(name);
                    text.clear();
                }
            }
            Event::Text(e) if current.is_some() => text.push_str(&e.decode()?),
            Event::CData(e) if current.is_some() => text.push_str(&e.decode()?),
            Event::GeneralRef(e) if current.is_some() => {
                if let Some(ch) = e.resolve_char_ref()? {
                    text.push(ch);
                } else {
                    let name = e.decode()?;
                    match resolve_predefined_entity(&name) {
                        Some(s) => text.push_str(s),
                        None => {
                            text.push('&');
                            text.push_str(&name);
                            text.push(';');
                        }
                    }
                }
            }
            Event::End(e) => {
                let name = e.name();
                let name = name.as_ref();
                if name == b"item" {
                    in_item = false;
                    if let Some(item) = to_result(&fields) {
                        results.push(item);
                    }
                } else if current.as_deref().is_some_and(|c| c.as_bytes() == name) {
                    let key = current.take().unwrap_or_default();
                    fields.insert(key, text.trim().to_string());
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(results)
}

/// 缺 infoHash 或標題的 item 直接略過（沒有它們就組不出 magnet）
fn to_result(fields: &HashMap<String, String>) -> Option<TorrentSearchResult> {
    let get = |k: &str| fields.get(k).map(String::as_str).unwrap_or_default();
    let num = |k: &str| get(k).parse::<u32>().unwrap_or(0);

    let title = get("title");
    let info_hash = get("nyaa:infoHash").to_ascii_lowercase();
    if title.is_empty() || info_hash.len() != 40 || !info_hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }

    Some(TorrentSearchResult {
        magnet_uri: magnet_uri(&info_hash, title),
        title: title.to_string(),
        info_hash,
        size_bytes: parse_size(get("nyaa:size")),
        seeders: num("nyaa:seeders"),
        leechers: num("nyaa:leechers"),
        downloads: num("nyaa:downloads"),
        category_id: get("nyaa:categoryId").to_string(),
        category: get("nyaa:category").to_string(),
        trusted: get("nyaa:trusted") == "Yes",
        remake: get("nyaa:remake") == "Yes",
        published_at: DateTime::parse_from_rfc2822(get("pubDate"))
            .ok()
            .map(|d| d.with_timezone(&Utc)),
        view_url: get("guid").to_string(),
    })
}

fn magnet_uri(info_hash: &str, title: &str) -> String {
    let mut uri = format!("magnet:?xt=urn:btih:{info_hash}");
    let mut params = form_urlencoded::Serializer::new(String::new());
    params.append_pair("dn", title);
    for tr in TRACKERS {
        params.append_pair("tr", tr);
    }
    uri.push('&');
    uri.push_str(&params.finish());
    uri
}

/// `435.5 MiB` → bytes。看不懂的格式回 0（只影響排序與顯示，不值得讓整筆失敗）
fn parse_size(s: &str) -> u64 {
    let Some((num, unit)) = s.trim().split_once(' ') else {
        return 0;
    };
    let Ok(num) = num.parse::<f64>() else {
        return 0;
    };
    let exp = match unit {
        "Bytes" | "B" => 0,
        "KiB" => 1,
        "MiB" => 2,
        "GiB" => 3,
        "TiB" => 4,
        _ => return 0,
    };
    (num * 1024f64.powi(exp)).round() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    const HASH: &str = "631b5aca4608aa7dbdb9580fd64091f7cebf4c3c";

    fn sample() -> String {
        format!(
            r#"<rss xmlns:atom="http://www.w3.org/2005/Atom" xmlns:nyaa="https://sukebei.nyaa.si/xmlns/nyaa" version="2.0">
	<channel>
		<title>Sukebei - &#34;x&#34; - Torrent File RSS</title>
		<item>
			<title>[Group] Foo &amp; Bar &#34;quoted&#34; 01</title>
				<link>https://sukebei.nyaa.si/download/1.torrent</link>
				<guid isPermaLink="true">https://sukebei.nyaa.si/view/1</guid>
				<pubDate>Tue, 08 Dec 2026 06:18:24 -0000</pubDate>
				<nyaa:seeders>29</nyaa:seeders>
				<nyaa:leechers>34</nyaa:leechers>
				<nyaa:downloads>20</nyaa:downloads>
				<nyaa:infoHash>{}</nyaa:infoHash>
			<nyaa:categoryId>2_2</nyaa:categoryId>
			<nyaa:category>Real Life - Videos</nyaa:category>
			<nyaa:size>435.5 MiB</nyaa:size>
			<nyaa:comments>0</nyaa:comments>
			<nyaa:trusted>Yes</nyaa:trusted>
			<nyaa:remake>No</nyaa:remake>
			<description><![CDATA[<a href="https://sukebei.nyaa.si/view/1">#1</a>]]></description>
		</item>
		<item>
			<title>no hash</title>
			<nyaa:infoHash></nyaa:infoHash>
		</item>
	</channel>
</rss>"#,
            HASH.to_uppercase()
        )
    }

    #[test]
    fn parses_item_fields_and_entities() {
        let items = parse_rss(&sample()).unwrap();
        assert_eq!(items.len(), 1, "缺 infoHash 的 item 要略過");
        let it = &items[0];
        assert_eq!(it.title, r#"[Group] Foo & Bar "quoted" 01"#);
        assert_eq!(it.info_hash, HASH, "infoHash 統一小寫");
        assert_eq!((it.seeders, it.leechers, it.downloads), (29, 34, 20));
        assert_eq!(it.size_bytes, (435.5 * 1024.0 * 1024.0) as u64);
        assert_eq!(it.category_id, "2_2");
        assert!(it.trusted && !it.remake);
        assert_eq!(it.view_url, "https://sukebei.nyaa.si/view/1");
        assert_eq!(it.published_at.unwrap().to_rfc3339(), "2026-12-08T06:18:24+00:00");
    }

    #[test]
    fn magnet_is_accepted_by_create() {
        let items = parse_rss(&sample()).unwrap();
        let hash = super::super::parse_info_hash(&items[0].magnet_uri).unwrap();
        assert_eq!(hash, HASH);
        assert_eq!(items[0].magnet_uri.matches("&tr=").count(), TRACKERS.len());
    }

    #[test]
    fn parse_size_units() {
        assert_eq!(parse_size("512 Bytes"), 512);
        assert_eq!(parse_size("1.0 KiB"), 1024);
        assert_eq!(parse_size("2.5 GiB"), (2.5 * 1024f64.powi(3)) as u64);
        assert_eq!(parse_size("weird"), 0);
    }

    fn query(q: &str, c: Option<&str>, f: Option<u8>) -> TorrentSearchQuery {
        TorrentSearchQuery { q: q.into(), c: c.map(Into::into), f }
    }

    #[test]
    fn build_url_validates_and_encodes() {
        let url = build_url(&query(" LTX 田野 ", None, None)).unwrap();
        assert_eq!(url.host_str(), Some("sukebei.nyaa.si"));
        let pairs: HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(pairs["page"], "rss");
        assert_eq!(pairs["q"], "LTX 田野");
        assert_eq!(pairs["c"], "0_0");
        assert_eq!(pairs["f"], "0");

        assert!(build_url(&query("  ", None, None)).is_err());
        assert!(build_url(&query("x", Some("9_9"), None)).is_err());
        assert!(build_url(&query("x", None, Some(3))).is_err());
        assert!(build_url(&query(&"a".repeat(MAX_QUERY_CHARS + 1), None, None)).is_err());
    }
}
