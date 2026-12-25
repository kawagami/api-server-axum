// 隨機事件：每天 EVENT_HOUR 點抽一次（EVENT_CHANCE 機率發生），從符合條件的事件依權重抽一個。
// 離線推算時一樣會發生（都不會死人：生病只是不能工作，寒流只是農田減產，襲擊見 raid.ts）。

import {
    CARAVAN_HOURS, EFFECT_DAYS, GOODS_PRICE, EVENT_CHANCE, EVENT_HOUR, EVENT_SEASON_BLOCK, EVENT_WEIGHT, EVENTS, MAX_COLONISTS,
    MEDICINE_SICK, SICK_HOURS_MAX, SICK_HOURS_MIN, TICKS_PER_DAY, TICKS_PER_HOUR,
    type EventId,
} from './defs';
import { joinColony, pushLog, rand, randomOpenRelic } from './core';
import { raidEligible, startRaid } from './raid';
import { dayOfSeason, minuteOfDay, seasonOf, type ColonyState } from './state';

function eligible(s: ColonyState, id: EventId): boolean {
    if (EVENT_SEASON_BLOCK[id]?.includes(seasonOf(s.tick))) return false;
    switch (id) {
        case 'wanderer':
            return s.colonists.length < MAX_COLONISTS;
        case 'harvest':
        case 'coldSnap':
            // 同時只會有一個農田效果
            return s.effects.length === 0;
        case 'sickness':
            return s.colonists.some(c => c.sickUntil === null);
        case 'caravan':
            return s.caravan === null;
        case 'raid':
            return raidEligible(s);
    }
}

/** 直接觸發一個事件（測試與每日抽籤共用）；條件不符就什麼都不做並回傳 false */
export function triggerEvent(s: ColonyState, id: EventId): boolean {
    if (!eligible(s, id)) return false;
    const r = () => rand(s);
    switch (id) {
        case 'wanderer':
            return joinColony(s, 'wanderer') !== null;
        case 'harvest':
        case 'coldSnap':
            s.effects.push({ id, until: s.tick + EFFECT_DAYS * TICKS_PER_DAY });
            pushLog(s, { kind: 'effectStart', effect: id });
            return true;
        case 'sickness': {
            const healthy = s.colonists.filter(c => c.sickUntil === null);
            const c = healthy[Math.floor(r() * healthy.length)];
            const hours = SICK_HOURS_MIN + Math.floor(r() * (SICK_HOURS_MAX - SICK_HOURS_MIN + 1));
            const factor = s.research.done.includes('medicine') ? MEDICINE_SICK : 1;
            c.sickUntil = s.tick + Math.round(hours * factor) * TICKS_PER_HOUR;
            pushLog(s, { kind: 'sickStart', name: c.name });
            return true;
        }
        case 'caravan':
            s.caravan = { until: s.tick + CARAVAN_HOURS * TICKS_PER_HOUR, recruited: false, relic: randomOpenRelic(s) };
            pushLog(s, { kind: 'caravanArrive' });
            sellGoods(s);
            return true;
        case 'raid':
            startRaid(s);
            return true;
    }
}

/** 商隊收購全部貨品（抵達、離開時各一次；不滿 1 件的留著） */
export function sellGoods(s: ColonyState): void {
    const goods = Math.floor(s.resources.goods);
    if (goods < 1) return;
    const silver = goods * GOODS_PRICE;
    s.resources.goods -= goods;
    s.resources.silver += silver;
    pushLog(s, { kind: 'goodsSold', goods, silver });
}

/** 每 tick 呼叫：換季那天的 00:00 寫一筆日誌（第 1 天的春天由「殖民地成立」代替） */
export function announceSeason(s: ColonyState): void {
    if (s.tick > 0 && minuteOfDay(s.tick) === 0 && dayOfSeason(s.tick) === 1) {
        pushLog(s, { kind: 'seasonStart', season: seasonOf(s.tick) });
    }
}

/** 每 tick 呼叫：到了 EVENT_HOUR 整點才抽 */
export function rollDailyEvent(s: ColonyState): void {
    if (minuteOfDay(s.tick) !== EVENT_HOUR * 60) return;
    if (rand(s) >= EVENT_CHANCE) return;
    const options = EVENTS.filter(id => eligible(s, id));
    const total = options.reduce((acc, id) => acc + EVENT_WEIGHT[id], 0);
    if (total === 0) return;
    let pick = rand(s) * total;
    for (const id of options) {
        pick -= EVENT_WEIGHT[id];
        if (pick < 0) {
            triggerEvent(s, id);
            return;
        }
    }
}

/** 到期的持續效果、商隊、生病、受傷（在 tick 推進之後呼叫） */
export function expireTimed(s: ColonyState): void {
    const ended = s.effects.filter(e => e.until <= s.tick);
    if (ended.length > 0) {
        s.effects = s.effects.filter(e => e.until > s.tick);
        for (const e of ended) pushLog(s, { kind: 'effectEnd', effect: e.id });
    }
    if (s.caravan && s.caravan.until <= s.tick) {
        sellGoods(s);
        s.caravan = null;
        pushLog(s, { kind: 'caravanLeave' });
    }
    for (const c of s.colonists) {
        if (c.sickUntil !== null && c.sickUntil <= s.tick) {
            c.sickUntil = null;
            pushLog(s, { kind: 'sickEnd', name: c.name });
        }
        if (c.injuredUntil !== null && c.injuredUntil <= s.tick) {
            c.injuredUntil = null;
            pushLog(s, { kind: 'injuredEnd', name: c.name });
        }
    }
}
