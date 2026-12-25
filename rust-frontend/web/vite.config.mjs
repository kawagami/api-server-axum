// 前後台 React 打包（瀏覽器用）與預先產生 HTML 的程式（`--ssr`，見 prerender.tsx）。
// 套件全部用 frontend/node_modules 的，這裡不另外裝；用 build-web.sh 執行
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
const frontend = path.resolve(here, "../../frontend");
const require = createRequire(path.join(frontend, "package.json"));
const tailwind = require("@tailwindcss/postcss");
const shim = (name) => path.join(here, "shims", name);

/** 部落格的 HTML 由 Rust 產生（src/page.rs）；404 由路由器處理 */
const NOT_ROUTES = ["[locale]/(public)/blogs", "admin/(main)/[...missing]"];

const FRAMES = ["admin", "admin/(main)", "[locale]", "[locale]/(public)"];

/** 掃 frontend/app 的 page.tsx 產生路由表，新頁面不用另外登記 */
function routes() {
    const app = path.join(frontend, "app");
    const files = new Set(readdirSync(app, { recursive: true, encoding: "utf8" }).map((f) => f.split(path.sep).join("/")));
    const pages = [...files].filter((f) => /(^|\/)page\.tsx$/.test(f)).map((f) => path.posix.dirname(f))
        .filter((dir) => !NOT_ROUTES.some((skip) => dir === skip || dir.startsWith(`${skip}/`)));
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
        const layouts = up.filter((d) => !FRAMES.includes(d) && files.has(`${d}/layout.tsx`)).map((d) => load(d, "layout.tsx"));
        return `{ pattern: /^\\/${pattern}\\/?$/, params: ${JSON.stringify(params)}, path: ${JSON.stringify("/" + url.join("/"))}, page: ${load(dir, "page.tsx")}, layouts: [${layouts}], loading: ${loading ? load(loading, "loading.tsx") : "null"} }`;
    };
    // 固定網址排在有參數的前面
    const sorted = pages.sort((a, b) => (a.match(/\[/g) ?? []).length - (b.match(/\[/g) ?? []).length || a.localeCompare(b));
    return `export default [\n${sorted.map(entry).join(",\n")}\n];`;
}

const alias = {
    "next/link": shim("link.ts"),
    "next/image": shim("image.tsx"),
    "next/navigation": shim("navigation.tsx"),
    "next/cache": shim("server.ts"),
    "next/headers": shim("server.ts"),
    "next-intl/server": shim("intl.ts"),
    "server-only": shim("empty.ts"),
    "client-only": shim("empty.ts"),
    jose: shim("jose.ts"),
    "@/i18n/navigation": shim("i18n-navigation.tsx"),
    "@/libs/backend": shim("backend.ts"),
    "@/libs/admin-queries": shim("admin-queries.ts"),
    "@/api/github": shim("github.ts"),
    "@/api/images.actions": shim("images-actions.ts"),
    "@/actions/auth": shim("logout.ts"),
    "@/app/admin/login/actions": shim("logout.ts"),
};

export default ({ isSsrBuild }) => ({
    root: here,
    base: "/assets/",
    publicDir: false,
    css: { postcss: { plugins: [tailwind({ base: here })] } },
    define: { "process.env.NODE_ENV": '"production"', "process.env.JWT_SECRET": '""', "process.env.WS_URL": '""', "process.env.API_URL": '""', "process.env.GITHUB_REPO": "undefined", "process.env.API_PUBLIC_URL": "globalThis.apiPublicUrl" },
    plugins: [{
        // 本目錄的檔案找不到 node_modules，套件改從 frontend 找
        name: "frontend-packages",
        enforce: "pre",
        resolveId(id, importer) {
            if (id === "virtual:routes") return "\0routes";
            if (id === "react/jsx-runtime" && importer !== shim("jsx-runtime.ts")) return shim("jsx-runtime.ts");
            if (/^[a-z@][^:]*$/i.test(id) && !id.startsWith("@/") && (importer?.startsWith(here) || importer === "\0routes")) {
                return this.resolve(id, path.join(frontend, "package.json"), { skipSelf: true });
            }
        },
        load(id) {
            if (id === "\0routes") return routes();
        },
    }],
    resolve: {
        alias: [
            // 首頁的最新文章由 Rust 填（src/page.rs），這裡只留位置
            ...(isSsrBuild ? [{ find: "./latest-posts", replacement: shim("slot.tsx") }] : []),
            ...Object.entries(alias).map(([find, replacement]) => ({ find: new RegExp(`^${find}$`), replacement })),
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
            // "use client" / "use server" 是給 Next.js 看的，這裡沒有意義
            onwarn: (warning, warn) => { if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning); },
        },
    },
});
