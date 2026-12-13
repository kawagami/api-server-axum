//! 日文讀音正規化:玩家輸入(羅馬字 / 平假名 / 片假名)統一轉平假名後嚴格比對。
//! 規則走嚴格路線——長音省略(tokyo ≠ とうきょう)不容錯,
//! 前端即時把輸入轉成假名顯示,玩家看得到自己打了什麼。

use unicode_normalization::UnicodeNormalization;
use wana_kana::{ConvertJapanese, Options};

/// NFKC → 去空白 → 小寫 → 轉平假名(羅馬字/片假名 → 平假名,平假名原樣)。
/// 長音符「ー」保留原樣不展開:預設會把片假名的ー展開成母音(コーヒー→こうひい),
/// 但平假名輸入的ー會原樣通過,兩邊不對稱 → 一律保留,比對才對稱。
pub fn normalize_reading(input: &str) -> String {
    let cleaned: String = input
        .nfkc()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_lowercase();
    cleaned.to_hiragana_with_opt(Options {
        keep_prolonged_sound_mark: true,
        ..Options::default()
    })
}

/// 題面是否含漢字(含「々」)。純假名詞沒有「漢字→讀音」可考。
pub fn has_kanji(word: &str) -> bool {
    word.chars()
        .any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々')
}

// ---------- 讀音四選一的假讀音 ----------

/// 濁音 / 半濁音互換組(ぢ・づ太少見,不造)
const VOICING: &[&str] = &[
    "かが",
    "きぎ",
    "くぐ",
    "けげ",
    "こご",
    "さざ",
    "しじ",
    "すず",
    "せぜ",
    "そぞ",
    "ただ",
    "てで",
    "とど",
    "はばぱ",
    "ひびぴ",
    "ふぶぷ",
    "へべぺ",
    "ほぼぽ",
];
/// 後面可接「う」拉長的字:お段 + 拗音 ょ・ゅ
const O_ROW: &str = "おこごそぞとどのほぼぽもよろょゅ";
/// う段(「くう」「ふう」這類拿掉 う 也像真的)
const U_ROW: &str = "うくぐすずつぬふぶぷむゆる";
/// 後面可接「い」拉長的字:え段(音讀「せい」「けい」)
const E_ROW: &str = "えけげせぜてでねへべぺめれ";
/// 前面可插促音「っ」的字:か・さ・た・ぱ行
const SOKUON_NEXT: &str = "かきくけこさしすせそたちつてとぱぴぷぺぽ";

fn voicing_alts(c: char) -> impl Iterator<Item = char> {
    VOICING
        .iter()
        .find(|g| g.contains(c))
        .into_iter()
        .flat_map(move |g| g.chars().filter(move |&x| x != c))
}

fn is_hiragana(c: char) -> bool {
    ('ぁ'..='ゖ').contains(&c)
}

/// 片假名折成平假名(題面的送り仮名偶有片假名),其他字原樣
fn fold_kana(c: char) -> char {
    if ('ァ'..='ヶ').contains(&c) {
        char::from_u32(c as u32 - 0x60).unwrap_or(c)
    } else {
        c
    }
}

/// 「漢字→讀音」四選一用的假讀音:把正解讀音做一處學習者最常搞混的變形
/// ——濁音／半濁音、長音（う・い）、促音（っ）、拗音（ゅ↔ょ）。
///
/// 只動「漢字那一段」的讀音:題面看得到的前後綴假名(お菓子的「お」、始まる的「まる」)
/// 保持原樣,否則對一下送り仮名就能刪去。題面中段可見的假名(引き出し的「き」)也不動。
/// 回傳去重、不含正解本身;是否撞到該字的其他合法讀音由呼叫端再濾。
pub fn reading_variants(word: &str, reading: &str) -> Vec<String> {
    let r: Vec<char> = reading.chars().collect();
    let w: Vec<char> = word.chars().map(fold_kana).collect();
    let visible = |a: &char, b: &char| is_hiragana(*a) && a == b;
    let pre = w.iter().zip(&r).take_while(|(a, b)| visible(a, b)).count();
    let suf = w
        .iter()
        .rev()
        .zip(r.iter().rev())
        .take_while(|(a, b)| visible(a, b))
        .count();
    if pre + suf >= r.len() || pre + suf >= w.len() {
        return vec![];
    }
    let (start, end) = (pre, r.len() - suf);
    let mid_kana: Vec<char> = w[pre..w.len() - suf]
        .iter()
        .copied()
        .filter(|&c| is_hiragana(c))
        .collect();

    let mut out: Vec<Vec<char>> = Vec::new();
    let mut push = |v: Vec<char>| {
        if v != r && !out.contains(&v) {
            out.push(v);
        }
    };
    for i in start..end {
        let c = r[i];
        if mid_kana.contains(&c) {
            continue;
        }
        let prev = i.checked_sub(1).map(|p| r[p]);
        let next = r.get(i + 1).copied();
        for alt in voicing_alts(c) {
            let mut v = r.clone();
            v[i] = alt;
            push(v);
        }
        if c == 'ゅ' || c == 'ょ' {
            let mut v = r.clone();
            v[i] = if c == 'ゅ' { 'ょ' } else { 'ゅ' };
            push(v);
        }
        // 拿掉促音 / 長音。單一漢字詞不拿長音:一字多讀很常見,
        // 「背」存せい但せ也對,拿掉剛好變成另一個合法讀音
        let drops_long = i > start
            && w.len() > 1
            && prev.is_some_and(|p| {
                (c == 'う' && (O_ROW.contains(p) || U_ROW.contains(p)))
                    || (c == 'い' && E_ROW.contains(p))
            });
        if c == 'っ' || drops_long {
            let mut v = r.clone();
            v.remove(i);
            push(v);
        }
        // 插入促音:不在開頭、前一字不是っ/ん/長音的う(「こうっちょう」日文不存在)
        if i > 0 && SOKUON_NEXT.contains(c) && prev.is_some_and(|p| !"っんうー".contains(p)) {
            let mut v = r.clone();
            v.insert(i, 'っ');
            push(v);
        }
        // 插入長音
        if O_ROW.contains(c) && next != Some('う') {
            let mut v = r.clone();
            v.insert(i + 1, 'う');
            push(v);
        }
        if E_ROW.contains(c) && next != Some('い') {
            let mut v = r.clone();
            v.insert(i + 1, 'い');
            push(v);
        }
    }
    out.into_iter().map(|v| v.into_iter().collect()).collect()
}

/// 題面看得到的前後綴假名(DB 補假讀音時用:補進來的真讀音也得對得上送り仮名)
pub fn visible_affixes(word: &str, reading: &str) -> (String, String) {
    let r: Vec<char> = reading.chars().collect();
    let w: Vec<char> = word.chars().map(fold_kana).collect();
    let visible = |a: &char, b: &char| is_hiragana(*a) && a == b;
    let pre = w.iter().zip(&r).take_while(|(a, b)| visible(a, b)).count();
    let suf = w
        .iter()
        .rev()
        .zip(r.iter().rev())
        .take_while(|(a, b)| visible(a, b))
        .count();
    if pre + suf >= r.len() {
        return (String::new(), String::new());
    }
    (
        r[..pre].iter().collect(),
        r[r.len() - suf..].iter().collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_kanji_detects_ideographs() {
        assert!(has_kanji("食堂"));
        assert!(has_kanji("お菓子"));
        assert!(has_kanji("時々"));
        assert!(!has_kanji("どれ"));
        assert!(!has_kanji("コーヒー"));
    }

    #[test]
    fn variants_cover_common_confusions() {
        let v = reading_variants("切符", "きっぷ");
        assert!(v.contains(&"きぷ".to_string()), "拿掉促音:{v:?}");
        assert!(v.contains(&"ぎっぷ".to_string()), "濁音:{v:?}");
        assert!(v.contains(&"きっぶ".to_string()), "半濁音↔濁音:{v:?}");
        assert!(!v.contains(&"きっぷ".to_string()), "不含正解");

        let v = reading_variants("食堂", "しょくどう");
        assert!(v.contains(&"しょくど".to_string()), "拿掉長音:{v:?}");
        assert!(v.contains(&"しゅくどう".to_string()), "拗音:{v:?}");
        assert!(v.contains(&"しょうくどう".to_string()), "插入長音:{v:?}");

        // 單一漢字詞不拿掉長音(背:せい/せ 都對)
        assert!(!reading_variants("背", "せい").contains(&"せ".to_string()));

        // 長音後不插促音
        assert!(!reading_variants("校長", "こうちょう").contains(&"こうっちょう".to_string()));
    }

    #[test]
    fn variants_keep_visible_okurigana() {
        // 始まる:「まる」看得到,變形只能動「はじ」
        for v in reading_variants("始まる", "はじまる") {
            assert!(v.ends_with("まる"), "{v}");
        }
        // お菓子:「お」看得到
        for v in reading_variants("お菓子", "おかし") {
            assert!(v.starts_with('お'), "{v}");
        }
    }

    #[test]
    fn variants_of_kana_only_word_are_empty() {
        assert!(reading_variants("どれ", "どれ").is_empty());
    }

    #[test]
    fn visible_affixes_split_okurigana() {
        assert_eq!(
            visible_affixes("始まる", "はじまる"),
            ("".into(), "まる".into())
        );
        assert_eq!(
            visible_affixes("お菓子", "おかし"),
            ("お".into(), "".into())
        );
        assert_eq!(
            visible_affixes("食堂", "しょくどう"),
            ("".into(), "".into())
        );
    }

    #[test]
    fn romaji_converts_to_hiragana() {
        assert_eq!(normalize_reading("taberu"), "たべる");
        // 大寫在 WanaKana 慣例是片假名,先小寫避免
        assert_eq!(normalize_reading("TABERU"), "たべる");
        assert_eq!(normalize_reading(" taberu "), "たべる");
    }

    #[test]
    fn kana_input_passes_through_as_hiragana() {
        assert_eq!(normalize_reading("たべる"), "たべる");
        // 片假名(外來語詞或 IME 誤切)一律折回平假名
        assert_eq!(normalize_reading("タベル"), "たべる");
        // 長音符「ー」保留原樣:片假名/平假名輸入正規化後必須一致
        assert_eq!(normalize_reading("コーヒー"), "こーひー");
        assert_eq!(normalize_reading("こーひー"), normalize_reading("コーヒー"));
    }

    #[test]
    fn hepburn_and_kunrei_both_accepted() {
        assert_eq!(normalize_reading("shi"), normalize_reading("si"));
        assert_eq!(normalize_reading("tsu"), normalize_reading("tu"));
        assert_eq!(normalize_reading("fu"), normalize_reading("hu"));
        assert_eq!(normalize_reading("ji"), normalize_reading("zi"));
    }

    #[test]
    fn sokuon_and_n() {
        assert_eq!(normalize_reading("kitte"), "きって");
        assert_eq!(normalize_reading("shinbun"), "しんぶん");
        assert_eq!(normalize_reading("sannin"), "さんにん");
    }

    #[test]
    fn long_vowel_omission_is_not_tolerated() {
        // 嚴格路線:省略長音就是不對
        assert_eq!(normalize_reading("toukyou"), "とうきょう");
        assert_ne!(normalize_reading("tokyo"), "とうきょう");
    }

    #[test]
    fn fullwidth_input_is_normalized() {
        // NFKC 把全形英數折回半形
        assert_eq!(normalize_reading("ｔａｂｅｒｕ"), "たべる");
        // 全形空白也去掉
        assert_eq!(normalize_reading("たべ\u{3000}る"), "たべる");
    }

    #[test]
    fn multiple_readings_normalize_independently() {
        // 明日:あした / あす 各自正規化後可分別比對
        assert_eq!(normalize_reading("ashita"), "あした");
        assert_eq!(normalize_reading("asu"), "あす");
    }
}
