// 殖民地全景的版面：從狀態算出要畫什麼、每個人站在哪。純函式、不改狀態（天色在 scene-light.ts、圖在 scene-art.ts、動畫在 SceneRenderer.ts）。

import { RAID_WARNING_HOURS, TICKS_PER_HOUR, type SeasonId, type WorkId } from '../engine/defs';
import { minuteOfDay, seasonOf, type Colonist, type ColonyState } from '../engine/state';

export const SCENE_W = 400;
export const SCENE_H = 200;
/** 地平線 */
export const HORIZON = 84;

/** 畫面放不下太多，超過的只畫到這個數量（數字在清單裡看得到） */
export const SHOWN = { field: 8, bed: 8, storehouse: 4, palisade: 4, crate: 3, raider: 6 } as const;
export const GOODS_PER_CRATE = 40;

export type Pose = 'stand' | 'lie' | 'sit';
/** 正在做的動作（決定手上的工具與揮動方式） */
export type Act = WorkId | 'train' | 'eat' | null;
export type Mark = 'zzz' | 'hurt' | 'cloud' | 'weak' | null;

export interface Figure {
    id: number;
    name: string;
    x: number;
    y: number;
    pose: Pose;
    mark: Mark;
    act: Act;
    color: string;
}

export interface SceneModel {
    /** 一天中的分鐘數（天色由畫面端依這個值漸變） */
    minute: number;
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
    /** 襲擊者逼近中：progress 0 = 剛預警（在遠方）、1 = 抵達；count = 畫幾個人（越強越多） */
    raid: { progress: number; count: number } | null;
    caravan: boolean;
    away: number;
    figures: Figure[];
}

/** 田、帳篷的位置（左上角 / 底部中心） */
export const fieldAt = (i: number) => ({ x: 70 + (i % 4) * 27, y: 116 + Math.floor(i / 4) * 22 });
export const tentAt = (i: number) => ({ x: 240 + (i % 4) * 25, y: 118 + Math.floor(i / 4) * 21 });
export const SPOT = {
    trees: { x: 42, y: 142 },
    rocks: { x: 350, y: 150 },
    fire: { x: 206, y: 172 },
    research: { x: 204, y: 128 },
    craft: { x: 204, y: 148 },
    build: { x: 318, y: 174 },
    train: { x: 266, y: 184 },
    idle: { x: 150, y: 180 },
    break: { x: 100, y: 184 },
    floor: { x: 262, y: 162 },
} as const;
type SpotId = keyof typeof SPOT;

const COLORS = ['#dc2626', '#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#4b5563'];

/** 同一個地點第 k 個人：一排 5 人左右交錯排開，多的排到前面一排 */
const ROW = 5;
const spread = (k: number) => {
    const col = k % ROW;
    return { dx: (col % 2 === 0 ? 1 : -1) * Math.ceil(col / 2) * 11 + (k >= ROW ? 5 : 0), dy: Math.floor(k / ROW) * 6 };
};

/** 圍著東西站的地點：中間讓出來，左右輪流（站正中央會擋住營火、工作台） */
const AROUND: Partial<Record<SpotId, number>> = { fire: 17, research: 13, craft: 13 };
const around = (k: number, gap: number) => {
    const { dx, dy } = spread(k + 1);
    return { dx: dx + Math.sign(dx) * (gap - 10), dy };
};

export function sceneModel(s: ColonyState): SceneModel {
    const minute = minuteOfDay(s.tick);
    const night = minute < 5 * 60 || minute >= 20 * 60;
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
    const at = (spot: SpotId, pose: Pose = 'stand', mark: Mark = null, act: Act = null) => {
        const k = next(spot);
        const gap = AROUND[spot];
        const { dx, dy } = gap === undefined ? spread(k) : around(k, gap);
        return { x: SPOT[spot].x + dx, y: SPOT[spot].y + dy, pose, mark, act };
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
                        return { x: f.x + 10 + (k >= fields ? 7 : 0), y: f.y + 12, pose: 'stand' as Pose, mark: null, act: 'farm' as Act };
                    }
                    case 'wood': return at('trees', 'stand', null, a.work);
                    case 'stone': return at('rocks', 'stand', null, a.work);
                    case 'cook': return at('fire', 'stand', null, a.work);
                    case 'research': return at('research', 'stand', null, a.work);
                    case 'craft': return at('craft', 'stand', null, a.work);
                    case 'build': return at('build', 'stand', null, a.work);
                }
                break;
            case 'eat': return at('fire', 'sit', null, 'eat');
            case 'sleep': {
                if (c.sleep?.bed && beds > 0) {
                    const k = next('tent');
                    const t = tentAt(k % beds);
                    return { x: t.x, y: t.y + 3, pose: 'lie' as Pose, mark: 'zzz' as Mark, act: null };
                }
                return at('floor', 'lie', 'zzz');
            }
            case 'sick':
            case 'injured': return at('floor', 'lie', 'hurt');
            case 'weak': return at('break', 'lie', 'weak');
            case 'break': return at('break', 'sit', 'cloud');
            case 'train': return at('train', 'stand', null, 'train');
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
        minute,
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
        raid: s.raid && {
            progress: Math.min(1, Math.max(0, 1 - (s.raid.at - s.tick) / (RAID_WARNING_HOURS * TICKS_PER_HOUR))),
            count: Math.min(SHOWN.raider, 3 + Math.floor(s.raid.strength / 3)),
        },
        caravan: s.caravan !== null,
        away: s.colonists.filter(c => c.away).length,
        figures,
    };
}
