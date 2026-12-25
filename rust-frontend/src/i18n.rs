//! 翻譯直接讀 `frontend/messages/*.json`（編譯時嵌入），不另外維護一份。

use serde_json::Value;
use std::sync::OnceLock;

const KEPT: [&str; 7] = ["BlogArticle", "BlogList", "BlogListCard", "Error", "Home", "Pagination", "Ws"];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Locale {
    Zh,
    En,
    Ja,
}

impl Locale {
    pub const ALL: [Locale; 3] = [Locale::Zh, Locale::En, Locale::Ja];

    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|l| l.code() == s)
    }

    pub fn code(self) -> &'static str {
        match self {
            Self::Zh => "zh-TW",
            Self::En => "en",
            Self::Ja => "ja",
        }
    }

    /// 語言名稱（等同前端的 `Intl.DisplayNames`）：`self` 是頁面語系，`of` 是要稱呼的語言
    pub fn name_of(self, of: Locale) -> &'static str {
        match (self, of) {
            (Self::Zh, Self::Zh) => "中文",
            (Self::Zh, Self::En) => "英文",
            (Self::Zh, Self::Ja) => "日文",
            (Self::En, Self::Zh) => "Chinese",
            (Self::En, Self::En) => "English",
            (Self::En, Self::Ja) => "Japanese",
            (Self::Ja, Self::Zh) => "中国語",
            (Self::Ja, Self::En) => "英語",
            (Self::Ja, Self::Ja) => "日本語",
        }
    }

    fn messages(self) -> &'static Value {
        static M: OnceLock<[Value; 3]> = OnceLock::new();
        let all = M.get_or_init(|| {
            [
                include_str!("../../frontend/messages/zh-TW.json"),
                include_str!("../../frontend/messages/en.json"),
                include_str!("../../frontend/messages/ja.json"),
            ]
            .map(|s| {
                let mut v: Value = serde_json::from_str(s).expect("messages/*.json 不是合法 JSON");
                // 只留用得到的區塊：整份留著要多佔數 MB
                if let Some(o) = v.as_object_mut() {
                    o.retain(|k, _| KEPT.contains(&k.as_str()));
                }
                v
            })
        });
        &all[self as usize]
    }

    /// 取翻譯，`key` 可以用 `.` 往下一層。找不到就顯示 key 本身，不讓整頁失敗
    pub fn t(self, ns: &str, key: &str) -> &'static str {
        key.split('.').fold(&self.messages()[ns], |v, k| &v[k]).as_str().unwrap_or_else(|| {
            eprintln!("missing message: {ns}.{key} ({})", self.code());
            "?"
        })
    }

    /// 帶參數的翻譯，支援 `{name}` 與 `{count, plural, one {# x} other {# xs}}`
    pub fn tf(self, ns: &str, key: &str, args: &[(&str, &str)]) -> String {
        format_message(self.t(ns, key), args)
    }
}

fn format_message(msg: &str, args: &[(&str, &str)]) -> String {
    let arg = |name: &str| args.iter().find(|(k, _)| *k == name).map_or("", |(_, v)| *v);
    let mut out = String::with_capacity(msg.len() + 16);
    let mut rest = msg;
    while let Some(start) = rest.find('{') {
        out.push_str(&rest[..start]);
        let Some(end) = matching_brace(&rest[start..]) else {
            out.push_str(&rest[start..]);
            return out;
        };
        let inner = &rest[start + 1..start + end];
        match inner.split_once(',') {
            None => out.push_str(arg(inner.trim())),
            Some((name, spec)) => {
                let value = arg(name.trim());
                let want = if value == "1" { "one {" } else { "other {" };
                if let Some(p) = spec.find(want).or_else(|| spec.find("other {")) {
                    let body = &spec[p + spec[p..].find('{').unwrap_or(0)..];
                    if let Some(e) = matching_brace(body) {
                        out.push_str(&body[1..e].replace('#', value));
                    }
                }
            }
        }
        rest = &rest[start + end + 1..];
    }
    out.push_str(rest);
    out
}

/// `s` 以 `{` 開頭，回傳對應 `}` 的位置
fn matching_brace(s: &str) -> Option<usize> {
    let mut depth = 0;
    for (i, c) in s.char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_plain_and_plural() {
        assert_eq!(format_message("約 {minutes} 分鐘", &[("minutes", "3")]), "約 3 分鐘");
        let m = "{count, plural, one {# post} other {# posts}} tagged “{tag}”";
        assert_eq!(format_message(m, &[("count", "1"), ("tag", "a")]), "1 post tagged “a”");
        assert_eq!(format_message(m, &[("count", "7"), ("tag", "a")]), "7 posts tagged “a”");
    }

    #[test]
    fn user_input_is_not_reinterpreted() {
        assert_eq!(format_message("「{q}」", &[("q", "{count}")]), "「{count}」");
    }
}
