import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SCOPED_MESSAGES, globalMessages, segmentMessages, type ScopedSegment } from "./i18n-scopes";

const ROOT = path.resolve(__dirname, "..");
const PUBLIC = path.join(ROOT, "app/[locale]/(public)");
const SEGMENTS = Object.keys(SCOPED_MESSAGES) as ScopedSegment[];

/**
 * 不屬於任何 segment、但只被某一組 segment render 的共用目錄（相對 `(public)`）→ 那組 segment 的路徑前綴。
 * 這些目錄用到的 scoped namespace，該前綴下每個 segment 都要有。
 */
const SHARED_DIRS: Record<string, string> = {
    "games/_shared": "games/",
};

function sourceFiles(dir: string): string[] {
    return (readdirSync(dir, { recursive: true }) as string[])
        .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
        .map((f) => path.join(dir, f));
}

/** 檔案裡 `useTranslations('Ns')` / `useTranslations<"Ns">` 用到的 namespace（只取第一段） */
function usedNamespaces(file: string): string[] {
    const src = readFileSync(file, "utf8");
    return [...src.matchAll(/useTranslations\s*(?:\(\s*|<\s*)['"]([A-Za-z]+)/g)].map((m) => m[1]);
}

const scopedNs = new Set<string>(Object.values(SCOPED_MESSAGES).flat());
const allFiles = ["app", "components", "hooks", "libs"].flatMap((d) => sourceFiles(path.join(ROOT, d)));

describe("SCOPED_MESSAGES", () => {
    it.each(SEGMENTS)("%s 有掛 <ScopedMessages> 的 layout", (seg) => {
        const layout = path.join(PUBLIC, seg, "layout.tsx");
        expect(existsSync(layout)).toBe(true);
        expect(readFileSync(layout, "utf8")).toContain(`segment="${seg}"`);
    });

    it("scoped namespace 只在提供它的 segment（或列明的共用目錄）裡被 useTranslations", () => {
        const violations: string[] = [];
        for (const file of allFiles) {
            const used = usedNamespaces(file).filter((ns) => scopedNs.has(ns));
            if (used.length === 0) continue;
            const rel = path.relative(PUBLIC, file).split(path.sep).join("/");
            const seg = SEGMENTS.find((s) => rel.startsWith(`${s}/`));
            const shared = Object.keys(SHARED_DIRS).find((d) => rel.startsWith(`${d}/`));
            for (const ns of used) {
                if (seg) {
                    if (!(SCOPED_MESSAGES[seg] as readonly string[]).includes(ns)) violations.push(`${rel}: ${ns} 不在 ${seg}`);
                } else if (shared) {
                    for (const s of SEGMENTS.filter((s) => s.startsWith(SHARED_DIRS[shared]))) {
                        if (!(SCOPED_MESSAGES[s] as readonly string[]).includes(ns)) violations.push(`${rel}: ${s} 缺 ${ns}`);
                    }
                } else {
                    violations.push(`${path.relative(ROOT, file)}: ${ns} 是 scoped namespace，但檔案不在任何 segment 內`);
                }
            }
        }
        expect(violations).toEqual([]);
    });

    it("跨 segment import 元件時，引用方要涵蓋被引用 segment 的 namespace（如 vocab-ja → vocab）", () => {
        const violations: string[] = [];
        for (const seg of SEGMENTS) {
            const dir = path.join(PUBLIC, seg);
            for (const file of sourceFiles(dir)) {
                for (const m of readFileSync(file, "utf8").matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
                    const target = path.relative(PUBLIC, path.resolve(path.dirname(file), m[1])).split(path.sep).join("/");
                    const other = SEGMENTS.find((s) => s !== seg && !s.startsWith(`${seg}/`) && target.startsWith(`${s}/`));
                    if (!other) continue;
                    const missing = SCOPED_MESSAGES[other].filter((ns) => !(SCOPED_MESSAGES[seg] as readonly string[]).includes(ns));
                    if (missing.length) violations.push(`${seg} import ${target}，缺 ${missing.join(", ")}`);
                }
            }
        }
        expect(violations).toEqual([]);
    });

    it("globalMessages 扣掉所有 scoped namespace、segmentMessages 只取該段", () => {
        const all = { Header: { a: "1" }, Colony: { b: "2" }, Vocab: { c: "3" } };
        expect(globalMessages(all)).toEqual({ Header: { a: "1" } });
        expect(segmentMessages(all, "vocab")).toEqual({ Vocab: { c: "3" } });
    });
});
