// 前台路徑 → 需要的 instance 功能開關（libs/enabled-features.ts）。proxy 在 render 前判斷，
// 功能關掉的頁面回**真的** HTTP 404。
//
// 為什麼在 proxy：`(public)/loading.tsx` 讓整個前台一開始就以 200 串流，頁面裡的 `notFound()`
// 只能補 noindex（soft 404，見 ARCHITECTURE「notFound() 在 (public) 下回 200」）。而且以前只有
// /contact 在頁面裡檢查開關，其他功能被關掉時頁面照樣渲染、打 API 拿到 404 後直接掉進錯誤頁。
//
// 與 site-nav.ts / home-features.ts 的 `feature` 欄一致（有測試對照，新增頁面兩邊一起加）。

interface Rule {
    prefix: string;
    /** 任一個開著就放行 */
    features: readonly string[];
    /** 只比對完全相同的路徑（hub 頁） */
    exact?: boolean;
}

const RULES: readonly Rule[] = [
    { prefix: '/blogs', features: ['blog'] },
    { prefix: '/vocab', features: ['vocab'] },
    { prefix: '/vocab-ja', features: ['vocab'] },
    { prefix: '/contact', features: ['message'] },
    { prefix: '/games', features: ['games'] },
    // /tools 首頁：一般工具全關但排班還開著時仍有東西可看（site-nav 的 hub 連結也是這樣判斷）
    { prefix: '/tools', features: ['tools', 'roster'], exact: true },
    { prefix: '/tools/roster', features: ['roster'] },
    { prefix: '/tools', features: ['tools'] },
    { prefix: '/portfolio', features: ['portfolio'] },
    { prefix: '/food-log', features: ['food_log'] },
];

/**
 * `path` 是去掉語系前綴的路徑（`/tools/roster`、`/`）。回傳需要的功能（任一開著即可），
 * 不受開關控制的路徑回 null。規則依序比對、第一條命中的生效（精確的放前面）
 */
export function requiredFeatures(path: string): readonly string[] | null {
    for (const rule of RULES) {
        const hit = rule.exact
            ? path === rule.prefix
            : path === rule.prefix || path.startsWith(`${rule.prefix}/`);
        if (hit) return rule.features;
    }
    return null;
}

/** 這個路徑在本 instance 是否開著（enabled 來自 resolveEnabledFeatures，null = 全開）。proxy 與 sitemap 共用 */
export function isPathEnabled(path: string, enabled: string[] | null): boolean {
    const need = requiredFeatures(path);
    return !need || enabled === null || need.some(f => enabled.includes(f));
}
