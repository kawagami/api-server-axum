/// 這個 User-Agent 是不是自報身分的爬蟲或程式（只用來把它們排除在到訪統計外，**不拿來擋連線**）。
///
/// 只看得出老實報名字的；偽裝成一般瀏覽器的分不出來。寧可漏掉也不要誤殺真人。
pub fn is_bot(user_agent: &str) -> bool {
    /// `+http`：爬蟲慣例會附上說明頁網址（`(+https://…)`），一般瀏覽器不會有
    const MARKS: [&str; 8] = [
        "+http",
        "crawler",
        "spider",
        "webindexer",
        "externalhit",
        "headless",
        "lighthouse",
        "inspectiontool",
    ];
    let ua = user_agent.to_ascii_lowercase();
    // 瀏覽器都以 Mozilla/ 開頭（舊 Opera 例外）；curl、node、python 等工具與空字串不是
    if !ua.starts_with("mozilla/") && !ua.starts_with("opera/") {
        return true;
    }
    MARKS.iter().any(|m| ua.contains(m)) || has_bot_word(&ua)
}

/// 有以 `bot` 結尾的單字（googlebot、ahrefsbot…）。手機品牌 Cubot 的型號會出現在 UA 裡，要放過。
fn has_bot_word(ua: &str) -> bool {
    ua.split(|c: char| !c.is_ascii_alphanumeric())
        .any(|word| word.ends_with("bot") && word != "cubot")
}

#[cfg(test)]
mod tests {
    use super::*;

    // 兩份清單取自 2026-12-25 正式站 WS 握手的實際 UA，再補幾個常見的
    #[test]
    fn bots_are_recognised() {
        for ua in [
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))",
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Edg/156.0.0.0 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))",
            "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
            "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/136.0.0.0 Safari/537.36",
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/161.0.8219.4 Safari/537.36",
            "Mozilla/5.0 (Linux; Android 6.0.1) AppleWebKit/537.36 Chrome/136.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1)",
            "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15 (Applebot/0.1)",
            "node",
            "curl/8.5.0",
            "",
        ] {
            assert!(is_bot(ua), "{ua}");
        }
    }

    #[test]
    fn people_are_kept() {
        for ua in [
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
            "Mozilla/5.0 (Linux; Android 17; Pixel 10a Build/CP3A.261005.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.8154.107 Mobile Safari/537.36 Line/26.20.0/IAB",
            "Mozilla/5.0 (iPhone; CPU iPhone OS 26_6_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/448.4.1021463781 Mobile/15E148 Safari/604.1",
            "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.51 Mobile Safari/537.36 MicroMessenger/7.0.1",
            "Mozilla/5.0 (Linux; Android 13; CUBOT KING KONG 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36",
            "Mozilla/5.0 (Linux; Android 9; CUBOT_X19) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
        ] {
            assert!(!is_bot(ua), "{ua}");
        }
    }
}
