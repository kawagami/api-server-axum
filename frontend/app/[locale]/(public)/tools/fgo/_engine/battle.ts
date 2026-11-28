// 回合模擬：只模擬寶具（不含普攻卡、敵方行動）。純函式，輸入狀態不會被修改。
//
// 回合流程（假設，見 docs SDD「待驗證」）：
//   1. 依序施放技能（從者技能、魔術禮裝技能）
//   2. 寶具階段開始：依當下 NP 決定每發寶具的 OC（＋寶具連鎖 +1/+2、＋upChagetd），同時扣光這些角色的 NP
//   3. 3 發都是 Arts 寶具 → 每人 +20% NP（扣光之後才給，所以會保留）
//   4. 依序施放寶具：函式照資料順序執行（傷害前 buff → 傷害 → 傷害後效果），逐 hit 算傷害與 NP 回收
//      場上敵人已全滅時，後面的寶具取消並退回 NP
//   5. 回合結束：regainNp 回充、buff 回合 -1、冷卻 -1；敵人全滅就換下一波

import { actionValue, consumeCounts, effectiveTraits, sval, tickTurns, type TraitContext } from "./buffs";
import { ARTS_CHAIN_NP, CARD_TRAIT, FULL_NP, MAX_NP, MAX_OC, NP_CARD } from "./constants";
import { calcDamage, calcNpGainPerHit, splitHits } from "./formulas";
import type {
    ActiveBuff,
    BattleSetup,
    BattleState,
    BattleWarning,
    EnemyHitResult,
    EnemySpec,
    EnemyState,
    FuncSpec,
    NpResult,
    Svals,
    TurnPlan,
    TurnReport,
    UnitState,
} from "./types";

/** 每波場上最多 3 隻；後排遞補未模擬 */
const FIELD_SIZE = 3;

/** 和寶具周回無關、安靜略過的函式 */
const IGNORED_FUNCS = new Set([
    "none",
    "gainStar",
    "lossStar",
    "gainHp",
    "gainHpPer",
    "lossHp",
    "lossHpSafe",
    "hastenNpturn",
    "delayNpturn",
    "subState",
    "cardReset",
    "displayBuffstring",
    "instantDeath",
    "forceInstantDeath",
    "addBattlePoint",
]);

/** 會造成寶具傷害、且已模擬的函式 */
const DAMAGE_FUNCS = new Set(["damageNp", "damageNpPierce", "damageNpIndividual", "damageNpStateIndividualFix"]);

/** 和寶具周回無關的 buff（防禦、爆擊、暴擊星、生存…），掛上去但不警告 */
const IGNORED_BUFFS = new Set([
    "upCriticalrate",
    "downCriticalrate",
    "upCriticaldamage",
    "downCriticaldamage",
    "upCriticalpoint",
    "downCriticalpoint",
    "upStarweight",
    "downStarweight",
    "regainStar",
    "upTolerance",
    "downTolerance",
    "upToleranceSubstate",
    "upGrantstate",
    "downGrantstate",
    "avoidState",
    "avoidance",
    "invincible",
    "specialInvincible",
    "breakAvoidance",
    "pierceInvincible",
    "pierceSpecialInvincible",
    "guts",
    "gutsRatio",
    "upHate",
    "upGainHp",
    "downGainHp",
    "upGivegainHp",
    "regainHp",
    "reduceHp",
    "addMaxhp",
    "subMaxhp",
    "upDefence",
    "downAtk",
    "subSelfdamage",
    "upDefencecommandall",
    "upDamagedropnp",
    "donotAct",
    "donotSkill",
    "donotNoble",
    "upResistInstantdeath",
    "upNonresistInstantdeath",
    "upGrantInstantdeath",
    "avoidInstantdeath",
    "upFuncHpReduce",
    "downCriticalRateDamageTaken",
    "downCriticalStarDamageTaken",
    "changeCommandCardType",
    "donotSelectCommandcard",
]);

interface Ctx {
    setup: BattleSetup;
    state: BattleState;
    warnings: BattleWarning[];
    random: number;
}

type Target = { side: "ally"; idx: number } | { side: "enemy"; idx: number };

// ── 初始化 ────────────────────────────────────────────────

export function initBattle(setup: BattleSetup): { state: BattleState; warnings: BattleWarning[] } {
    const warnings: BattleWarning[] = [];
    const state: BattleState = {
        turn: 1,
        wave: 0,
        party: setup.party.map(() => ({ np: 0, cooldowns: [0, 0, 0], buffs: [] })),
        mcCooldowns: [0, 0, 0],
        enemies: spawnWave(setup.waves, 0, warnings),
    };
    const ctx: Ctx = { setup, state, warnings, random: 1000 };
    setup.party.forEach((unit, idx) => {
        for (const p of unit.passives) runFunc(ctx, idx, p.func, p.vals, {});
    });
    return { state, warnings };
}

function spawnWave(waves: BattleSetup["waves"], wave: number, warnings: BattleWarning[]): EnemyState[] {
    const list = waves[wave] ?? [];
    if (list.length > FIELD_SIZE) warnings.push({ code: "waveOverflow", wave, count: list.length });
    return list.slice(0, FIELD_SIZE).map((spec: EnemySpec) => ({ spec, hp: spec.hp, buffs: [] }));
}

function cloneState(s: BattleState): BattleState {
    const cloneBuffs = (bs: ActiveBuff[]) => bs.map((b) => ({ ...b }));
    return {
        turn: s.turn,
        wave: s.wave,
        party: s.party.map((u) => ({ np: u.np, cooldowns: [...u.cooldowns], buffs: cloneBuffs(u.buffs) })),
        mcCooldowns: [...s.mcCooldowns],
        enemies: s.enemies.map((e) => ({ spec: e.spec, hp: e.hp, buffs: cloneBuffs(e.buffs) })),
    };
}

// ── 回合 ──────────────────────────────────────────────────

export function simulateTurn(
    setup: BattleSetup,
    input: BattleState,
    plan: TurnPlan,
    random = 900,
): { state: BattleState; report: TurnReport } {
    const state = cloneState(input);
    const ctx: Ctx = { setup, state, warnings: [], random };

    for (const action of plan.skills) {
        const isMc = action.kind === "mc";
        const skill = isMc ? setup.mysticCode?.skills[action.skill] : setup.party[action.unit]?.skills[action.skill];
        if (!skill) continue;
        const cds = isMc ? state.mcCooldowns : state.party[action.unit].cooldowns;
        const unit = isMc ? undefined : action.unit;
        if (cds[action.skill] > 0) {
            ctx.warnings.push({ code: "skillOnCooldown", unit, skill: action.skill });
            continue;
        }
        cds[action.skill] = skill.cooldown;
        const sel = { ally: action.ally, enemy: action.enemy ?? plan.enemyTarget };
        for (const fn of skill.funcs) runFunc(ctx, unit ?? null, fn.func, fn.vals, sel);
    }

    const nps = resolveNpPhase(ctx, plan);
    const waveCleared = state.enemies.length > 0 && state.enemies.every((e) => e.hp <= 0);
    endTurn(ctx, waveCleared);

    return {
        state,
        report: { nps, npAfter: state.party.map((u) => u.np), waveCleared, warnings: ctx.warnings },
    };
}

function resolveNpPhase(ctx: Ctx, plan: TurnPlan): NpResult[] {
    const { setup, state } = ctx;
    const queue = plan.nps.filter((idx, pos) => {
        if (plan.nps.indexOf(idx) !== pos || !setup.party[idx]) return false;
        if (state.party[idx].np < FULL_NP) {
            ctx.warnings.push({ code: "npNotReady", unit: idx });
            return false;
        }
        return true;
    });

    const plans = queue.map((idx, chainPos) => {
        const u = state.party[idx];
        const chargeUp = actionValue(setup.tables, "chagetd", u.buffs, selfCtx(ctx, idx)).value;
        const oc = clamp(Math.floor(u.np / FULL_NP) + chainPos + chargeUp, 1, MAX_OC);
        return { idx, oc, drained: u.np };
    });
    for (const p of plans) state.party[p.idx].np = 0;

    if (plans.length === 3 && plans.every((p) => setup.party[p.idx].np.card === "arts")) {
        for (const p of plans) addNp(state.party[p.idx], ARTS_CHAIN_NP);
    }

    const results: NpResult[] = [];
    for (const p of plans) {
        if (!state.enemies.some((e) => e.hp > 0)) {
            addNp(state.party[p.idx], p.drained);
            ctx.warnings.push({ code: "npCancelled", unit: p.idx });
            continue;
        }
        const result: NpResult = { unit: p.idx, oc: p.oc, targets: [], refund: 0 };
        for (const fn of setup.party[p.idx].np.funcs) {
            const vals = fn.valsByOc[p.oc - 1] ?? fn.valsByOc[0];
            runFunc(ctx, p.idx, fn.func, vals, { enemy: plan.enemyTarget }, result);
        }
        results.push(result);
    }
    return results;
}

function endTurn(ctx: Ctx, waveCleared: boolean) {
    const { setup, state } = ctx;
    state.party.forEach((u, idx) => {
        const regen = actionValue(setup.tables, "turnendNp", u.buffs, selfCtx(ctx, idx)).value;
        if (regen !== 0) u.np = clamp(u.np + regen, 0, MAX_NP);
        u.buffs = tickTurns(u.buffs);
        u.cooldowns = u.cooldowns.map((c) => Math.max(c - 1, 0));
    });
    for (const e of state.enemies) e.buffs = tickTurns(e.buffs);
    state.mcCooldowns = state.mcCooldowns.map((c) => Math.max(c - 1, 0));
    state.turn += 1;
    if (waveCleared) {
        state.wave += 1;
        state.enemies = spawnWave(setup.waves, state.wave, ctx.warnings);
    }
}

// ── 函式執行 ──────────────────────────────────────────────

function runFunc(
    ctx: Ctx,
    caster: number | null,
    func: FuncSpec,
    vals: Svals,
    sel: { ally?: number; enemy?: number },
    np?: NpResult,
) {
    if (IGNORED_FUNCS.has(func.type)) return;
    const unit = caster ?? undefined;
    const rate = Math.abs(sval(vals, "Rate") ?? 1000);
    if (rate < 1000) ctx.warnings.push({ code: "chance", funcType: func.type, rate, unit });

    const targets = resolveTargets(ctx, caster, func, sel);
    if (!targets) {
        ctx.warnings.push({ code: "unsupportedTarget", targetType: func.target, unit });
        return;
    }

    if (DAMAGE_FUNCS.has(func.type)) {
        if (caster === null || !np) return;
        // 次數型 buff 一發寶具只扣一次（全體寶具打完所有敵人才扣）
        const used = new Set<ActiveBuff>();
        for (const t of targets) {
            if (t.side !== "enemy") continue;
            const r = attack(ctx, caster, t.idx, func, vals);
            np.targets.push(r.result);
            for (const b of r.used) used.add(b);
        }
        const actor = ctx.state.party[caster];
        actor.buffs = consumeCounts(actor.buffs, used);
        np.refund = np.targets.reduce((s, r) => s + r.refund, 0);
        return;
    }

    const value = sval(vals, "Value") ?? 0;
    switch (func.type) {
        case "addState":
        case "addStateShort": {
            const spec = func.buff;
            if (!spec) return;
            if (!IGNORED_BUFFS.has(spec.type) && !isBuffModelled(ctx, spec.type)) {
                ctx.warnings.push({ code: "unsupportedBuff", buffType: spec.type, unit });
            }
            for (const t of targets) {
                const holder = t.side === "ally" ? ctx.state.party[t.idx] : ctx.state.enemies[t.idx];
                holder.buffs.push({ spec, value, turn: sval(vals, "Turn") ?? -1, count: sval(vals, "Count") ?? -1 });
            }
            return;
        }
        case "gainNp":
            for (const t of targets) if (t.side === "ally") addNp(ctx.state.party[t.idx], value);
            return;
        case "lossNp":
            for (const t of targets) if (t.side === "ally") addNp(ctx.state.party[t.idx], -value);
            return;
        case "shortenSkill":
            for (const t of targets) {
                if (t.side !== "ally") continue;
                const u = ctx.state.party[t.idx];
                u.cooldowns = u.cooldowns.map((c) => Math.max(c - value, 0));
            }
            return;
        default:
            ctx.warnings.push({ code: "unsupportedFunc", funcType: func.type, unit });
    }
}

let modelledCache: { tables: BattleSetup["tables"]; set: Set<string> } | null = null;

/** buff type 有沒有被引擎用到的 action 吃進去 */
function isBuffModelled(ctx: Ctx, type: string): boolean {
    const tables = ctx.setup.tables;
    if (modelledCache?.tables !== tables) {
        // 不屬於任何 action、由引擎直接判斷的 buff
        const set = new Set<string>(["addIndividuality", "pierceDefence"]);
        for (const name of USED_ACTIONS) {
            const a = tables.buffActions[name];
            if (a) for (const t of [...a.plusTypes, ...a.minusTypes]) set.add(t);
        }
        modelledCache = { tables, set };
    }
    return modelledCache.set.has(type);
}

const USED_ACTIONS = [
    "commandAtk",
    "commandDef",
    "atk",
    "defence",
    "defencePierce",
    "specialdefence",
    "damage",
    "damageIndividuality",
    "damageIndividualityActiveonly",
    "damageDef",
    "npdamage",
    "damageSpecial",
    "givenDamage",
    "receiveDamage",
    "commandNpAtk",
    "commandNpDef",
    "dropNp",
    "chagetd",
    "turnendNp",
];

function resolveTargets(ctx: Ctx, caster: number | null, func: FuncSpec, sel: { ally?: number; enemy?: number }): Target[] | null {
    const { state, setup } = ctx;
    const allies = state.party.map((_, idx) => idx);
    const aliveEnemies = state.enemies.flatMap((e, idx) => (e.hp > 0 ? [idx] : []));
    let list: Target[];
    switch (func.target) {
        case "self":
            if (caster === null) return [];
            list = [{ side: "ally", idx: caster }];
            break;
        case "ptAll":
        case "ptFull":
            list = allies.map((idx) => ({ side: "ally", idx }));
            break;
        case "ptOther":
        case "ptOtherFull":
            list = allies.filter((idx) => idx !== caster).map((idx) => ({ side: "ally", idx }));
            break;
        case "ptOne": {
            const idx = sel.ally ?? caster ?? 0;
            list = state.party[idx] ? [{ side: "ally", idx }] : [];
            break;
        }
        case "enemy": {
            const want = sel.enemy;
            const idx = want !== undefined && aliveEnemies.includes(want) ? want : aliveEnemies[0];
            list = idx === undefined ? [] : [{ side: "enemy", idx }];
            break;
        }
        case "enemyAll":
            list = aliveEnemies.map((idx) => ({ side: "enemy", idx }));
            break;
        default:
            return null;
    }
    if (func.targetTraits.length === 0) return list;
    return list.filter((t) => {
        const traits =
            t.side === "ally"
                ? effectiveTraits(setup.party[t.idx].traits, state.party[t.idx].buffs)
                : effectiveTraits(state.enemies[t.idx].spec.traits, state.enemies[t.idx].buffs);
        return func.targetTraits.some((tr) => traits.includes(tr));
    });
}

// ── 攻擊 ──────────────────────────────────────────────────

function attack(
    ctx: Ctx,
    caster: number,
    enemyIdx: number,
    func: FuncSpec,
    vals: Svals,
): { result: EnemyHitResult; used: ActiveBuff[] } {
    const { setup, state } = ctx;
    const tables = setup.tables;
    const spec = setup.party[caster];
    const actor = state.party[caster];
    const enemy = state.enemies[enemyIdx];
    const card = spec.np.card;
    const cardTraits = [CARD_TRAIT[card], ...spec.np.traits];

    const actorTraits = effectiveTraits(spec.traits, actor.buffs, cardTraits);
    const enemyTraits = effectiveTraits(enemy.spec.traits, enemy.buffs);
    // 防禦側 buff 的卡色條件（例如「Buster 耐性下降」）也是看進攻卡，所以兩側都帶卡片 trait
    const atkCtx: TraitContext = { self: actorTraits, op: enemyTraits };
    const defCtx: TraitContext = { self: [...enemyTraits, ...cardTraits], op: actorTraits };

    const used: ActiveBuff[] = [];
    const usedEnemy: ActiveBuff[] = [];
    const av = (name: string) => {
        const r = actionValue(tables, name, actor.buffs, atkCtx);
        used.push(...r.used);
        return r.value;
    };
    const dv = (name: string) => {
        const r = actionValue(tables, name, enemy.buffs, defCtx);
        usedEnemy.push(...r.used);
        return r.value;
    };

    const pierce = func.type === "damageNpPierce" || actor.buffs.some((b) => b.spec.type === "pierceDefence");
    let superEffective = 1000;
    const target = sval(vals, "Target");
    const correction = sval(vals, "Correction") ?? 1000;
    if (func.type === "damageNpIndividual" && target !== undefined && enemyTraits.includes(target)) {
        superEffective = correction;
    }
    if (func.type === "damageNpStateIndividualFix" && target !== undefined && enemy.buffs.some((b) => b.spec.traits.includes(target))) {
        superEffective = correction;
    }

    const damage = calcDamage({
        atk: spec.atk,
        npValue: sval(vals, "Value") ?? 0,
        firstCardBonus: 0,
        cardAdjustAtk: NP_CARD[card].adjustAtk,
        cardMod: av("commandAtk") - dv("commandDef"),
        classAtkRate: tables.classAttackRate[spec.className] ?? 1000,
        classRelation: tables.classRelation[spec.className]?.[enemy.spec.className] ?? 1000,
        attributeRelation: tables.attributeRelation[spec.attribute]?.[enemy.spec.attribute] ?? 1000,
        random: ctx.random,
        atkMod: av("atk") - dv(pierce ? "defencePierce" : "defence"),
        specialDefMod: dv("specialdefence"),
        powerMod: av("damage") + av("damageIndividuality") + av("damageIndividualityActiveonly") + dv("damageDef"),
        npDamageMod: av("npdamage"),
        damageSpecialMod: av("damageSpecial"),
        superEffective,
        dmgPlusAdd: av("givenDamage"),
        selfDmgCutAdd: dv("receiveDamage"),
    });

    const cardMod = av("commandNpAtk") - dv("commandNpDef");
    const npGainMod = av("dropNp") - 1000;
    const hpBefore = enemy.hp;
    let hp = hpBefore;
    let refund = 0;
    for (const hit of splitHits(damage, spec.np.hits)) {
        hp -= hit;
        refund += calcNpGainPerHit({
            npRate: spec.np.npRate,
            firstCardBonus: 0,
            cardAdjustTd: NP_CARD[card].adjustTdGauge,
            cardMod,
            enemyRate: enemy.spec.tdRate,
            npGainMod,
            critical: false,
            // 擊殺的那一 hit 也算 overkill（fgo-docs 測試案例 hp1 = all overkill hits）
            overkill: hp <= 0,
        });
    }
    enemy.hp = hp;
    addNp(actor, refund);
    enemy.buffs = consumeCounts(enemy.buffs, usedEnemy);

    return { result: { enemy: enemyIdx, damage, hpBefore, hpAfter: hp, killed: hp <= 0, refund }, used };
}

// ── 小工具 ────────────────────────────────────────────────

function selfCtx(ctx: Ctx, idx: number): TraitContext {
    const traits = effectiveTraits(ctx.setup.party[idx].traits, ctx.state.party[idx].buffs);
    return { self: traits, op: [] };
}

function addNp(u: UnitState, v: number) {
    u.np = clamp(u.np + v, 0, MAX_NP);
}

function clamp(v: number, lo: number, hi: number) {
    return Math.min(Math.max(v, lo), hi);
}
