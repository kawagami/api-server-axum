// Atlas Academy API。瀏覽器端直接打（CORS: *），不經過我們的後端 ——
// 刻意不放 api/*.ts：那邊是 "use server"，會變成 VPS 代抓。
//
// 兩層快取：分頁內的記憶體（同一個 promise 共用）＋ IndexedDB（以 /info 的 region 雜湊當版本，見 cache.ts）。
// 遊戲資料以台服為主；日服只用在台服沒有的東西：
// - 台服沒有敵人資料的關卡（見 fetchQuestEnemies）
// - 台服還沒開的未來活動（fetchFutureEvents）與還沒實裝的從者 / 禮裝 / 觸發技能（twOrJp）
// 從者、禮裝、技能、活動的 ID 兩服共用，所以同一個 ID 先問台服、404 才問日服。

import { cachedLoad, indexedDbStore } from "./cache";
import { equipTags, type EquipTag, type RawNiceEquip } from "./equip-tags";
import { futureEvents, type FutureEvent } from "./future";
import { buildTables, mergeTables } from "./normalize";
import type {
    BasicEquip,
    BasicEvent,
    BasicServant,
    BasicWar,
    RawBuffAction,
    RawEquip,
    RawMysticCode,
    RawQuestPhase,
    RawServant,
    RawSkill,
    RawWar,
    Region,
} from "./types";
import type { GameTables } from "../_engine/types";

const BASE = "https://api.atlasacademy.io";

export type { Region };

class AtlasHttpError extends Error {
    constructor(
        readonly status: number,
        path: string,
    ) {
        super(`atlas ${status}: ${path}`);
    }
}

const memory = new Map<string, Promise<unknown>>();

function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
    let p = memory.get(key) as Promise<T> | undefined;
    if (!p) {
        p = load();
        // 失敗不要留在快取裡，下次重試
        p.catch(() => memory.delete(key));
        memory.set(key, p);
    }
    return p;
}

async function fetchJson<T>(path: string): Promise<T> {
    const res = await fetch(`${BASE}${path}`);
    if (!res.ok) throw new AtlasHttpError(res.status, path);
    return (await res.json()) as T;
}

/** 各 region 的資料版本（遊戲改版時 Atlas 會換雜湊）。只放記憶體，每次開頁問一次 */
function regionVersion(region: Region): Promise<string | null> {
    return remember("/info", () => fetchJson<Record<string, { hash?: string }>>("/info")).then(
        (info) => info[region]?.hash ?? null,
        () => null,
    );
}

const store = typeof window === "undefined" ? null : indexedDbStore();

function getJson<T>(region: Region, path: string): Promise<T> {
    return remember(path, () => cachedLoad<T>(path, { store, version: () => regionVersion(region), fetchJson: () => fetchJson<T>(path) }));
}

/**
 * 同一個 ID 先抓台服；台服 404（還沒實裝）才抓日服。網路錯誤等其他失敗不退回，照常往外丟。
 * 結果附上 region，畫面用來標「日服」。
 */
function twOrJp<T extends object>(path: (r: Region) => string): Promise<T & { region: Region }> {
    return remember(`tw-or-jp:${path("TW")}`, async () => {
        try {
            return { ...(await getJson<T>("TW", path("TW"))), region: "TW" as const };
        } catch (e) {
            if (!(e instanceof AtlasHttpError && e.status === 404)) throw e;
            return { ...(await getJson<T>("JP", path("JP"))), region: "JP" as const };
        }
    });
}

const PLAYABLE = new Set(["normal", "heroine"]);

/** picker 索引的一筆；jpOnly = 台服還沒實裝、名稱是日文 */
export type IndexEntry<T> = T & { jpOnly?: true };

/** 台服索引，includeJp 時接上日服才有的（ID 兩服共用，日服獨有的排在後面由 picker 自己排序） */
async function mergedIndex<T extends { id: number }>(kind: string, includeJp: boolean, keep: (x: T) => boolean): Promise<IndexEntry<T>[]> {
    const load = (r: Region) => getJson<T[]>(r, `/export/${r}/${kind}.json`).then((l) => l.filter(keep));
    const [tw, jp] = await Promise.all([load("TW"), includeJp ? load("JP") : Promise.resolve([])]);
    const twIds = new Set(tw.map((x) => x.id));
    return [...tw, ...jp.filter((x) => !twIds.has(x.id)).map((x) => ({ ...x, jpOnly: true as const }))];
}

export function fetchServantIndex(includeJp = false): Promise<IndexEntry<BasicServant>[]> {
    return mergedIndex<BasicServant>("basic_servant", includeJp, (s) => PLAYABLE.has(s.type) && s.collectionNo > 0);
}

export function fetchEquipIndex(includeJp = false): Promise<IndexEntry<BasicEquip>[]> {
    return mergedIndex<BasicEquip>("basic_equip", includeJp, (e) => e.type === "servantEquip" && e.collectionNo > 0);
}

/** 改了 equip-tags.ts 的判斷規則就把版本加一，舊快取自然失效 */
const EQUIP_TAGS_VERSION = 1;

/**
 * 禮裝效果標籤（id → 標籤）。要下載整份 nice_equip（台服 gzip 約 1MB、解開約 18MB），
 * 所以只在使用者點效果篩選時才叫；快取只存算好的標籤，不存原始資料。
 */
export async function fetchEquipTags(includeJp = false): Promise<Map<number, readonly EquipTag[]>> {
    const load = (r: Region) => {
        const path = `/export/${r}/nice_equip.json`;
        return remember(`equip-tags:${r}`, () =>
            cachedLoad<Record<number, EquipTag[]>>(`equip-tags:v${EQUIP_TAGS_VERSION}:${r}`, {
                store,
                version: () => regionVersion(r),
                fetchJson: () => fetchJson<RawNiceEquip[]>(path).then(equipTags),
            }),
        );
    };
    // 日服的放前面、台服的後蓋：兩服都有的禮裝以台服為準
    const [tw, jp] = await Promise.all([load("TW"), includeJp ? load("JP") : Promise.resolve<Record<number, EquipTag[]>>({})]);
    return new Map(Object.entries({ ...jp, ...tw }).map(([id, tags]) => [Number(id), tags] as const));
}

export function fetchServant(id: number): Promise<RawServant> {
    return twOrJp<RawServant>((r) => `/nice/${r}/servant/${id}?lore=false`);
}

export function fetchEquip(id: number): Promise<RawEquip> {
    return twOrJp<RawEquip>((r) => `/nice/${r}/equip/${id}?lore=false`);
}

/** 觸發型 buff 叫起的技能（沒有名稱的內部技能也抓得到；日服才有的從者的觸發技能台服沒有） */
export function fetchSkill(id: number): Promise<RawSkill> {
    return twOrJp<RawSkill>((r) => `/nice/${r}/skill/${id}`);
}

export function fetchMysticCodes(): Promise<RawMysticCode[]> {
    return getJson<RawMysticCode[]>("TW", "/export/TW/nice_mystic_code.json");
}

export function fetchWarIndex(): Promise<BasicWar[]> {
    return getJson<BasicWar[]>("TW", "/export/TW/basic_war.json");
}

export function fetchWar(id: number, region: Region = "TW"): Promise<RawWar> {
    return getJson<RawWar>(region, `/nice/${region}/war/${id}`);
}

/** 台服目前進度之後的日服活動（演算法見 future.ts） */
export async function fetchFutureEvents(): Promise<FutureEvent[]> {
    const [tw, jp] = await Promise.all([
        getJson<BasicEvent[]>("TW", "/export/TW/basic_event.json"),
        getJson<BasicEvent[]>("JP", "/export/JP/basic_event.json"),
    ]);
    return futureEvents(tw, jp, Date.now() / 1000);
}

export function fetchQuestPhase(region: Region, questId: number, phase: number): Promise<RawQuestPhase> {
    return getJson<RawQuestPhase>(region, `/nice/${region}/quest/${questId}/${phase}`);
}

const hasEnemies = (q: RawQuestPhase) => q.stages.some((s) => s.enemies.length > 0);

/**
 * 關卡敵人：先抓台服；台服沒有敵人資料（Atlas 的敵人資料來自玩家上傳，台服 free 本幾乎都是空的）
 * 就退回日服同一個關卡 ID —— 台服內容照日服復刻，數值通常相同，但不保證。
 * 回傳 null = 兩邊都沒有。
 */
export async function fetchQuestEnemies(
    questId: number,
    phase: number,
    /** "JP" = 未來活動，台服沒有這個關卡，直接抓日服 */
    source: Region = "TW",
): Promise<{ quest: RawQuestPhase; region: Region; field: number[] } | null> {
    if (source === "JP") {
        const jp = await fetchQuestPhase("JP", questId, phase);
        return hasEnemies(jp) ? { quest: jp, region: "JP", field: (jp.individuality ?? []).map((t) => t.id) } : null;
    }
    const tw = await fetchQuestPhase("TW", questId, phase);
    // 關卡特性（場地）台服有資料，即使敵人要退回日服也用台服的
    const field = (tw.individuality ?? []).map((t) => t.id);
    if (hasEnemies(tw)) return { quest: tw, region: "TW", field };
    const jp = await fetchQuestPhase("JP", questId, phase).catch(() => null);
    if (jp && hasEnemies(jp)) return { quest: jp, region: "JP", field: field.length > 0 ? field : (jp.individuality ?? []).map((t) => t.id) };
    return null;
}

function fetchRegionTables(region: Region): Promise<GameTables> {
    return Promise.all([
        getJson<GameTables["classRelation"]>(region, `/export/${region}/NiceClassRelation.json`),
        getJson<GameTables["attributeRelation"]>(region, `/export/${region}/NiceAttributeRelation.json`),
        getJson<GameTables["classAttackRate"]>(region, `/export/${region}/NiceClassAttackRate.json`),
        getJson<Record<string, RawBuffAction>>(region, `/export/${region}/NiceBuffList.ActionList.json`),
    ]).then(([classRelation, attributeRelation, classAttackRate, buffActions]) =>
        buildTables({ classRelation, attributeRelation, classAttackRate, buffActions }),
    );
}

/** 台服的表為主、日服補新職階與新 buff 種類（日服才有的從者 / 未來活動的敵人要用）。日服抓不到就只用台服 */
export async function fetchTables(): Promise<GameTables> {
    const [tw, jp] = await Promise.all([fetchRegionTables("TW"), fetchRegionTables("JP").catch(() => null)]);
    return jp ? mergeTables(tw, jp) : tw;
}
