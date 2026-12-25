// 翻譯檔依頁拆開：`messages/zh-TW.json?base` 是外框與部落格用的，`?page={路徑}` 是那一頁另外要的。
// 每頁要哪些從程式裡的 `useTranslations("X")` 自動找，不用登記；打包完再用實際的引用關係核對一次，漏了就讓打包失敗。
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
const frontend = path.resolve(here, "../../frontend");
const dir = path.join(frontend, "messages");
const MAIN = path.join(here, "main.tsx");
const FILE = /\/messages\/([\w-]+)\.json\?(?:base|page=(.+))$/;

export const locales = readdirSync(dir).map((f) => f.replace(/\.json$/, ""));

/** 這個檔案用到的翻譯區塊。名稱由外面傳進來的元件，參數一律叫 `namespace`，在傳入的那一邊寫成字串 */
function namespacesIn(file, code) {
    const found = new Set();
    for (const [call, arg] of code.matchAll(/(?<!function )\b(?:use|get)Translations\(\s*([^)]*?)\s*\)/g)) {
        const name = /^(?:\{.*\bnamespace:\s*)?["'](\w+)["']/.exec(arg)?.[1];
        if (name) found.add(name);
        else if (!/^(?:namespace|\{.*\bnamespace\s*\})$/.test(arg)) throw new Error(`${file}：${call} 看不出是哪一塊翻譯，請直接寫字串`);
    }
    for (const [, name] of code.matchAll(/\bnamespace(?:=|:\s*)["'](\w+)["'](?!\s*\|)/g)) found.add(name);
    const variable = /\bnamespace=\{[^}]*\}/.exec(code);
    if (variable) throw new Error(`${file}：${variable[0]} 看不出是哪一塊翻譯，請直接寫字串`);
    return found;
}

function resolve(from, id) {
    const base = id.startsWith("@/") ? path.join(frontend, id.slice(2)) : id.startsWith(".") ? path.resolve(path.dirname(from), id) : null;
    if (!base) return null;
    return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]
        .find((f) => /\.tsx?$/.test(f) && statSync(f, { throwIfNoEntry: false })?.isFile()) ?? null;
}

/** 只有打包時會掃，掃的時候檔案不會變，結果留著重用 */
const scanned = new Map();
function scan(file) {
    if (!scanned.has(file)) {
        const code = readFileSync(file, "utf8");
        const imports = [...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)].map(([, id]) => resolve(file, id)).filter(Boolean);
        scanned.set(file, { names: namespacesIn(file, code), imports });
    }
    return scanned.get(file);
}

/** 從這些檔案一路往下，會用到的全部翻譯區塊 */
function collect(files) {
    const seen = new Set();
    const found = new Set();
    const queue = [...files];
    while (queue.length) {
        const file = queue.pop();
        if (seen.has(file)) continue;
        seen.add(file);
        const { names, imports } = scan(file);
        for (const name of names) found.add(name);
        queue.push(...imports);
    }
    return found;
}

/** 頁面除了 `?base` 之外還要的翻譯區塊 */
function extra(files) {
    const base = collect([MAIN]);
    return [...collect(files)].filter((name) => !base.has(name)).sort();
}

/**
 * @param routes 目前全部頁面的 `{ path, files }`，`files` 是 page／layout／loading 的完整路徑
 * @param dev 開發時不拆，`?base` 就是整份：改了元件不會重算，拆了反而會缺字
 */
export function messagesPlugin(routes, dev) {
    const pick = (locale, names) => {
        const all = JSON.parse(readFileSync(path.join(dir, `${locale}.json`), "utf8"));
        const missing = names.filter((name) => !(name in all));
        if (missing.length) throw new Error(`messages/${locale}.json 沒有 ${missing.join("、")}`);
        return Object.fromEntries(names.map((name) => [name, all[name]]));
    };
    return {
        name: "messages-by-page",
        enforce: "pre",
        load(id) {
            const [, locale, page] = FILE.exec(id) ?? [];
            if (!locale) return;
            // 用 JSON.parse：這麼大的物件，瀏覽器解析字串比解析程式快
            const module = (data) => ({ code: `export default JSON.parse(${JSON.stringify(JSON.stringify(data))})`, moduleType: "js" });
            if (dev) return module(JSON.parse(readFileSync(path.join(dir, `${locale}.json`), "utf8")));
            const names = page ? extra(routes().find((r) => r.path === page).files) : [...collect([MAIN])].sort();
            return module(pick(locale, names));
        },
        /** 上面是看原始碼文字猜的；這裡用打包工具實際的引用關係核對 */
        generateBundle() {
            const reach = (from) => {
                const seen = new Set();
                const queue = [...from];
                while (queue.length) {
                    const id = queue.pop();
                    if (seen.has(id) || id === "\0routes" || id.includes("/node_modules/")) continue;
                    seen.add(id);
                    const info = this.getModuleInfo(id);
                    queue.push(...(info?.importedIds ?? []), ...(info?.dynamicallyImportedIds ?? []));
                }
                return [...seen].filter((id) => /^\/.*\.tsx?$/.test(id));
            };
            const check = (label, from, has) => {
                for (const file of reach(from)) {
                    for (const name of scan(file).names) {
                        if (!has.has(name)) throw new Error(`${label} 少了翻譯 ${name}（${path.relative(frontend, file)} 要用）`);
                    }
                }
            };
            const base = collect([MAIN]);
            check("外框", [MAIN], base);
            for (const { path: page, files } of routes()) check(page, files, new Set([...base, ...extra(files)]));
        },
    };
}

/** 路由表裡這一頁的翻譯檔；`null` = 不用另外抓 */
export function messagesOf(page, files) {
    if (!page.startsWith("/[locale]") || !extra(files).length) return "null";
    return `{ ${locales.map((l) => `${JSON.stringify(l)}: () => import(${JSON.stringify(`@/messages/${l}.json?page=${page}`)})`).join(", ")} }`;
}
