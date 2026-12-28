// 站內路由器：換頁、重抓、連結。頁面怎麼載入由 web-server/web/main.tsx 給（`loadFirst` 的設定）
import {
    createContext, Fragment, startTransition, Suspense, use, useCallback, useContext, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useState,
    type AnchorHTMLAttributes, type ReactNode,
} from "react";
import { boot } from "./boot";
import { Interrupt } from "./interrupt";

let leaving = false;

/** 整頁離開中：永遠不完成，按鈕才會一直轉圈到新頁面出現。先決定的目的地算數，之後的不蓋過去 */
export function leavePage(href: string): Promise<never> {
    if (!leaving) {
        leaving = true;
        const url = toUrl(href);
        // 網址沒變又帶錨點時，assign 只會捲動、不會重新載入
        if (url.hash && url.href === window.location.href) window.location.reload();
        else window.location.assign(href);
        // 使用者可能在「要離開嗎」按了取消
        setTimeout(() => { leaving = false; arrived(); }, 3000);
    }
    return new Promise<never>(() => {});
}

/** `work` 做完才離開。這段期間其他請求回 401（登出後的輪詢）不能搶先把人帶去別的網址 */
export async function leaveAfter(work: Promise<unknown>, href: string): Promise<never> {
    leaving = true;
    try {
        await work;
    } finally {
        leaving = false;
    }
    return leavePage(href);
}

// ── 路由 ────────────────────────────────────────────────────────────────────

export interface LoadedPage {
    title: string;
    /** `first`：整個網站剛打開的那一頁 */
    render: (first: boolean) => ReactNode | Promise<ReactNode>;
    /** 等資料時的骨架（只有 `stream` 的第一頁用得到） */
    loading: ReactNode;
    /** 套哪一個外框：後台、各語系的前台、或不套 */
    frame: string | null;
    /** 第一頁先出外框與骨架。公開頁不用：伺服器送來的 HTML 已經有內容，等齊了再接手 */
    stream: boolean;
    /** 伺服器轉址後的最終網址（標籤的舊網址、超過的頁碼），給了就用它取代網址列；沒給就是點的那個 */
    href?: string;
}
export interface RouterConfig {
    /** `null` = 這裡沒有這一頁，交給伺服器 */
    find: (url: URL, first: boolean) => (() => Promise<LoadedPage>) | null;
    /** 外框只載一次，換頁時不重掛 */
    frame: (key: string, children: ReactNode) => Promise<ReactNode>;
    notFound: (frame: string | null) => ReactNode | Promise<ReactNode>;
    error: (error: unknown, retry: () => void, fullscreen: boolean) => ReactNode;
    /** 換到這一頁之後（標題、語系） */
    shown: (view: View) => void;
}

export interface View {
    href: string;
    key: number;
    title: string;
    frameKey: string | null;
    frame: ReactNode;
    body: ReactNode;
}
type Commit = "push" | "replace";
interface Nav {
    view: View | Promise<View>;
    commit: Commit;
    /** 上一頁／下一頁：回到離開時的捲動位置 */
    scrollTo?: number;
}

let config: RouterConfig;
/** 路由器掛載之前的換頁（第一頁載入中就被轉走）先記著，掛載後補做 */
let early: Nav | null = null;
let setNav = (nav: Nav): void => { early = nav; };
let current: View | null = null;
const frames = new Map<string, Promise<ReactNode>>();
let lastKey = 0;

const ViewContext = createContext<Pick<View, "href" | "key" | "body"> | null>(null);
const useView = () => {
    const view = useContext(ViewContext);
    if (!view) throw new Error("router 還沒掛載");
    return view;
};

const toUrl = (href: string) => new URL(href, window.location.href);
const hrefOf = (url: { pathname: string; search: string }) => url.pathname + url.search;
const find = (url: URL) => (url.origin === window.location.origin ? config.find(url, false) : null);

export function Outlet() {
    const view = useView();
    return <div key={view.key} className="contents">{view.body}</div>;
}

/**
 * 頁面內容。第一次開頁是還沒到的 Promise（顯示骨架），之後是現成的內容。
 * 兩種情況必須是同一個元件結構：不同的話 `refresh()` 會讓整頁重新掛載，編輯器裡剛打的字就沒了
 */
function Body({ content, loading }: { content: ReactNode | Promise<ReactNode>; loading: ReactNode }) {
    return <Suspense fallback={loading}><Content content={content} /></Suspense>;
}
function Content({ content }: { content: ReactNode | Promise<ReactNode> }) {
    return content instanceof Promise ? use(content) : content;
}

function frameOf(key: string | null): ReactNode | Promise<ReactNode> {
    if (key === null) return null;
    let frame = frames.get(key);
    if (!frame) {
        frame = config.frame(key, <Outlet />);
        frame.catch(() => frames.delete(key));
        frames.set(key, frame);
    }
    return frame;
}

/** 下載不到的程式檔（Vite 丟出錯誤前會先發這個事件） */
const missingFiles = new WeakSet<object>();
if (!import.meta.env.SSR) {
    window.addEventListener("vite:preloadError", (e) => { missingFiles.add((e as Event & { payload: Error }).payload); });
}

/** 分頁開著的時候網站更新過：舊檔名已經不在伺服器上，要整頁重新載入。伺服器沒回應的話不算，留在原頁顯示錯誤 */
async function isOutdated(e: unknown): Promise<boolean> {
    if (!(e instanceof Error) || !missingFiles.has(e)) return false;
    return fetch("/health", { cache: "no-store" }).then((res) => res.ok, () => false);
}

/** 載入一頁。失敗也會完成（內容是錯誤畫面），不會丟錯 */
async function load(url: URL, first = false): Promise<View> {
    if (!first) boot.me = null; // 權限可能變了，每次換頁都重新確認
    const key = ++lastKey;
    const open = first ? config.find(url, true) : find(url);
    if (!open) return leavePage(url.href);
    const view = { href: hrefOf(url), key, title: "" };
    const retry = () => go(load(url), "replace");
    let redirected: Promise<View> | null = null;

    const body = async ({ render, frame, stream }: LoadedPage): Promise<ReactNode> => {
        try {
            return await render(first);
        } catch (e) {
            // 剛打開的頁面不重載：檔案真的壞掉時會無限重來
            if (!first && await isOutdated(e)) return leavePage(url.href);
            if (!(e instanceof Interrupt)) return config.error(e, retry, false);
            if (e.url === undefined) return config.notFound(frame);
            const target = toUrl(e.url);
            if (!find(target)) return leavePage(target.href);
            redirected = load(target);
            if (first && stream) go(redirected, "replace");
            return null;
        }
    };

    try {
        const page = await open();
        const streaming = first && page.stream;
        // 並行：外框與頁面各自要抓的資料互不相依
        const content = body(page);
        const frame = await frameOf(page.frame);
        const inner = <Body loading={page.loading} content={streaming ? content : await content} />;
        if (redirected && !streaming) return redirected;
        return { ...view, href: page.href ?? view.href, title: page.title, frameKey: page.frame, frame, body: inner };
    } catch (e) {
        if (!first && await isOutdated(e)) return leavePage(url.href);
        return { ...view, frameKey: null, frame: null, body: config.error(e, retry, true) };
    }
}

/** 還沒換完的那一頁。這時重抓目前頁面會蓋掉換頁（人被留在舊頁），所以記在 `overdue`，換完再抓 */
let navigating: Promise<View> | null = null;
let overdue: { withFrame: boolean } | null = null;

function arrived() {
    navigating = null;
    const request = overdue;
    overdue = null;
    if (request) revalidate(request.withFrame);
}

function go(view: Promise<View>, commit: Commit, scrollTo?: number) {
    navigating = view;
    startTransition(() => setNav({ view, commit, scrollTo }));
}

export function navigate(href: string, replace = false) {
    const url = toUrl(href);
    // 登入頁由伺服器決定要不要直接送進後台；在瀏覽器裡換的話，登入後又會停在登入頁
    if (url.pathname === "/admin/login") return go(leavePage(url.href), "replace");
    // 按上一頁、頁面還沒到時，網址已經是新的、畫面還是舊的：不算同一頁
    const halfway = navigating !== null && current?.href.split("#")[0] !== hrefOf(url);
    if (hrefOf(url) === hrefOf(window.location) && current && !halfway && find(url)) {
        navigating = null; // 換頁途中又點了目前這一頁 = 不去了
        // 同一個網址不重掛：只差錨點就交給瀏覽器捲動，否則重抓資料
        if (url.hash && url.hash !== window.location.hash) window.location.hash = url.hash;
        else revalidate(false);
        return;
    }
    go(load(url).then((view) => ({ ...view, href: view.href + url.hash })), replace ? "replace" : "push");
}

let queued: { withFrame: boolean } | null = null;

/**
 * 重抓目前頁面的資料，畫面上的編輯狀態保留。失敗就維持原樣 —— 不能因為重抓失敗把編輯器換成錯誤頁。
 * 同一輪裡叫好幾次只抓一次
 */
export function revalidate(withFrame: boolean) {
    if (navigating) {
        overdue = { withFrame: withFrame || !!overdue?.withFrame };
        return;
    }
    if (queued) {
        queued.withFrame ||= withFrame;
        return;
    }
    const request = (queued = { withFrame });
    const view = Promise.resolve().then(async (): Promise<View> => {
        queued = null;
        const now = current;
        const url = toUrl(window.location.href);
        const open = now && find(url);
        if (!now || !open) return now ?? new Promise<never>(() => {});
        boot.me = null;
        if (request.withFrame) frames.clear();
        try {
            const page = await open();
            const [body, frame] = await Promise.all([page.render(false), frameOf(page.frame)]);
            return { ...now, href: hrefOf(url) + url.hash, title: page.title, frame, body: <Body loading={page.loading} content={body} /> };
        } catch (e) {
            return e instanceof Interrupt && e.url !== undefined ? leavePage(e.url) : now;
        }
    });
    startTransition(() => setNav({ view, commit: "replace" }));
}

const router = {
    push: (href: string) => navigate(href),
    replace: (href: string) => navigate(href, true),
    refresh: () => revalidate(false),
    back: () => window.history.back(),
    prefetch: () => {},
};

export const useRouter = () => router;
export const usePathname = () => useView().href.split(/[?#]/)[0];
export function useSearchParams(): URLSearchParams {
    const { href } = useView();
    return useMemo(() => new URLSearchParams(href.split("#")[0].split("?")[1] ?? ""), [href]);
}

function Screen({ nav, children }: { nav: Nav; children: ReactNode }) {
    const view = nav.view instanceof Promise ? use(nav.view) : nav.view;
    // 要早於子元件的 effect：它們會讀 window.location
    useInsertionEffect(() => {
        const changed = current !== null && current.key !== view.key;
        current = view;
        config.shown(view);
        if (view.href.split("#")[0] !== hrefOf(window.location)) {
            if (nav.commit === "push") {
                window.history.replaceState({ ...window.history.state, y: lastY }, "");
                window.history.pushState(null, "", view.href);
            } else window.history.replaceState(null, "", view.href);
        }
        if (changed) scrollNext = nav.scrollTo ?? 0;
    }, [nav, view]);
    useEffect(() => { if (nav.view === navigating) arrived(); }, [nav]);
    // 要在新頁畫到螢幕上之前捲好，不然會在舊位置閃一格
    useLayoutEffect(() => {
        if (scrollNext === null) return;
        const y = scrollNext;
        scrollNext = null;
        document.getElementById("admin-main")?.scrollTo(0, 0);
        // 部落格頁會在自己的 layout effect 裡先清空、再補回搜尋列等區塊；等它補完（同一輪、畫面還沒更新）才捲，
        // 不然瀏覽器會為了補回來的高度多捲一段
        queueMicrotask(() => {
            const anchor = window.location.hash && document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
            if (anchor && !y) anchor.scrollIntoView({ behavior: "instant" });
            else jumpTo(y);
            saveScroll();
        });
    }, [nav, view]);
    return (
        <ViewContext value={view}>
            {children}
            <Fragment key={view.frameKey ?? ""}>{view.frame ?? <Outlet />}</Fragment>
        </ViewContext>
    );
}
let scrollNext: number | null = null;

/** 換頁要瞬間到位。`globals.css` 的平滑捲動只給頁內錨點用，不然新頁會先出現在舊位置、再滑到頂 */
const jumpTo = (y: number) => window.scrollTo({ top: y, behavior: "instant" });

/**
 * 最近一次捲動停在哪。離開一頁時要用這個，不能現場讀 `window.scrollY`：
 * 那時新頁已經換上一部分，頁面暫時變短的話，讀到的位置會被壓小
 */
let lastY = 0;

/** 把捲動位置記在目前這筆瀏覽紀錄。換頁還沒完成時畫面是舊頁、網址已經是新的，不能記 */
function saveScroll() {
    if (current?.href.split("#")[0] !== hrefOf(window.location)) return;
    lastY = window.scrollY;
    window.history.replaceState({ ...window.history.state, y: lastY }, "");
}

/** 開網站後的第一頁。畫面要等它好了才交給 React，伺服器送來的內容才不會閃掉 */
export function loadFirst(next: RouterConfig): Promise<View> {
    config = next;
    return load(toUrl(window.location.href), true);
}

/** `children`：每一頁都在、需要讀網址的元件（換頁進度條） */
export function Router({ first, children }: { first: View; children: ReactNode }) {
    const [nav, set] = useState<Nav>({ view: first, commit: "replace" });
    useEffect(() => {
        setNav = set;
        if (early) startTransition(() => set(early!));
        const onPop = (e: PopStateEvent) => {
            const url = toUrl(window.location.href);
            const y = (e.state as { y?: number } | null)?.y;
            clearTimeout(saving);
            if (current && current.href.split("#")[0] === hrefOf(url)) {
                // 只差錨點。沒有位置的是剛點下錨點連結，瀏覽器自己會捲
                if (y !== undefined) jumpTo(y);
                return;
            }
            go(load(url), "replace", y);
        };
        // 上一頁／下一頁的位置自己還原：交給瀏覽器的話，新頁還沒到就先動到舊頁的捲軸。
        // 重新整理仍由瀏覽器還原，所以離開前要交還
        let saving: number | undefined;
        const onScroll = () => {
            lastY = window.scrollY;
            clearTimeout(saving);
            saving = window.setTimeout(saveScroll, 150);
        };
        const onHide = () => { window.history.scrollRestoration = "auto"; };
        window.history.scrollRestoration = "manual";
        saveScroll();
        // 從「上一頁」快取整頁還原：畫面可能停在按鈕轉圈，重載
        const onShow = (e: PageTransitionEvent) => { if (e.persisted) window.location.reload(); };
        window.addEventListener("popstate", onPop);
        window.addEventListener("pageshow", onShow);
        window.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("pagehide", onHide);
        return () => {
            window.removeEventListener("popstate", onPop);
            window.removeEventListener("pageshow", onShow);
            window.removeEventListener("scroll", onScroll);
            window.removeEventListener("pagehide", onHide);
            clearTimeout(saving);
        };
    }, []);
    return <Suspense fallback={null}><Screen nav={nav}>{children}</Screen></Suspense>;
}

/** 預先產生 HTML 用：只提供「現在在哪一頁」 */
export function StaticRouter({ href, body, children }: { href: string; body: ReactNode; children: ReactNode }) {
    return <ViewContext value={{ href, key: 0, body }}>{children}</ViewContext>;
}

// ── 連結 ───────────────────────────────────────────────────────────────

/** 站內連結改由路由器換頁；回傳 true = 已處理 */
export function followLink(e: React.MouseEvent, a: HTMLAnchorElement): boolean {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
    if (!a.href || (a.target && a.target !== "_self") || a.hasAttribute("download") || !find(toUrl(a.href))) return false;
    e.preventDefault();
    navigate(a.href);
    return true;
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean };

export function Link({ href, prefetch: _prefetch, onClick, ...rest }: LinkProps) {
    const click = useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        followLink(e, e.currentTarget);
    }, [onClick]);
    return <a href={href} onClick={click} {...rest} />;
}
