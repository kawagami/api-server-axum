import { describe, expect, it, vi } from "vitest";
import { cachedLoad, type KvStore } from "./cache";

function memStore(initial: Record<string, unknown> = {}): KvStore & { data: Record<string, unknown> } {
    const data = { ...initial };
    return {
        data,
        get: async (k) => data[k],
        set: async (k, v) => {
            data[k] = v;
        },
    };
}

describe("cachedLoad", () => {
    it("版本相同時用快取，不打網路", async () => {
        const store = memStore({ k: { v: "h1", data: "cached" } });
        const fetchJson = vi.fn(async () => "fresh");
        expect(await cachedLoad("k", { store, version: async () => "h1", fetchJson })).toBe("cached");
        expect(fetchJson).not.toHaveBeenCalled();
    });

    it("版本變了就重抓並回寫", async () => {
        const store = memStore({ k: { v: "h1", data: "old" } });
        const fetchJson = vi.fn(async () => "fresh");
        expect(await cachedLoad("k", { store, version: async () => "h2", fetchJson })).toBe("fresh");
        await Promise.resolve();
        expect(store.data.k).toEqual({ v: "h2", data: "fresh" });
    });

    it("版本取不到時：有快取用快取，沒有才打網路，且不回寫", async () => {
        const fail = async () => {
            throw new Error("offline");
        };
        const withCache = memStore({ k: { v: "h1", data: "stale" } });
        expect(await cachedLoad("k", { store: withCache, version: fail, fetchJson: async () => "fresh" })).toBe("stale");

        const empty = memStore();
        expect(await cachedLoad("k", { store: empty, version: fail, fetchJson: async () => "fresh" })).toBe("fresh");
        await Promise.resolve();
        expect(empty.data.k).toBeUndefined();
    });

    it("store 壞掉（私密瀏覽）時直接打網路", async () => {
        const broken: KvStore = {
            get: async () => {
                throw new Error("denied");
            },
            set: async () => {
                throw new Error("denied");
            },
        };
        expect(await cachedLoad("k", { store: broken, version: async () => "h1", fetchJson: async () => 42 })).toBe(42);
    });

    it("沒有 store（瀏覽器沒有 IndexedDB）時直接打網路；格式不對的快取視為沒有", async () => {
        expect(await cachedLoad("k", { store: null, version: async () => "h1", fetchJson: async () => 1 })).toBe(1);
        const junk = memStore({ k: "not an entry" });
        expect(await cachedLoad("k", { store: junk, version: async () => "h1", fetchJson: async () => 2 })).toBe(2);
    });
});
