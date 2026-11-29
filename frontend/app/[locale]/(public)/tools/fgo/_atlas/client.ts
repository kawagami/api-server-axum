// Atlas Academy API。瀏覽器端直接打（CORS: *），不經過我們的後端 ——
// 刻意不放 api/*.ts：那邊是 "use server"，會變成 VPS 代抓。
//
// 兩層快取：分頁內的記憶體（同一個 promise 共用）＋ IndexedDB（以 /info 的 region 雜湊當版本，見 cache.ts）。
// 遊戲資料以台服為主；只有台服沒有敵人資料的關卡才退回日服（見 fetchQuestEnemies）。

import { cachedLoad, indexedDbStore } from "./cache";
import { buildTables } from "./normalize";
import type {
    BasicEquip,
    BasicServant,
    BasicWar,
    RawBuffAction,
    RawEquip,
    RawMysticCode,
    RawQuestPhase,
    RawServant,
    RawSkill,
    RawWar,
} from "./types";
import type { GameTables } from "../_engine/types";

const BASE = "https://api.atlasacademy.io";

export type Region = "TW" | "JP";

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
    if (!res.ok) throw new Error(`atlas ${res.status}: ${path}`);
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

const PLAYABLE = new Set(["normal", "heroine"]);

export async function fetchServantIndex(): Promise<BasicServant[]> {
    const list = await getJson<BasicServant[]>("TW", "/export/TW/basic_servant.json");
    return list.filter((s) => PLAYABLE.has(s.type) && s.collectionNo > 0);
}

export async function fetchEquipIndex(): Promise<BasicEquip[]> {
    const list = await getJson<BasicEquip[]>("TW", "/export/TW/basic_equip.json");
    return list.filter((e) => e.type === "servantEquip" && e.collectionNo > 0);
}

export function fetchServant(id: number): Promise<RawServant> {
    return getJson<RawServant>("TW", `/nice/TW/servant/${id}?lore=false`);
}

export function fetchEquip(id: number): Promise<RawEquip> {
    return getJson<RawEquip>("TW", `/nice/TW/equip/${id}?lore=false`);
}

/** 觸發型 buff 叫起的技能（沒有名稱的內部技能也抓得到） */
export function fetchSkill(id: number): Promise<RawSkill> {
    return getJson<RawSkill>("TW", `/nice/TW/skill/${id}`);
}

export function fetchMysticCodes(): Promise<RawMysticCode[]> {
    return getJson<RawMysticCode[]>("TW", "/export/TW/nice_mystic_code.json");
}

export function fetchWarIndex(): Promise<BasicWar[]> {
    return getJson<BasicWar[]>("TW", "/export/TW/basic_war.json");
}

export function fetchWar(id: number): Promise<RawWar> {
    return getJson<RawWar>("TW", `/nice/TW/war/${id}`);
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
): Promise<{ quest: RawQuestPhase; region: Region; field: number[] } | null> {
    const tw = await fetchQuestPhase("TW", questId, phase);
    // 關卡特性（場地）台服有資料，即使敵人要退回日服也用台服的
    const field = (tw.individuality ?? []).map((t) => t.id);
    if (hasEnemies(tw)) return { quest: tw, region: "TW", field };
    const jp = await fetchQuestPhase("JP", questId, phase).catch(() => null);
    if (jp && hasEnemies(jp)) return { quest: jp, region: "JP", field: field.length > 0 ? field : (jp.individuality ?? []).map((t) => t.id) };
    return null;
}

export async function fetchTables(): Promise<GameTables> {
    const [classRelation, attributeRelation, classAttackRate, buffActions] = await Promise.all([
        getJson<GameTables["classRelation"]>("TW", "/export/TW/NiceClassRelation.json"),
        getJson<GameTables["attributeRelation"]>("TW", "/export/TW/NiceAttributeRelation.json"),
        getJson<GameTables["classAttackRate"]>("TW", "/export/TW/NiceClassAttackRate.json"),
        getJson<Record<string, RawBuffAction>>("TW", "/export/TW/NiceBuffList.ActionList.json"),
    ]);
    return buildTables({ classRelation, attributeRelation, classAttackRate, buffActions });
}
