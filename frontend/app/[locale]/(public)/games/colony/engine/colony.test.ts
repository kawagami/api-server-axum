import { describe, expect, it, vi } from 'vitest';
import { advance, catchUp, summarize } from './advance';
import { cancelJob, canEnqueue, enqueueBuilding, setPriority, setTarget } from './actions';
import { CARAVAN_HOURS, GOALS, MAX_SKILL, OFFLINE_CAP_TICKS, TICK_MS, TICKS_PER_DAY, TICKS_PER_HOUR, WORKS, type Priority, type RelicId, type WorkId } from './defs';
import { parseSave, serializeSave, SAVE_VERSION, type SaveFile } from './save';
import { newColony, type ColonyState, type LogEntry } from './state';
import { foodOutlook, moodOf, step } from './step';

// 這個檔測核心規則：關掉每日隨機事件（事件在 events.test.ts 另外測）
vi.mock('./defs', async importOriginal => ({ ...(await importOriginal<typeof import('./defs')>()), EVENT_CHANCE: 0 }));

const NAMES = ['甲', '乙', '丙', '丁'];

/** 技能全部 5 級（產出倍率 ×1）、沒有特質、優先度全部指定，方便算數字 */
function colony(priorities: Partial<Record<WorkId, Priority>> = {}): ColonyState {
    const s = newColony(1, NAMES);
    s.goalsDone = [...GOALS]; // 目標獎勵會改資源與人數，規則測試不要被干擾
    for (const c of s.colonists) {
        c.traits = [];
        for (const w of WORKS) {
            c.skills[w] = { level: 5, xp: 0 };
            c.priorities[w] = priorities[w] ?? 0;
        }
    }
    return s;
}

const hours = (n: number) => n * TICKS_PER_HOUR;

describe('newColony', () => {
    it('從名字池抽 3 個不重複的名字，並寫下成立日誌', () => {
        const s = newColony(7, NAMES);
        const names = s.colonists.map(c => c.name);
        expect(new Set(names).size).toBe(3);
        expect(names.every(n => NAMES.includes(n))).toBe(true);
        expect(s.log[0]).toMatchObject({ kind: 'founded', names });
    });
});

describe('確定性', () => {
    it('同種子、同 tick 數 → 狀態完全一樣', () => {
        const a = advance(newColony(42, NAMES), TICKS_PER_DAY * 5);
        const b = advance(newColony(42, NAMES), TICKS_PER_DAY * 5);
        expect(a).toEqual(b);
    });

    it('advance(n) 等於連續呼叫 step n 次，且不改傳入的 state', () => {
        const start = newColony(3, NAMES);
        const snapshot = structuredClone(start);
        const viaAdvance = advance(start, 500);
        const manual = structuredClone(start);
        for (let i = 0; i < 500; i++) step(manual);
        expect(viaAdvance).toEqual(manual);
        expect(start).toEqual(snapshot);
    });
});

describe('catchUp', () => {
    const s = newColony(1, NAMES);

    it('餘數留到下次', () => {
        const r = catchUp(s, 0, TICK_MS * 2 + 1234);
        expect(r.ran).toBe(2);
        expect(r.lastTs).toBe(TICK_MS * 2);
        expect(r.capped).toBe(false);
    });

    it('超過離線上限只算 12 小時，多的丟掉', () => {
        const now = 13 * 60 * 60 * 1000 + 777;
        const r = catchUp(s, 0, now);
        expect(r.ran).toBe(OFFLINE_CAP_TICKS);
        expect(r.capped).toBe(true);
        expect(r.lastTs).toBe(now - 777);
        expect(r.state.tick).toBe(OFFLINE_CAP_TICKS);
    });

    it('系統時間倒退不倒扣', () => {
        const r = catchUp(s, 10_000, 5_000);
        expect(r.ran).toBe(0);
        expect(r.lastTs).toBe(5_000);
        expect(r.state).toBe(s);
    });

    it('不到一個 tick 什麼都不做', () => {
        const r = catchUp(s, 0, TICK_MS - 1);
        expect(r).toEqual({ state: s, lastTs: 0, ran: 0, capped: false });
    });
});

describe('不會死', () => {
    it('沒有食物、也沒有田，跑 60 天全員都還在，只是虛弱', () => {
        const s = colony();
        s.resources.rawFood = 0;
        s.resources.meal = 0;
        s.buildings.field = 0;
        const after = advance(s, TICKS_PER_DAY * 60);
        expect(after.colonists).toHaveLength(3);
        for (const c of after.colonists) {
            expect(c.food).toBe(0);
            expect(['weak', 'sleep']).toContain(c.activity.kind);
        }
        expect(after.log.filter(e => e.kind === 'weak')).toHaveLength(3);
    });

    it('虛弱的人吃到東西就恢復工作', () => {
        const s = colony({ wood: 1 });
        s.resources.rawFood = 0;
        s.resources.meal = 0;
        s.buildings.field = 0;
        const starving = advance(s, hours(30)); // 隔天 12:00，飽食早已歸零
        expect(starving.colonists[0].activity.kind).toBe('weak');
        starving.resources.meal = 10;
        starving.resources.wood = 0; // 30 小時內早已砍到上限
        const fed = advance(starving, 2);
        expect(fed.colonists[0].food).toBeGreaterThan(0);
        expect(fed.colonists[0].activity).toEqual({ kind: 'work', work: 'wood' });
    });

    it('虛弱的人會勉強種田（不看優先度），全員餓昏也爬得起來', () => {
        const s = colony({ wood: 1 }); // 沒人負責種田
        s.resources.rawFood = 0;
        s.resources.meal = 0;
        for (const c of s.colonists) c.food = 0;
        // 種出來的生食馬上被吃掉，飽食在 0 附近上下，所以看整段期間有沒有人恢復過、回去工作過
        let st = s;
        let recovered = false;
        let worked = false;
        for (let h = 0; h < 72; h++) {
            st = advance(st, hours(1));
            recovered ||= st.colonists.some(c => c.food > 0);
            worked ||= st.colonists.some(c => c.activity.kind === 'work');
        }
        expect(recovered).toBe(true);
        expect(worked).toBe(true);
    });
});

describe('工作指派', () => {
    const works = (s: ColonyState) => s.colonists.map(c => c.activity.kind === 'work' ? c.activity.work : c.activity.kind);

    it('同優先度依欄位順序（伐木在採石左邊），同一份工作先只排一半的人', () => {
        expect(works(advance(colony({ wood: 1, stone: 1 }), 1))).toEqual(['wood', 'wood', 'stone']);
    });

    it('只有一種事可做時大家照樣擠著做，不會因為人滿去練武', () => {
        expect(works(advance(colony({ wood: 1 }), 1))).toEqual(['wood', 'wood', 'wood']);
    });

    it('一半是照能上工的人算：有人生病時，剩下兩人也分頭做', () => {
        const s = colony({ wood: 1, stone: 1 });
        s.colonists[0].sickUntil = 999;
        expect(works(advance(s, 1)).slice(1)).toEqual(['wood', 'stone']);
    });

    it('人滿也不會跳去做低優先度的事', () => {
        const s = colony({ wood: 1 });
        for (const c of s.colonists) c.priorities.stone = 2;
        expect(works(advance(s, 1))).toEqual(['wood', 'wood', 'wood']);
    });

    it('同優先度：佇列缺石材時先採石；研究台有項目時研究排在囤木材前面', () => {
        const short = colony({ wood: 1, stone: 1 });
        short.queue.push({ id: 99, building: 'storehouse', progress: 0, started: false, blockedLogged: false });
        short.resources.wood = 60; // 木材夠、石材不夠
        expect(works(advance(short, 1))).toEqual(['stone', 'stone', 'wood']);

        const research = colony({ wood: 1, research: 1 });
        research.buildings.researchBench = 1;
        research.research.current = 'stove';
        expect(works(advance(research, 1))).toEqual(['research', 'research', 'wood']);
        // 建材不夠時還是先去採
        research.queue.push({ id: 99, building: 'bed', progress: 0, started: false, blockedLogged: false });
        research.resources.wood = 0;
        expect(works(advance(research, 1))).toEqual(['wood', 'wood', 'research']);
    });

    it('存糧夠吃 3 天時，種田排到伐木採石後面', () => {
        const hungry = colony({ farm: 1, wood: 1 });
        hungry.resources.rawFood = 0;
        hungry.resources.meal = 0;
        expect(advance(hungry, 1).colonists[0].activity).toEqual({ kind: 'work', work: 'farm' });
        const full = colony({ farm: 1, wood: 1 });
        full.resources.rawFood = 100;
        full.resources.meal = 0;
        full.resources.wood = 0;
        expect(works(advance(full, 1))).toEqual(['wood', 'wood', 'wood']); // 生食已到上限，第三個人也沒田可種
    });

    it('存糧夠時種田仍排在工藝前面（工藝永遠有事做，排在它後面存糧會一直壓在邊緣）', () => {
        const s = colony({ farm: 1, craft: 1 });
        s.buildings.workbench = 1;
        s.resources.wood = 100;
        s.resources.rawFood = 90;
        s.resources.meal = 0;
        for (const c of s.colonists) c.skills.combat = { level: MAX_SKILL, xp: 0 };
        // 2 塊田一個 tick 只夠一個人種，其他人去做工藝
        expect(works(advance(s, 1))).toEqual(['farm', 'craft', 'craft']);
    });

    it('戰鬥還沒練滿的人最多一半放下工藝去練武；工藝沒事做時不會擠掉別的工作', () => {
        const s = colony({ craft: 1 });
        s.buildings.workbench = 1;
        s.resources.wood = 100;
        for (const c of s.colonists) c.skills.combat = { level: 3, xp: 0 };
        // 3 人能上工 → 一半無條件進位是 2 人練武，1 人做工藝
        expect(works(advance(s, 1))).toEqual(['train', 'train', 'craft']);
        // 練滿的人照做工藝
        s.colonists[0].skills.combat.level = MAX_SKILL;
        expect(works(advance(s, 1))).toEqual(['craft', 'train', 'train']);

        // 工藝優先度最高但沒料可做：照樣去做第二優先的伐木，不會被練武擠掉
        const busy = colony({ craft: 1, wood: 2 });
        busy.buildings.workbench = 1;
        for (const c of busy.colonists) c.skills.combat = { level: 3, xp: 0 };
        expect(works(advance(busy, 1))).toEqual(['wood', 'wood', 'wood']);
    });

    it('糧食預估：需求、產能、還能撐幾天、沒人種田', () => {
        const s = colony({ wood: 1 });
        s.resources.rawFood = 10;
        s.resources.meal = 0;
        const f = foodOutlook(s);
        expect(f.need).toBeCloseTo(3 * 4 * 24);
        expect(f.grow).toBeCloseTo(2 * 1.5 * 24 * 30); // 2 塊田、春天
        expect(f.daysLeft).toBe(Infinity);
        expect(f.noFarmer).toBe(true);
        s.buildings.field = 0;
        expect(foodOutlook(s).daysLeft).toBeCloseTo((10 * 30) / (3 * 4 * 24));
    });

    it('數字小的優先', () => {
        const s = advance(colony({ wood: 2, stone: 1 }), 1);
        expect(s.colonists[0].activity).toEqual({ kind: 'work', work: 'stone' });
    });

    it('到目標庫存就換下一項', () => {
        let s = colony({ wood: 1, stone: 2 });
        s = setTarget(s, 'wood', 41);
        s = advance(s, hours(1));
        expect(s.resources.wood).toBeCloseTo(41);
        expect(s.colonists[0].activity).toEqual({ kind: 'work', work: 'stone' });
    });

    it('農田產能用完，多的人換下一項', () => {
        const s = colony({ farm: 1, wood: 2 });
        s.buildings.field = 1;
        const after = advance(s, hours(1));
        // 1 塊農田每小時最多 1.5；每人每小時能種 2，第一個人就用完了
        expect(after.resources.rawFood - s.resources.rawFood).toBeCloseTo(1.5);
        const works = after.colonists.map(c => c.activity.kind === 'work' && c.activity.work);
        expect(works).toEqual(['farm', 'wood', 'wood']);
    });

    it('沒事做的人練武，累積戰鬥經驗', () => {
        const s = colony(); // 誰都不做任何工作
        const after = advance(s, hours(2));
        expect(after.colonists.every(c => c.activity.kind === 'train')).toBe(true);
        expect(after.colonists[0].skills.combat.xp + after.colonists[0].skills.combat.level * 1000)
            .toBeGreaterThan(s.colonists[0].skills.combat.xp + s.colonists[0].skills.combat.level * 1000);
    });

    it('戰鬥練滿了就不練武，顯示閒晃', () => {
        const s = colony();
        s.colonists[0].skills.combat = { level: 10, xp: 0 };
        expect(works(advance(s, 1))).toEqual(['idle', 'train', 'train']);
    });

    it('沒有營火不能烹飪', () => {
        const s = advance(colony({ cook: 1 }), 1);
        expect(s.colonists[0].activity.kind).toBe('train');
        const withFire = colony({ cook: 1 });
        withFire.buildings.campfire = 1;
        expect(advance(withFire, 1).colonists[0].activity).toEqual({ kind: 'work', work: 'cook' });
    });

    it('工作累積經驗值會升級', () => {
        const s = colony({ wood: 1 });
        s.resources.wood = 0;
        s.targets.wood = 0;
        s.targets.stone = 100;
        const c = s.colonists[0];
        c.priorities.wood = 0;
        c.priorities.stone = 1;
        c.skills.stone = { level: 0, xp: 0 };
        // 0 → 1 級要 8 小時
        const after = advance(s, hours(8));
        expect(after.colonists[0].skills.stone.level).toBe(1);
        expect(after.log.some(e => e.kind === 'levelUp' && e.skill === 'stone')).toBe(true);
    });
});

describe('建造', () => {
    it('材料不夠卡住（日誌只寫一次），補足後蓋好', () => {
        let s = colony({ build: 1 });
        s.resources.wood = 0;
        s = enqueueBuilding(s, 'bed');
        s = advance(s, hours(2));
        expect(s.buildings.bed).toBe(0);
        expect(s.log.filter(e => e.kind === 'buildBlocked')).toHaveLength(1);
        s.resources.wood = 20;
        s = advance(s, hours(1));
        expect(s.buildings.bed).toBe(1);
        expect(s.resources.wood).toBe(5);
        expect(s.queue).toHaveLength(0);
    });

    it('取消已開工的退一半材料，未開工的不扣也不退', () => {
        let s = colony({ build: 1 });
        s = enqueueBuilding(s, 'storehouse');
        s.resources.wood = 40;
        s.resources.stone = 30;
        s = advance(s, 1);
        expect(s.queue[0].started).toBe(true);
        s = cancelJob(s, s.queue[0].id);
        expect(s.resources).toMatchObject({ wood: 20, stone: 15 });

        let t = colony();
        t = enqueueBuilding(t, 'bed');
        const wood = t.resources.wood;
        t = cancelJob(t, t.queue[0].id);
        expect(t.resources.wood).toBe(wood);
    });

    it('營火最多一座（佇列裡的也算）', () => {
        let s = colony();
        expect(canEnqueue(s, 'campfire')).toBe(true);
        s = enqueueBuilding(s, 'campfire');
        expect(canEnqueue(s, 'campfire')).toBe(false);
        expect(enqueueBuilding(s, 'campfire')).toBe(s);
    });

    it('倉庫提高上限（目標庫存預設不限，跟著上限走）', () => {
        const s = colony({ wood: 1 });
        s.buildings.storehouse = 1;
        const after = advance(s, TICKS_PER_DAY * 3);
        expect(after.resources.wood).toBeCloseTo(200);
    });
});

describe('需求', () => {
    it('22:00 去睡；沒床睡地上，醒來有「睡地上」', () => {
        const s = colony();
        const night = advance(s, hours(16) + 2); // 22:00 可能先吃一頓，22:10 一定睡了
        expect(night.colonists.every(c => c.activity.kind === 'sleep')).toBe(true);
        const morning = advance(night, hours(8));
        expect(morning.colonists[0].sleep).toBeNull();
        expect(morning.colonists[0].thoughts.map(t => t.id)).toContain('sleptFloor');
    });

    it('床不夠時只有部分人睡床', () => {
        const s = colony();
        s.buildings.bed = 2;
        const night = advance(s, hours(16) + 2);
        expect(night.colonists.map(c => c.sleep?.bed)).toEqual([true, true, false]);
    });

    it('睡前飽食不夠先吃一頓，有糧食就不會半夜餓到歸零', () => {
        const evening = advance(colony({ farm: 1, wood: 2 }), hours(16)); // 下一個 tick 是 22:00
        for (const c of evening.colonists) { c.food = 40; c.rest = 50; }
        const late = advance(evening, 1);
        expect(late.colonists.every(c => c.activity.kind === 'eat')).toBe(true);
        const after = advance(late, TICKS_PER_DAY * 10);
        expect(after.log.filter(e => e.kind === 'weak')).toHaveLength(0);
    });

    it('睡著時快餓昏了會起來吃一頓，吃完繼續睡', () => {
        const night = advance(colony(), hours(18)); // 00:00
        const c = night.colonists[0];
        expect(c.sleep).not.toBeNull();
        c.food = 9.5;
        night.resources.rawFood = 10;
        const woke = advance(night, 1);
        expect(woke.colonists[0].activity.kind).toBe('eat');
        // 生食一份 +30 還低於睡前門檻，會再吃一份才睡
        expect(advance(woke, 2).colonists[0].activity.kind).toBe('sleep');
    });

    it('有餐點先吃餐點（心情加分），沒有才吃生食（心情扣分）', () => {
        const s = colony();
        for (const c of s.colonists) c.food = 30;
        s.resources.meal = 1;
        s.resources.rawFood = 10;
        const after = advance(s, 1);
        expect(after.resources.meal).toBe(0);
        expect(after.resources.rawFood).toBe(8);
        expect(after.colonists[0].thoughts.map(t => t.id)).toEqual(['ateMeal']);
        expect(after.colonists[1].thoughts.map(t => t.id)).toEqual(['ateRaw']);
        expect(moodOf(after.colonists[1], after.effects)).toBe(45);
    });
});

describe('summarize', () => {
    it('列出資源變化、蓋好的建築；建築與升級不重複列進事件，升級只算次數', () => {
        let before = colony({ build: 1 });
        before = enqueueBuilding(before, 'bed');
        const after = advance(before, hours(3));
        const sum = summarize(before, after, hours(3) * TICK_MS);
        expect(sum.ticks).toBe(hours(3));
        expect(sum.built).toEqual({ bed: 1 });
        expect(sum.resources.wood).toBe(-15);
        expect(sum.events.map(e => e.kind)).not.toContain('built');
        expect(sum.events.map(e => e.kind)).not.toContain('levelUp');
        expect(sum.levelUps).toBe(after.log.filter(e => e.kind === 'levelUp').length);
        expect(sum.capped).toBe(false);
    });

    it('摘要只列現在還在的那支商隊；來了又走的不列', () => {
        const before = colony();
        const after = advance(before, hours(30));
        after.log.push({ seq: ++after.logSeq, tick: 1, kind: 'caravanArrive' });
        after.log.push({ seq: ++after.logSeq, tick: 100, kind: 'caravanArrive' });
        const arrive = (s: ColonyState) => summarize(before, s, hours(30) * TICK_MS).events.filter(e => e.kind === 'caravanArrive').map(e => e.tick);
        expect(arrive(after)).toEqual([]);
        after.caravan = { until: 100 + CARAVAN_HOURS * TICKS_PER_HOUR, recruited: false, relic: null };
        expect(arrive(after)).toEqual([100]);
    });

    it('重複的遠征、擊退襲擊合併成統計；過期的季節、天氣、生病、預警不列', () => {
        const before = colony();
        const after = structuredClone(before);
        after.tick += 100;
        const push = (e: LogEntry extends infer E ? (E extends unknown ? Omit<E, 'seq' | 'tick'> : never) : never) => after.log.push({ ...e, seq: ++after.logSeq, tick: after.tick } as LogEntry);
        const trip = (success: boolean, silver: number, relics: RelicId[]) =>
            push({ kind: 'expeditionReturn', expedition: 'near', success, silver, relics, injured: [], again: true });
        const [a, b] = after.colonists;
        push({ kind: 'goodsSold', goods: 30, silver: 30 });
        push({ kind: 'goodsSold', goods: 12, silver: 12 });
        push({ kind: 'seasonStart', season: 'summer' });
        push({ kind: 'effectStart', effect: 'coldSnap' });
        push({ kind: 'sickStart', name: a.name });
        push({ kind: 'sickStart', name: b.name });
        push({ kind: 'raidWarning', strength: 2 });
        push({ kind: 'raidWon', silver: 10, injured: [] });
        trip(true, 20, ['armor']);
        trip(false, 0, []);
        push({ kind: 'raidWarning', strength: 3 });
        push({ kind: 'raidWon', silver: 15, injured: [] });
        push({ kind: 'raidLost', stolen: 0.3, injured: [] });
        push({ kind: 'seasonStart', season: 'autumn' });
        push({ kind: 'sickStart', name: b.name });
        b.sickUntil = after.tick + 10;
        trip(true, 25, ['saw', 'armor']);
        const sum = summarize(before, after, hours(1) * TICK_MS);
        expect(sum.goodsSold).toEqual({ goods: 42, silver: 42 });
        expect(sum.expeditions).toEqual({ trips: 3, won: 2, silver: 45, relics: ['armor', 'saw', 'armor'] });
        expect(sum.raidsWon).toEqual({ count: 2, silver: 25 });
        // 病好了的 a 不列；b 病了兩次只列還在病的那次
        expect(sum.events.map(e => e.kind)).toEqual(['raidLost', 'seasonStart', 'sickStart']);
        expect(sum.events.filter(e => e.kind === 'sickStart').map(e => e.seq)).toEqual([after.logSeq - 1]);
        expect(sum.events.find(e => e.kind === 'seasonStart')).toMatchObject({ season: 'autumn' });

        // 還沒打的襲擊、還在的天氣照列；只發生一次的遠征照原本那行列
        after.raid = { at: after.tick + 36, strength: 3, choice: 'fight' };
        after.effects = [{ id: 'coldSnap', until: after.tick + 50 }];
        after.log = after.log.filter(e => e.kind !== 'expeditionReturn' || e.success === false);
        const sum2 = summarize(before, after, hours(1) * TICK_MS);
        expect(sum2.expeditions).toBeNull();
        after.log = after.log.filter(e => e.kind !== 'goodsSold');
        expect(summarize(before, after, hours(1) * TICK_MS).goodsSold).toBeNull();
        expect(sum2.events.map(e => e.kind)).toEqual(['effectStart', 'expeditionReturn', 'raidWarning', 'raidLost', 'seasonStart', 'sickStart']);
    });

    it('現實時間遠多於推進的 tick → 標示被上限截掉', () => {
        const before = colony();
        const after = advance(before, 10);
        expect(summarize(before, after, 13 * 60 * 60 * 1000).capped).toBe(true);
    });
});

describe('存檔', () => {
    const save: SaveFile = { version: SAVE_VERSION, rev: 3, lastTs: 123, state: advance(newColony(5, NAMES), 300) };

    it('存了讀得回來', () => {
        expect(parseSave(serializeSave(save))).toEqual(save);
    });

    it('壞掉的 JSON、不認得的版本、缺欄位一律 null', () => {
        expect(parseSave('{not json')).toBeNull();
        expect(parseSave(JSON.stringify({ ...save, version: 999 }))).toBeNull();
        const broken = structuredClone(save) as unknown as { state: { colonists: { skills: unknown }[] } };
        broken.state.colonists[0].skills = {};
        expect(parseSave(JSON.stringify(broken))).toBeNull();
        expect(parseSave('null')).toBeNull();
    });

    it('操作後的狀態也能存讀', () => {
        let s = setPriority(save.state, s0(save.state), 'farm', 1);
        s = enqueueBuilding(s, 'campfire');
        expect(parseSave(serializeSave({ ...save, state: s }))?.state).toEqual(s);
    });
});

function s0(s: ColonyState) {
    return s.colonists[0].id;
}
