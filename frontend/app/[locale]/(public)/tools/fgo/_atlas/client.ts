// Atlas Academy API（台服）。瀏覽器端直接打（CORS: *），不經過我們的後端 ——
// 刻意不放 api/*.ts：那邊是 "use server"，會變成 VPS 代抓。
// MVP 只做記憶體快取（同一個分頁內不重抓）；持久快取（IndexedDB + /info 的 TW.hash）留到 P2。

import { buildTables } from "./normalize";
import type { BasicEquip, BasicServant, RawBuffAction, RawEquip, RawMysticCode, RawQuestPhase, RawServant } from "./types";
import type { GameTables } from "../_engine/types";

const BASE = "https://api.atlasacademy.io";
const REGION = "TW";

const cache = new Map<string, Promise<unknown>>();

function getJson<T>(path: string): Promise<T> {
    let p = cache.get(path) as Promise<T> | undefined;
    if (!p) {
        p = fetch(`${BASE}${path}`).then((res) => {
            if (!res.ok) throw new Error(`atlas ${res.status}: ${path}`);
            return res.json() as Promise<T>;
        });
        // 失敗不要留在快取裡，下次重試
        p.catch(() => cache.delete(path));
        cache.set(path, p);
    }
    return p;
}

const PLAYABLE = new Set(["normal", "heroine"]);

export async function fetchServantIndex(): Promise<BasicServant[]> {
    const list = await getJson<BasicServant[]>(`/export/${REGION}/basic_servant.json`);
    return list.filter((s) => PLAYABLE.has(s.type) && s.collectionNo > 0);
}

export async function fetchEquipIndex(): Promise<BasicEquip[]> {
    const list = await getJson<BasicEquip[]>(`/export/${REGION}/basic_equip.json`);
    return list.filter((e) => e.type === "servantEquip" && e.collectionNo > 0);
}

export function fetchServant(id: number): Promise<RawServant> {
    return getJson<RawServant>(`/nice/${REGION}/servant/${id}?lore=false`);
}

export function fetchEquip(id: number): Promise<RawEquip> {
    return getJson<RawEquip>(`/nice/${REGION}/equip/${id}?lore=false`);
}

export function fetchMysticCodes(): Promise<RawMysticCode[]> {
    return getJson<RawMysticCode[]>(`/export/${REGION}/nice_mystic_code.json`);
}

export function fetchQuestPhase(questId: number, phase: number): Promise<RawQuestPhase> {
    return getJson<RawQuestPhase>(`/nice/${REGION}/quest/${questId}/${phase}`);
}

export async function fetchTables(): Promise<GameTables> {
    const [classRelation, attributeRelation, classAttackRate, buffActions] = await Promise.all([
        getJson<GameTables["classRelation"]>(`/export/${REGION}/NiceClassRelation.json`),
        getJson<GameTables["attributeRelation"]>(`/export/${REGION}/NiceAttributeRelation.json`),
        getJson<GameTables["classAttackRate"]>(`/export/${REGION}/NiceClassAttackRate.json`),
        getJson<Record<string, RawBuffAction>>(`/export/${REGION}/NiceBuffList.ActionList.json`),
    ]);
    return buildTables({ classRelation, attributeRelation, classAttackRate, buffActions });
}
