// 開發伺服器（dev.sh）。`/assets/` 由 Vite 即時編譯，其餘全部轉給本機的 Rust 程式，
// 所以 HTML、登入、API 轉送、轉址都跟正式站是同一套；這裡只把 HTML 引用的打包檔換成即時的版本。
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
const root = path.resolve(here, "..");
const frontend = path.resolve(root, "../frontend");
const RUST = "127.0.0.1:8091";
/** 編進執行檔的檔案：改了要重編 */
const COMPILED = [path.join(root, "src"), path.join(root, "Cargo.toml"), path.join(frontend, "messages")];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** 編譯並執行 Rust 程式；`restart` 編譯失敗時沿用舊的，畫面不會斷 */
function rustServer(log) {
    let child;
    let running = Promise.resolve(false);
    /** 重啟的空檔，請求等它好了再轉過去 */
    let gap = Promise.resolve();
    const build = () => new Promise((done) => spawn("cargo", ["build", "--quiet"], { cwd: root, stdio: "inherit" }).on("close", (code) => done(code === 0)));
    const stop = () => new Promise((done) => {
        if (!child || child.exitCode !== null || child.signalCode) return done();
        child.once("close", done);
        child.kill("SIGKILL"); // 不等處理中的請求
    });
    async function start() {
        log("編譯 Rust…");
        if (!await build()) {
            log("Rust 編譯失敗，修好存檔會自動重試");
            return false;
        }
        let up;
        gap = new Promise((done) => { up = done; });
        try {
            return await launch();
        } finally {
            up();
        }
    }
    async function launch() {
        await stop();
        child = spawn(path.join(root, "target/debug/rust-frontend"), { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, LISTEN: RUST } });
        for (let i = 0; i < 50; i++) {
            if (child.exitCode !== null) return false;
            if (await fetch(`http://${RUST}/health`).then((r) => r.ok, () => false)) {
                log("Rust 已啟動");
                return true;
            }
            await sleep(100);
        }
        return false;
    }
    process.on("exit", () => child?.kill("SIGKILL"));
    for (const signal of ["SIGINT", "SIGHUP"]) process.on(signal, () => process.exit());
    return { restart: () => (running = running.then(start)), ready: () => gap };
}

/** 打包檔換成即時編譯的；樣式另外先載，不然 JS 跑起來之前畫面沒有樣式 */
function toDev(html) {
    return html
        .replace(/<link rel="modulepreload"[^>]*>/g, "")
        .replace(/<link rel="stylesheet" href="\/assets\/[^>]*>/g, "")
        .replace(/<script type="module" src="\/assets\/[^>]*><\/script>/, [
            `<link rel="stylesheet" href="/assets/style.css" id="first-style">`,
            ...["@vite/client", "@id/virtual:react-refresh", "main.tsx"].map((src) => `<script type="module" src="/assets/${src}"></script>`),
        ].join(""));
}

/** @param isPage 這個路徑有沒有 page.tsx */
export function devServer(isPage) {
    return {
        name: "rust-dev-server",
        apply: "serve",
        config: () => ({
            server: {
                fs: { allow: [here, frontend] },
                proxy: {
                    "^/(?!assets/)": {
                        target: `http://${RUST}`,
                        selfHandleResponse: true,
                        configure(proxy) {
                            proxy.on("proxyRes", (from, req, res) => {
                                const headers = { ...from.headers };
                                if (!headers["content-type"]?.startsWith("text/html")) {
                                    res.writeHead(from.statusCode, headers);
                                    return void from.pipe(res);
                                }
                                const parts = [];
                                from.on("data", (part) => parts.push(part)).on("end", () => {
                                    let html = toDev(Buffer.concat(parts).toString());
                                    let status = from.statusCode;
                                    // 剛新增的頁面還沒打包，Rust 不認得；交給瀏覽器畫
                                    if (status === 404 && isPage(new URL(req.url, "http://dev").pathname)) {
                                        status = 200;
                                        html = html.replace("&quot;notFound&quot;:true", "&quot;notFound&quot;:false");
                                    }
                                    delete headers["content-length"];
                                    delete headers["transfer-encoding"];
                                    res.writeHead(status, headers);
                                    res.end(html);
                                });
                            });
                        },
                    },
                },
            },
        }),
        // plugin-react 指名要預載的套件從這裡找不到（在 frontend/node_modules）；用到時 Vite 自己會找到，清掉免得每次警告
        configResolved: (config) => { config.optimizeDeps.include = []; },
        resolveId: (id) => (id === "virtual:react-refresh" ? "\0react-refresh" : undefined),
        // @vitejs/plugin-react 平常把這段寫成行內程式，過不了 CSP
        load: (id) => (id === "\0react-refresh" ? `import { injectIntoGlobalHook } from "/@react-refresh";
injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
// main.tsx 載好後有自己會更新的一份，留著兩份的話刪掉的樣式還會生效
addEventListener("load", () => document.getElementById("first-style")?.remove());` : undefined),
        async configureServer(server) {
            const log = (message) => server.config.logger.info(message, { timestamp: true });
            if (!existsSync(path.join(root, "static/web/manifest.json"))) throw new Error("第一次要先跑 build-web.sh（用 dev.sh 啟動會自動跑）");
            const rust = rustServer(log);
            server.middlewares.use((req, res, next) => void rust.ready().then(() => next()));
            const reload = () => server.ws.send({ type: "full-reload" });
            server.watcher.add([...COMPILED, path.join(frontend, "app")]);
            let timer;
            server.watcher.on("all", (event, file) => {
                if (COMPILED.some((dir) => file === dir || file.startsWith(dir + path.sep)) && event !== "addDir") {
                    clearTimeout(timer);
                    timer = setTimeout(() => rust.restart().then((ok) => { if (ok) reload(); }), 200);
                }
                // 新增或刪除頁面：路由表要重掃
                if ((event === "add" || event === "unlink") && /[\\/](page|layout|loading)\.tsx$/.test(file)) {
                    const routes = server.moduleGraph.getModuleById("\0routes");
                    if (routes) server.moduleGraph.invalidateModule(routes);
                    reload();
                }
            });
            await rust.restart();
        },
    };
}
