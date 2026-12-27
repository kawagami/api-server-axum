import { describe, expect, it } from 'vitest';
import { newColony, type ColonyState } from '../engine/state';
import { RAID_WARNING_HOURS, TICKS_PER_HOUR } from '../engine/defs';
import { fieldAt, GOODS_PER_CRATE, SCENE_H, SCENE_W, sceneModel, SHOWN, SPOT, tentAt } from './scene';

const NAMES = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'];

function colony(): ColonyState {
    const s = newColony(1, NAMES);
    for (let i = 0; i < 5; i++) s.colonists.push({ ...structuredClone(s.colonists[0]), id: 10 + i, name: `n${i}` });
    return s;
}

describe('殖民地全景', () => {
    it('每個人站在正在做事的地方；出遠征的不畫、只算人數', () => {
        const s = colony();
        s.buildings.field = 2;
        s.buildings.bed = 1;
        const [a, b, c, d, e, f, g, h] = s.colonists;
        a.activity = { kind: 'work', work: 'farm' };
        b.activity = { kind: 'work', work: 'wood' };
        c.activity = { kind: 'work', work: 'stone' };
        d.activity = { kind: 'sleep' }; d.sleep = { bed: true, collapsed: false };
        e.activity = { kind: 'sleep' }; e.sleep = { bed: false, collapsed: false };
        f.activity = { kind: 'sick' };
        g.activity = { kind: 'train' };
        h.away = true; // 活動還沒更新成 away 也不畫
        const m = sceneModel(s);
        const byId = new Map(m.figures.map(x => [x.id, x]));
        expect(m.figures).toHaveLength(7);
        expect(m.away).toBe(1);
        expect(byId.get(a.id)).toMatchObject({ x: fieldAt(0).x + 10, y: fieldAt(0).y + 12 });
        expect(byId.get(b.id)).toMatchObject(SPOT.trees);
        expect(byId.get(c.id)).toMatchObject(SPOT.rocks);
        expect(byId.get(d.id)).toMatchObject({ x: tentAt(0).x, pose: 'lie', mark: 'zzz' });
        expect(byId.get(e.id)).toMatchObject({ y: SPOT.floor.y, pose: 'lie', mark: 'zzz' }); // 沒床睡地上
        expect(byId.get(f.id)).toMatchObject({ pose: 'lie', mark: 'hurt' });
        expect(byId.get(g.id)).toMatchObject({ act: 'train' });
    });

    it('同一個地方的人左右排開，不疊在一起；都在畫面內', () => {
        const s = colony();
        for (const c of s.colonists) c.activity = { kind: 'work', work: 'wood' };
        const spots = sceneModel(s).figures.map(f => `${f.x},${f.y}`);
        expect(new Set(spots).size).toBe(spots.length);
        for (const f of sceneModel(s).figures) {
            expect(f.x).toBeGreaterThan(0);
            expect(f.x).toBeLessThan(SCENE_W);
            expect(f.y).toBeLessThan(SCENE_H);
        }
    });

    it('煮飯、吃飯的人圍著營火，不擋在正中央', () => {
        const s = colony();
        for (const c of s.colonists) c.activity = { kind: 'eat' };
        const figures = sceneModel(s).figures;
        for (const f of figures) expect(Math.abs(f.x - SPOT.fire.x)).toBeGreaterThan(8);
        expect(new Set(figures.map(f => `${f.x},${f.y}`)).size).toBe(figures.length);
    });

    it('襲擊者依剩下的時間逼近，越強人越多', () => {
        const s = colony();
        expect(sceneModel(s).raid).toBeNull();
        const span = RAID_WARNING_HOURS * TICKS_PER_HOUR;
        s.raid = { at: s.tick + span, strength: 1.5, choice: 'fight' };
        expect(sceneModel(s).raid).toEqual({ progress: 0, count: 3 });
        s.tick += span / 2;
        s.raid.strength = 99;
        expect(sceneModel(s).raid).toEqual({ progress: 0.5, count: SHOWN.raider });
    });

    it('建築超過能畫的數量只畫到上限；沒有田的人種田就站在空地', () => {
        const s = colony();
        s.buildings.bed = 20;
        s.buildings.field = 0;
        s.colonists[0].activity = { kind: 'work', work: 'farm' };
        const m = sceneModel(s);
        expect(m.beds).toBe(SHOWN.bed);
        expect(m.figures[0]).toMatchObject({ y: SPOT.idle.y });
    });

    it('貨品箱：不滿 1 件不畫、有就至少一箱、最多 3 箱', () => {
        const s = colony();
        const crates = (goods: number) => { s.resources.goods = goods; return sceneModel(s).crates; };
        expect(crates(0.9)).toBe(0);
        expect(crates(1)).toBe(1);
        expect(crates(GOODS_PER_CRATE + 1)).toBe(2);
        expect(crates(9999)).toBe(SHOWN.crate);
    });

    it('晚上天黑、營火亮著；白天沒人煮飯就不燒', () => {
        const s = colony();
        s.buildings.campfire = 1;
        for (const c of s.colonists) c.activity = { kind: 'idle' };
        s.tick = 0; // 06:00
        expect(sceneModel(s)).toMatchObject({ night: false, fireLit: false });
        s.tick = 15 * TICKS_PER_HOUR; // 21:00
        expect(sceneModel(s)).toMatchObject({ night: true, fireLit: true });
    });
});
