import GithubSlugger from 'github-slugger';

export interface Heading {
    level: number;
    text: string;
    slug: string;
}

// 抽出標題清單（後台預覽取文章標題用）；slug 目前沒有地方用，前台標題 id 由 web-server/src/markdown.rs 產生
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
 * 文章 markdown 渲染的收尾（rehype plugin，後台預覽用；前台文章頁是 web-server/src/markdown.rs，規則相同）：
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
