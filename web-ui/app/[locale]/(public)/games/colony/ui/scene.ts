// 殖民地全景的版面：從狀態算出要畫什麼、每個人站在哪。純函式、不改狀態（畫面在 ColonyScene.tsx）。

import type { SeasonId } from '../engine/defs';
import { minuteOfDay, seasonOf, type Colonist, type ColonyState } from '../engine/state';

export const SCENE_W = 400;
export const SCENE_H = 160;
/** 地平線 */
export const HORIZON = 92;

/** 畫面放不下太多，超過的只畫到這個數量（數字在清單裡看得到） */
export const SHOWN = { field: 8, bed: 8, storehouse: 4, palisade: 4, crate: 3 } as const;
export const GOODS_PER_CRATE = 40;

export type Pose = 'stand' | 'lie' | 'sit';
export type Mark = 'zzz' | 'hurt' | 'cloud' | 'weak' | 'stick' | null;

export interface Figure {
    id: number;
    name: string;
    x: number;
    y: number;
    pose: Pose;
    mark: Mark;
    color: string;
}

export interface SceneModel {
    sky: [string, string];
    ground: [string, string];
    night: boolean;
    season: SeasonId;
    fields: number;
    beds: number;
    storehouses: number;
    palisades: number;
    bellTower: number;
    campfire: boolean;
    /** 營火有沒有在燒：有人煮飯、吃飯，或晚上 */
    fireLit: boolean;
    workbench: boolean;
    /** 工作台旁堆的貨品箱（0–3，每 GOODS_PER_CRATE 件一箱，有就至少一箱） */
    crates: number;
    researchBench: boolean;
    /** 佇列第一個已開工 */
    building: boolean;
    raid: boolean;
    caravan: boolean;
    away: number;
    figures: Figure[];
}

/** 田、帳篷的位置（左上角 / 底部中心） */
export const fieldAt = (i: number) => ({ x: 66 + (i % 4) * 24, y: 108 + Math.floor(i / 4) * 20 });
export const tentAt = (i: number) => ({ x: 236 + (i % 4) * 21, y: 98 + Math.floor(i / 4) * 15 });
export const SPOT = {
    trees: { x: 34, y: 124 },
    rocks: { x: 352, y: 126 },
    fire: { x: 194, y: 136 },
    research: { x: 172, y: 116 },
    craft: { x: 208, y: 116 },
    build: { x: 300, y: 138 },
    train: { x: 246, y: 148 },
    idle: { x: 280, y: 150 },
    break: { x: 160, y: 146 },
    floor: { x: 238, y: 130 },
} as const;
type SpotId = keyof typeof SPOT;

const COLORS = ['#dc2626', '#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#4b5563'];

const GROUND: Record<SeasonId, [string, string]> = {
    spring: ['#86efac', '#4ade80'],
    summer: ['#4ade80', '#16a34a'],
    autumn: ['#e5b567', '#c08a3e'],
    winter: ['#f1f5f9', '#cbd5e1'],
};

/** 天色：夜裡深藍、清晨與黃昏偏橘、白天淺藍 */
function skyOf(minute: number): { sky: [string, string]; night: boolean } {
    const h = minute / 60;
    if (h < 5 || h >= 20) return { sky: ['#0f172a', '#1e3a5f'], night: true };
    if (h < 7) return { sky: ['#93c5fd', '#fdba74'], night: false };
    if (h >= 17) return { sky: ['#a78bfa', '#fb923c'], night: false };
    return { sky: ['#7dd3fc', '#e0f2fe'], night: false };
}

/** 同一個地點第 k 個人：一排 5 人左右交錯排開，多的排到前面一排 */
const ROW = 5;
const spread = (k: number) => {
    const col = k % ROW;
    return { dx: (col % 2 === 0 ? 1 : -1) * Math.ceil(col / 2) * 10 + (k >= ROW ? 5 : 0), dy: Math.floor(k / ROW) * 7 };
};

export function sceneModel(s: ColonyState): SceneModel {
    const minute = minuteOfDay(s.tick);
    const { sky, night } = skyOf(minute);
    const season = seasonOf(s.tick);
    const b = s.buildings;
    const fields = Math.min(b.field, SHOWN.field);
    const beds = Math.min(b.bed, SHOWN.bed);

    const used: Partial<Record<SpotId | 'field' | 'tent', number>> = {};
    const next = (key: SpotId | 'field' | 'tent') => {
        const k = used[key] ?? 0;
        used[key] = k + 1;
        return k;
    };
    const at = (spot: SpotId, pose: Pose = 'stand', mark: Mark = null) => {
        const { dx, dy } = spread(next(spot));
        return { x: SPOT[spot].x + dx, y: SPOT[spot].y + dy, pose, mark };
    };

    const place = (c: Colonist) => {
        // 出遠征看 away（活動要到下一個 tick 才會更新成 away）
        if (c.away) return null;
        const a = c.activity;
        switch (a.kind) {
            case 'work':
                switch (a.work) {
                    case 'farm': {
                        const k = next('field');
                        if (fields === 0) return at('idle');
                        const f = fieldAt(k % fields);
                        return { x: f.x + 10 + (k >= fields ? 5 : 0), y: f.y + 12, pose: 'stand' as Pose, mark: null };
                    }
                    case 'wood': return at('trees');
                    case 'stone': return at('rocks');
                    case 'cook': return at('fire');
                    case 'research': return at('research');
                    case 'craft': return at('craft');
                    case 'build': return at('build');
                }
                break;
            case 'eat': return at('fire', 'sit');
            case 'sleep': {
                if (c.sleep?.bed && beds > 0) {
                    const k = next('tent');
                    const t = tentAt(k % beds);
                    return { x: t.x, y: t.y + 2, pose: 'lie' as Pose, mark: 'zzz' as Mark };
                }
                return at('floor', 'lie', 'zzz');
            }
            case 'sick':
            case 'injured': return at('floor', 'lie', 'hurt');
            case 'weak': return at('break', 'lie', 'weak');
            case 'break': return at('break', 'sit', 'cloud');
            case 'train': return at('train', 'stand', 'stick');
            case 'idle': return at('idle');
            case 'away': return null;
        }
        return at('idle');
    };

    const figures: Figure[] = [];
    s.colonists.forEach((c, i) => {
        const p = place(c);
        if (p) figures.push({ id: c.id, name: c.name, color: COLORS[i % COLORS.length], ...p });
    });

    const cooking = s.colonists.some(c => c.activity.kind === 'eat' || (c.activity.kind === 'work' && c.activity.work === 'cook'));
    return {
        sky,
        ground: GROUND[season],
        night,
        season,
        fields,
        beds,
        storehouses: Math.min(b.storehouse, SHOWN.storehouse),
        palisades: Math.min(b.palisade, SHOWN.palisade),
        bellTower: b.bellTower,
        campfire: b.campfire > 0,
        fireLit: b.campfire > 0 && (cooking || night),
        workbench: b.workbench > 0,
        crates: Math.min(SHOWN.crate, Math.ceil(Math.floor(s.resources.goods) / GOODS_PER_CRATE)),
        researchBench: b.researchBench > 0,
        building: s.queue[0]?.started === true,
        raid: s.raid !== null,
        caravan: s.caravan !== null,
        away: s.colonists.filter(c => c.away).length,
        figures,
    };
}
