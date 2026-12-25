// 前後台 React 打包（瀏覽器用）與預先產生 HTML 的程式（`--ssr`，見 prerender.tsx）。
// `vite` 不帶 build 是開發伺服器，見 dev.mjs。套件全部用 frontend/node_modules 的，這裡不另外裝；用 build-web.sh 執行
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import path from "node:path";
import { devServer } from "./dev.mjs";
import { messagesOf, messagesPlugin } from "./messages.mjs";

const here = import.meta.dirname;
const frontend = path.resolve(here, "../../frontend");
const require = createRequire(path.join(frontend, "package.json"));
const tailwind = require("@tailwindcss/postcss");

const FRAMES = ["admin", "admin/(main)", "[locale]", "[locale]/(public)"];

/** 掃 frontend/app 的 page.tsx，新頁面不用另外登記。部落格不在裡面：HTML 由 Rust 產生（src/page.rs），互動由 blog.tsx 接手 */
function scan() {
    const app = path.join(frontend, "app");
    const files = new Set(readdirSync(app, { recursive: true, encoding: "utf8" }).map((f) => f.split(path.sep).join("/")));
    const pages = [...files].filter((f) => /(^|\/)page\.tsx$/.test(f)).map((f) => path.posix.dirname(f));
    const escape = (s) => s.replace(/[.*+?^${}()|\\]/g, "\\$&");
    const entry = (dir) => {
        const segments = dir.split("/");
        const up = segments.map((_, i) => segments.slice(0, segments.length - i).join("/"));
        const near = (file) => up.find((d) => files.has(`${d}/${file}`));
        const url = segments.filter((s) => !s.startsWith("("));
        const params = url.filter((s) => s.startsWith("[")).map((s) => s.slice(1, -1));
        const pattern = url.map((s) => (s === "[locale]" ? "(zh-TW|ja|en)" : s.startsWith("[") ? "([^/]+)" : escape(s))).join("\\/");
        const load = (d, file) => `() => import(${JSON.stringify(`@/app/${d}/${file.replace(/\.tsx$/, "")}`)})`;
        const loading = near("loading.tsx");
        // 由內到外；最外面幾層是外框，在 site.tsx 直接引用
        const layoutDirs = up.filter((d) => !FRAMES.includes(d) && files.has(`${d}/layout.tsx`));
        const layouts = layoutDirs.map((d) => load(d, "layout.tsx"));
        const route = "/" + url.join("/");
        const sources = [`${dir}/page.tsx`, ...layoutDirs.map((d) => `${d}/layout.tsx`), ...(loading ? [`${loading}/loading.tsx`] : [])].map((f) => path.join(app, f));
        const code = (dev) => `{ pattern: /^\\/${pattern}\\/?$/, params: ${JSON.stringify(params)}, path: ${JSON.stringify(route)}, messages: ${dev ? "null" : messagesOf(route, sources)}, page: ${load(dir, "page.tsx")}, layouts: [${layouts}], loading: ${loading ? load(loading, "loading.tsx") : "null"} }`;
        return { code, path: route, files: sources, pattern: new RegExp(`^\\/${pattern}\\/?$`) };
    };
    // 固定網址排在有參數的前面
    const sorted = pages.sort((a, b) => (a.match(/\[/g) ?? []).length - (b.match(/\[/g) ?? []).length || a.localeCompare(b));
    return sorted.map(entry);
}
const routes = (dev) => `export default [\n${scan().map((r) => r.code(dev)).join(",\n")}\n];`;

export default async ({ command, isSsrBuild }) => ({
    root: here,
    cacheDir: path.resolve(here, "../target/vite"),
    base: "/assets/",
    publicDir: false,
    server: { port: 3000, strictPort: true },
    // 開發時要先轉換的套件從這兩支開始找；JSX 那支是編譯時才引入的，不列就掃不到，頁面會整個畫不出來
    optimizeDeps: { entries: ["main.tsx", "jsx-dev-runtime.ts"] },
    css: { postcss: { plugins: [tailwind({ base: here })] } },
    define: { "process.env.NODE_ENV": command === "serve" ? '"development"' : '"production"' },
    plugins: [...(command === "serve" ? [
        devServer((url) => scan().some((r) => r.pattern.test(url))),
        // main.tsx 只能跑一次，改到它（含 page.tsx 這種不只匯出元件的檔案）就整頁重載
        (await import(require.resolve("@vitejs/plugin-react"))).default({ exclude: [/\/node_modules\//, path.join(here, "main.tsx")] }),
    ] : []), messagesPlugin(scan, command === "serve"), {
        // 本目錄的檔案找不到 node_modules，套件改從 frontend 找
        name: "frontend-packages",
        enforce: "pre",
        resolveId(id, importer) {
            if (id === "virtual:routes") return "\0routes";
            for (const name of ["jsx-runtime", "jsx-dev-runtime"]) {
                if (id === `react/${name}` && importer !== path.join(here, `${name}.ts`)) return path.join(here, `${name}.ts`);
            }
            if (/^[a-z@][^:]*$/i.test(id) && !id.startsWith("@/") && (importer?.startsWith(here) || importer === "\0routes")) {
                return this.resolve(id, path.join(frontend, "package.json"), { skipSelf: true });
            }
        },
        load(id) {
            if (id === "\0routes") return routes(command === "serve");
        },
    }],
    resolve: {
        alias: [
            // 首頁的最新文章由 Rust 填（src/page.rs），這裡只留位置
            ...(isSsrBuild ? [{ find: "./latest-posts", replacement: path.join(here, "slot.tsx") }] : []),
            { find: /^@\//, replacement: `${frontend}/` },
        ],
        dedupe: ["react", "react-dom"],
    },
    // 全部打進去：產生 HTML 的程式不在 frontend 底下，執行時找不到 node_modules
    ssr: { noExternal: true },
    build: {
        outDir: path.resolve(here, isSsrBuild ? "../target/prerender" : "../static/web"),
        emptyOutDir: true,
        manifest: isSsrBuild ? false : "manifest.json",
        assetsDir: "",
        minify: isSsrBuild ? false : undefined,
        rollupOptions: {
            input: path.join(here, isSsrBuild ? "prerender.tsx" : "main.tsx"),
            // 有些套件檔頭的 "use client" 在這裡沒有意義
            onwarn: (warning, warn) => { if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning); },
        },
    },
});
