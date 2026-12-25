// 殖民者名字池（原創，三語系各一份）。名字在建立殖民者時決定並寫進存檔，之後切換語系不會變。

const ZH = [
    '阿明', '小芳', '志豪', '雅婷', '建國', '美玲', '俊傑', '怡君', '家豪', '淑芬',
    '宗翰', '佳穎', '冠宇', '欣怡', '承恩', '詩涵', '柏翰', '思妤', '浩然', '婉婷',
    '子軒', '品妍', '偉倫', '若彤', '文彬', '嘉玲', '育誠', '筱涵', '德華', '秀英',
];

const JA = [
    'ハルト', 'ユイ', 'ソウタ', 'ミオ', 'レン', 'サクラ', 'ユウキ', 'アオイ', 'タクミ', 'ヒナ',
    'ダイチ', 'リコ', 'カイ', 'メイ', 'シュン', 'ノア', 'リク', 'コハル', 'ケンタ', 'アヤネ',
    'ショウ', 'ナナミ', 'ユウト', 'カエデ', 'ジン', 'ミユ', 'トモヤ', 'ツムギ', 'ゲン', 'スズ',
];

const EN = [
    'Ada', 'Bram', 'Cora', 'Dale', 'Edie', 'Finn', 'Greta', 'Hugo', 'Iris', 'Jonah',
    'Kit', 'Lena', 'Milo', 'Nell', 'Oscar', 'Pia', 'Quinn', 'Rosa', 'Silas', 'Tess',
    'Uma', 'Vince', 'Wren', 'Xavi', 'Yara', 'Zeke', 'Abel', 'Bea', 'Cal', 'Dina',
];

export function namePool(locale: string): readonly string[] {
    if (locale === 'ja') return JA;
    if (locale === 'en') return EN;
    return ZH;
}
