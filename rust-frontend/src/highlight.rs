//! 小型程式碼上色：只認註解、字串、數字、關鍵字、函式名。
//! 不用 syntect：實測載入語法後常駐多 33 MB（整個服務其他部分約 10 MB），而文章只用到幾種語言。

use maud::html;

struct Lang {
    line_comments: &'static [&'static str],
    block_comments: bool,
    quotes: &'static [char],
    keywords: &'static str,
}

fn lang(name: &str) -> Option<Lang> {
    Some(match name {
        "rust" | "rs" => Lang {
            line_comments: &["//"],
            block_comments: true,
            // 不含單引號：會和 lifetime（'a）混淆
            quotes: &['"'],
            keywords: "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while",
        },
        "ts" | "tsx" | "typescript" | "js" | "jsx" | "javascript" => Lang {
            line_comments: &["//"],
            block_comments: true,
            quotes: &['"', '\'', '`'],
            keywords: "as async await break case catch class const continue default delete do else enum export extends false finally for from function if implements import in instanceof interface keyof let new null of readonly return satisfies static super switch this throw true try type typeof undefined var void while yield",
        },
        "bash" | "sh" | "shell" => Lang {
            line_comments: &["#"],
            block_comments: false,
            quotes: &['"', '\''],
            keywords: "case do done elif else esac exit export fi for function if in local return set then until while",
        },
        "sql" => Lang {
            line_comments: &["--"],
            block_comments: true,
            quotes: &['\''],
            keywords: "ALTER AND AS BY CREATE DELETE DROP FROM GROUP IN INSERT INTO IS JOIN LIMIT NOT NULL ON OR ORDER SELECT SET TABLE UPDATE VALUES WHERE",
        },
        "yaml" | "yml" | "toml" => Lang { line_comments: &["#"], block_comments: false, quotes: &['"', '\''], keywords: "true false null" },
        "ini" | "conf" => Lang { line_comments: &["#", ";"], block_comments: false, quotes: &['"'], keywords: "true false yes no on off" },
        _ => return None,
    })
}

/// 回傳已跳脫的 HTML。不認得的語言原樣輸出
pub fn highlight(code: &str, language: &str) -> String {
    let mut out = String::with_capacity(code.len() * 2);
    let mut plain = String::new();
    let Some(l) = lang(language) else {
        return html! { (code) }.into_string();
    };
    let flush = |plain: &mut String, out: &mut String| {
        if !plain.is_empty() {
            out.push_str(&html! { (plain) }.into_string());
            plain.clear();
        }
    };
    let mut rest = code;
    let mut prev = '\n';
    while let Some(c) = rest.chars().next() {
        let (class, len) = token(rest, c, prev, &l);
        let text = &rest[..len];
        if class.is_empty() {
            plain.push_str(text);
        } else {
            flush(&mut plain, &mut out);
            out.push_str(&html! { span class=(class) { (text) } }.into_string());
        }
        prev = text.chars().next_back().unwrap_or(prev);
        rest = &rest[len..];
    }
    flush(&mut plain, &mut out);
    out
}

/// 開頭這個 token 的 class（空字串 = 不上色）與 byte 長度（一定 > 0）
fn token(rest: &str, c: char, prev: char, l: &Lang) -> (&'static str, usize) {
    let is_word = |c: char| c.is_alphanumeric() || c == '_';
    // `#` 要在字首才是註解：bash 的 ${#a}、網址的 #hash 不算
    if l.line_comments
        .iter()
        .any(|p| rest.starts_with(p) && (*p != "#" || prev.is_whitespace()))
    {
        return ("hl-c", rest.find('\n').unwrap_or(rest.len()));
    }
    if l.block_comments && rest.starts_with("/*") {
        return ("hl-c", rest.find("*/").map_or(rest.len(), |i| i + 2));
    }
    if l.quotes.contains(&c) {
        let mut escaped = false;
        for (i, x) in rest.char_indices().skip(1) {
            match x {
                _ if escaped => escaped = false,
                '\\' => escaped = true,
                _ if x == c => return ("hl-s", i + x.len_utf8()),
                _ => {}
            }
        }
        return ("", c.len_utf8()); // 沒有結尾的引號（例如英文縮寫）當一般文字
    }
    if is_word(c) {
        let len = rest.find(|x| !is_word(x)).unwrap_or(rest.len());
        let word = &rest[..len];
        let class = if c.is_ascii_digit() {
            "hl-n"
        } else if l.keywords.split(' ').any(|k| k == word) {
            "hl-k"
        } else if rest[len..].starts_with('(') {
            "hl-f"
        } else {
            ""
        };
        return (class, len);
    }
    ("", c.len_utf8())
}

#[cfg(test)]
mod tests {
    use super::highlight;

    #[test]
    fn colours_tokens_and_escapes() {
        assert_eq!(
            highlight("let x = f(\"<a>\"); // 註解", "rust"),
            "<span class=\"hl-k\">let</span> x = <span class=\"hl-f\">f</span>(<span class=\"hl-s\">&quot;&lt;a&gt;&quot;</span>); <span class=\"hl-c\">// 註解</span>"
        );
    }

    #[test]
    fn odd_input_never_panics_or_loses_text() {
        let strip = |s: &str| {
            s.replace("<span class=\"hl-", "\u{1}")
                .split('\u{1}')
                .enumerate()
                .map(|(i, p)| if i == 0 { p } else { &p[3..] })
                .collect::<String>()
                .replace("</span>", "")
        };
        for lang in ["rust", "ts", "bash", "sql", "yaml", "ini", "text"] {
            for code in ["it's \"開頭沒結尾", "/* 沒結束", "${#a} # c", "'\\", "é\u{301}日本語(1)", ""] {
                assert_eq!(
                    strip(&highlight(code, lang)),
                    maud::html! { (code) }.into_string(),
                    "{lang}: {code}"
                );
            }
        }
    }
}
