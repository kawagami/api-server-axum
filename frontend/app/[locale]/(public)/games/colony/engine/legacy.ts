// 新一輪拓荒（傳承）：鐘樓蓋好後可以到新的荒地重開；這一局的遺物與銀幣換成傳承點數，買永久加成。

import {
    GOODS_PRICE, LEGACY_BELL_TOWER, LEGACY_PER_RELIC, LEGACY_SILVER_MAX, LEGACY_SILVER_PER_POINT, PERK_DEFS, PERKS, RELICS,
    type PerkId,
} from './defs';
import { newColony, type ColonyState } from './state';

export type PerkBuys = Partial<Record<PerkId, number>>;

export interface LegacyEarned {
    bellTower: number;
    relics: number;
    relicCount: number;
    /** 銀幣加上還沒賣掉的貨品（照商隊價折算） */
    silverWorth: number;
    silver: number;
    total: number;
}

/** 鐘樓目標完成才能出發 */
export const canDepart = (s: ColonyState) => s.goalsDone.includes('bellTower');

/** 這一片荒地換得到的傳承點數 */
export function legacyEarned(s: ColonyState): LegacyEarned {
    const relicCount = RELICS.reduce((n, r) => n + s.relics[r], 0);
    const relics = relicCount * LEGACY_PER_RELIC;
    const silverWorth = Math.floor(s.resources.silver + Math.floor(s.resources.goods) * GOODS_PRICE);
    const silver = Math.min(LEGACY_SILVER_MAX, Math.floor(silverWorth / LEGACY_SILVER_PER_POINT));
    return { bellTower: LEGACY_BELL_TOWER, relics, relicCount, silverWorth, silver, total: LEGACY_BELL_TOWER + relics + silver };
}

export const buysCost = (buys: PerkBuys) => PERKS.reduce((n, p) => n + (buys[p] ?? 0) * PERK_DEFS[p].cost, 0);

/** 這組購買合不合法：每項不超過上限、點數夠用（可用＝之前剩下的＋這局換到的） */
export function canBuy(s: ColonyState, buys: PerkBuys): boolean {
    const available = s.legacy.points + legacyEarned(s).total;
    return PERKS.every(p => {
        const n = buys[p] ?? 0;
        return Number.isInteger(n) && n >= 0 && s.legacy.perks[p] + n <= PERK_DEFS[p].max;
    }) && buysCost(buys) <= available;
}

/** 到新的荒地：買加成、剩下的點數留著，開一局新的（第 generation + 1 片）。不能出發或買不起回傳 null */
export function newSettlement(s: ColonyState, seed: number, names: readonly string[], buys: PerkBuys): ColonyState | null {
    if (!canDepart(s) || !canBuy(s, buys)) return null;
    const perks = { ...s.legacy.perks };
    for (const p of PERKS) perks[p] += buys[p] ?? 0;
    return newColony(seed, names, {
        generation: s.legacy.generation + 1,
        points: s.legacy.points + legacyEarned(s).total - buysCost(buys),
        perks,
    });
}
