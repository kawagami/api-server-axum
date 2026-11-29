// 常用隊伍：只存隊伍（6 格＋魔術禮裝），套用時不動關卡與敵人；回合計畫保留，只拿掉指到變空格子的指令。
// 存在 localStorage（每個瀏覽器各自一份），跨裝置靠「複製成分享連結」。
// 讀回來一律不信任：每筆用 parseSlots / parseMc 逐欄驗證，壞掉的整筆丟掉。

import { dropSlotRefs, emptyPlanner, parseMc, parseSlots, type PlannerState, type SlotState } from "./planner-model";

export const TEAMS_KEY = "fgo-planner:teams:v1";
export const MAX_TEAMS = 50;
export const MAX_TEAM_NAME = 40;

export interface TeamPreset {
    id: string;
    name: string;
    slots: (SlotState | null)[];
    mc: PlannerState["mc"];
    /** unix 毫秒，清單依這個由新到舊 */
    savedAt: number;
}

const ID_RE = /^[A-Za-z0-9-]{1,40}$/;

export function newTeamId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function parseTeams(raw: string | null): TeamPreset[] {
    if (!raw) return [];
    let data: unknown;
    try {
        data = JSON.parse(raw);
    } catch {
        return [];
    }
    if (!Array.isArray(data)) return [];
    const seen = new Set<string>();
    const out: TeamPreset[] = [];
    for (const item of data) {
        const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        if (typeof x.id !== "string" || !ID_RE.test(x.id) || seen.has(x.id)) continue;
        if (typeof x.name !== "string" || !x.name.trim()) continue;
        const slots = parseSlots(x.slots);
        if (!slots.some(Boolean)) continue;
        seen.add(x.id);
        out.push({
            id: x.id,
            name: x.name.trim().slice(0, MAX_TEAM_NAME),
            slots,
            mc: parseMc(x.mc),
            savedAt: typeof x.savedAt === "number" && Number.isFinite(x.savedAt) ? x.savedAt : 0,
        });
        if (out.length >= MAX_TEAMS) break;
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
}

/** 讀不到（私密瀏覽等）當作沒有 */
export function readTeams(): TeamPreset[] {
    try {
        return parseTeams(localStorage.getItem(TEAMS_KEY));
    } catch {
        return [];
    }
}

/** 寫入失敗（容量滿、被擋）回 false，呼叫端要提示 */
export function writeTeams(teams: TeamPreset[]): boolean {
    try {
        localStorage.setItem(TEAMS_KEY, JSON.stringify(teams));
        return true;
    } catch {
        return false;
    }
}

export function teamFromPlanner(planner: PlannerState, name: string, id: string, now: number): TeamPreset {
    return { id, name: name.trim().slice(0, MAX_TEAM_NAME), slots: planner.slots, mc: planner.mc, savedAt: now };
}

/** 目前隊伍和這組是否一樣（決定套用前要不要問） */
export function sameTeam(planner: Pick<PlannerState, "slots" | "mc">, team: Pick<TeamPreset, "slots" | "mc">): boolean {
    return JSON.stringify([planner.slots, planner.mc]) === JSON.stringify([team.slots, team.mc]);
}

/** 換上這組隊伍；關卡、敵人、場地不動，回合計畫拿掉指到「套用後變空」格子的指令 */
export function applyTeam(planner: PlannerState, team: TeamPreset): PlannerState {
    const slots = parseSlots(team.slots);
    const emptied = new Set(slots.flatMap((s, i) => (s ? [] : [i])));
    return { ...planner, slots, mc: team.mc, turns: dropSlotRefs(planner.turns, emptied) };
}

/** 分享連結用：只有隊伍、其餘是空白規劃 */
export function teamToPlanner(team: TeamPreset): PlannerState {
    return { ...emptyPlanner(), slots: team.slots, mc: team.mc };
}
