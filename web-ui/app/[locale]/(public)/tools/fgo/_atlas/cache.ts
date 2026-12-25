// Atlas 回應的持久快取：IndexedDB，以 Atlas `/info` 的各 region 資料雜湊當版本，遊戲資料一更新就自動失效。
// 核心邏輯（cachedLoad）不碰 IndexedDB，store 與 fetch 都是注入的，方便測試。

export interface KvStore {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
}

interface Entry {
    v: string;
    data: unknown;
}

function isEntry(x: unknown): x is Entry {
    return typeof x === "object" && x !== null && typeof (x as Entry).v === "string" && "data" in x;
}

/**
 * 先查快取、版本對得上就用；否則打網路並回寫。
 * - 版本取不到（/info 失敗）時：有快取就用（舊資料總比沒資料好），沒有才打網路
 * - store 讀寫失敗（私密瀏覽、配額滿）一律當作沒有快取，不影響功能
 */
export async function cachedLoad<T>(
    key: string,
    deps: {
        store: KvStore | null;
        version: () => Promise<string | null>;
        fetchJson: () => Promise<T>;
    },
): Promise<T> {
    const { store } = deps;
    const [version, hit] = await Promise.all([
        deps.version().catch(() => null),
        store ? store.get(key).catch(() => undefined) : Promise.resolve(undefined),
    ]);
    if (isEntry(hit) && (version === null || hit.v === version)) return hit.data as T;

    const data = await deps.fetchJson();
    if (store && version !== null) store.set(key, { v: version, data } satisfies Entry).catch(() => {});
    return data;
}

const DB_NAME = "fgo-atlas";
const STORE = "responses";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
    if (!dbPromise) {
        dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => req.result.createObjectStore(STORE);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
            req.onblocked = () => reject(new Error("indexedDB blocked"));
        });
        dbPromise.catch(() => {
            dbPromise = null;
        });
    }
    return dbPromise;
}

function request<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    return openDb().then(
        (db) =>
            new Promise<T>((resolve, reject) => {
                const req = run(db.transaction(STORE, mode).objectStore(STORE));
                req.onsuccess = () => resolve(req.result as T);
                req.onerror = () => reject(req.error);
            }),
    );
}

/** 瀏覽器沒有 IndexedDB（極舊瀏覽器、無痕模式）時回 null */
export function indexedDbStore(): KvStore | null {
    if (typeof indexedDB === "undefined") return null;
    return {
        get: (key) => request("readonly", (s) => s.get(key)),
        set: (key, value) => request<void>("readwrite", (s) => s.put(value, key)).then(() => undefined),
    };
}
