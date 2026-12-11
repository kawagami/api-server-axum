import GithubSlugger from 'github-slugger';

export interface Heading {
    level: number;
    text: string;
    slug: string;
}

// 把 markdown 粗略轉純文字（去掉語法符號），給 <meta description> / og:description 用
export function markdownToPlainText(markdown: string): string {
    return markdown
        .replace(/```[\s\S]*?```/g, ' ')            // fenced code block
        .replace(/`[^`]*`/g, ' ')                    // inline code
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')       // images
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')     // links → 文字
        .replace(/^#{1,6}\s+/gm, '')                 // headings
        .replace(/^\s*>+\s?/gm, '')                  // blockquotes
        .replace(/^\s*[-*+]\s+/gm, '')               // list bullets
        .replace(/[*_~]/g, '')                       // emphasis marks
        .replace(/\s+/g, ' ')
        .trim();
}

// 取前 maxLen 字當摘要，截斷時補「…」
export function extractExcerpt(markdown: string, maxLen = 155): string {
    const text = markdownToPlainText(markdown);
    if (text.length <= maxLen) return text;
    return text.slice(0, maxLen).trimEnd() + '…';
}

/** 中日韓文字（含標點）一字算一個單位；閱讀速度以字計 */
const CJK_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/g;
/** 每分鐘讀幾個中日文字 / 幾個英文單字（常見的估法，只求量級正確） */
const CJK_PER_MIN = 400;
const WORDS_PER_MIN = 200;

/**
 * 預估閱讀分鐘數（無條件進位、至少 1）。內文字數太少（相簿文只有一行連結）回 null ——
 * 「約 1 分鐘」放在一篇 29 張照片的文章上沒有意義，那種文章改顯示照片張數。
 * code block 照算（讀者也要看），圖片與連結網址不算。
 */
export function readingMinutes(markdown: string): number | null {
    const text = markdown
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[#>*_`~|-]/g, ' ');
    const cjk = text.match(CJK_RE)?.length ?? 0;
    const words = text.replace(CJK_RE, ' ').match(/[A-Za-z0-9]+(?:['.][A-Za-z0-9]+)*/g)?.length ?? 0;
    if (cjk + words * 2 < 200) return null;
    return Math.max(1, Math.ceil(cjk / CJK_PER_MIN + words / WORDS_PER_MIN));
}

/** markdown 圖片數（`![](…)`，含外部圖），與後端 `list_summary` 的 image_count 同規則 */
export function countImages(markdown: string): number {
    return markdown.match(/!\[[^\]]*\]\([^)]*\)/g)?.length ?? 0;
}

// 抽出標題清單；slug 用 github-slugger，與 rehype-slug 產生的 heading id 一致（含重複去重）
export function extractHeadings(markdown: string): Heading[] {
    const slugger = new GithubSlugger();
    const withoutCode = markdown.replace(/```[\s\S]*?```/g, '');   // 避免 code block 內的 # 被當標題
    const matches = withoutCode.match(/^#{1,6}[ \t]+.+$/gm) ?? [];
    return matches.map((line) => {
        const level = line.match(/^#+/)![0].length;
        const text = line.replace(/^#{1,6}[ \t]+/, '').replace(/\s+#*\s*$/, '').trim();
        return { level, text, slug: slugger.slug(text) };
    });
}

// markdown 內第一張圖片 URL，給 og:image fallback
export function firstImageUrl(markdown: string): string | null {
    return markdown.match(/!\[[^\]]*\]\(([^)\s]+)/)?.[1] ?? null;
}

/**
 * 右側目錄用的標題清單：第一個標題若是 h1（＝文章標題）就拿掉 —— 它就在頁面最上面，
 * 列進目錄只是重複；其餘 h1 視同 h2（與 rehypeBlogTidy 把後續 h1 降級一致）。slug 不變。
 */
export function tocHeadings(headings: Heading[]): Heading[] {
    const rest = headings[0]?.level === 1 ? headings.slice(1) : headings;
    return rest.map((h) => (h.level === 1 ? { ...h, level: 2 } : h));
}

/** 沒有資訊量的 alt（編輯器上傳圖片預設插 `![image](url)`） */
const GENERIC_ALT = new Set(["", "image", "img", "photo", "picture", "圖片", "图片", "画像"]);

/** hast 的最小子集（hast 型別不是直接依賴，pnpm 嚴格模式下 import 不到） */
interface HastNode {
    type: string;
    tagName?: string;
    properties?: Record<string, unknown>;
    children?: HastNode[];
}

/**
 * 文章 markdown 渲染的收尾（rehype plugin，前台文章頁與後台預覽共用）：
 * - 一頁只留一個 h1：第一個之後的 h1 降成 h2（相簿型文章常見 `# 標題` 之後又一個 `# 圖片紀錄`）
 * - 沒有資訊量的圖片 alt 換成「文章標題 序號」，螢幕閱讀器才不會連念幾十次 "image"
 */
export function rehypeBlogTidy(options: { title?: string } = {}) {
    return (tree: HastNode) => {
        let seenH1 = false;
        let n = 0;
        const walk = (node: HastNode) => {
            if (node.type === "element") {
                if (node.tagName === "h1") {
                    if (seenH1) node.tagName = "h2";
                    seenH1 = true;
                } else if (node.tagName === "img" && options.title) {
                    const alt = String(node.properties?.alt ?? "").trim().toLowerCase();
                    if (GENERIC_ALT.has(alt)) {
                        n += 1;
                        node.properties = { ...node.properties, alt: `${options.title} ${n}` };
                    }
                }
            }
            node.children?.forEach(walk);
        };
        walk(tree);
    };
}
