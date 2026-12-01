/**
 * 中文旁的半形標點轉全形：`週;星期(計數)` → `週；星期（計數）`。
 *
 * 給「資料來源不受控」的中文顯示用（例如日文單字的中文釋義來自 JMdict → LLM 翻譯匯入，
 * 半形分號、括號很多；改資料要寫 migration，之後匯入或後台編輯又會帶進來，所以在顯示端處理）。
 * 只動緊鄰中文字的標點，`JMdict(EDRDG)`、`v.` 這類純英數不受影響。
 */
const CJK = /[　-〿぀-ヿ一-鿿＀-￯]/;
const FULL: Record<string, string> = { ",": "，", ";": "；", ":": "：", "!": "！", "?": "？" };

export function cjkPunct(text: string): string {
    if (!CJK.test(text)) return text;
    const out = [...text];
    for (let i = 0; i < out.length; i++) {
        const ch = out[i];
        const near = CJK.test(out[i - 1] ?? "") || CJK.test(out[i + 1] ?? "");
        if (FULL[ch] && near) {
            out[i] = FULL[ch];
        } else if (ch === "(") {
            const close = out.indexOf(")", i + 1);
            if (close > i && (CJK.test(out[i - 1] ?? "") || out.slice(i + 1, close).some((c) => CJK.test(c)))) {
                out[i] = "（";
                out[close] = "）";
            }
        }
    }
    return out.join("");
}
