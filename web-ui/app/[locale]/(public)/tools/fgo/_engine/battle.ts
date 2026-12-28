// 回合模擬：只模擬寶具（不含普攻卡、敵方行動）。純函式，輸入狀態不會被修改。
//
// 回合流程（部分是假設，待實測清單見 web-ui/ARCHITECTURE.md「FGO 周回規劃器」的「還是假設、要對遊戲實測的」）：
//   1. 依序施放技能（從者技能、魔術禮裝技能）
//   2. 寶具階段開始：依當下 NP 決定每發寶具的 OC（＋寶具連鎖 +1/+2、＋upChagetd），同時扣光這些角色的 NP
//   3. 3 發都是 Arts 寶具 → 每人 +20% NP（扣光之後才給，所以會保留）
//   4. 依序施放寶具：函式照資料順序執行（傷害前 buff → 傷害 → 傷害後效果），逐 hit 算傷害與 NP 回收
//      每發寶具結束後，死掉的敵人由後排依序遞補；場上與後排都沒有敵人時，後面的寶具取消並退回 NP
//   5. 回合結束：selfturnendFunction 觸發、regainNp 回充、buff 回合 -1（delayFunction 到期觸發）、冷卻 -1；
//      敵人全滅就換下一波
//
// 觸發型 buff（svals Value = skill id、Value2 = 等級，技能資料由 setup.triggers 提供）：
//   attackBeforeFunction           寶具傷害前，一發一次
//   attackAfterFunction            寶具傷害後，每個被打到的敵人各一次（假設：MainOnly 才是只算主目標）
//   attackAfterFunctionMainOnly    寶具傷害後，只對主目標一次
//   selfturnendFunction            回合結束
//   delayFunction                  buff 到期時
//   entryFunction                  上場時（開場、換人上場）
//
// 換人（replaceMember，例：迦勒底戰鬥服 Order Change）：
//   - 只有場上的人能放技能、開寶具；全隊（ptAll / ptOther）只算場上的人
//   - 後排的被動與禮裝效果在第一次上場時才套用（使用者指定的假設）
//   - 換下場的人保留 buff 與冷卻；在後排時冷卻與 buff 回合數都不會減少（假設）
// commandattack*（說明為「普通攻擊時」）與受擊／死亡類觸發和寶具周回無關，安靜略過。
//
// funcquestTvals（只在特定場地／活動關卡生效）對照「關卡特性 ＋ 戰鬥中的場地變化」，任一符合才執行。
//
// 場地變化（addFieldChangeToField，例：Archetype：Earth 寶具的〔千年城〕）：FieldIndividuality 加進場地特性，
// 持續 Turn 回合（施放當回合算第 1 回合，回合結束 -1，同 buff）、跨波保留。假設是「加上」而不是取代關卡原有特性；
// RemoveFieldBuffActorDeath（施放者死亡就解除）不模擬（寶具周回我方不會死）。
//
// 行動限制：donotReplace（例：奧伯隆 S3 的副作用）不能被 Order Change 換上換下；
// donotAct（睡眠、暈眩…）與 donotNoble（寶具封印）不能開寶具 —— 技能照常能放（遊戲內行動不能不影響技能）。

import { actionValue, buffApplies, consumeCounts, effectiveTraits, sval, tickTurns, type TraitContext } from "./buffs";
import { ARTS_CHAIN_NP, CARD_TRAIT, FULL_NP, MAX_NP, MAX_OC, NP_CARD, TRIGGER_BUFF_TYPES } from "./constants";
import { calcDamage, calcNpGainPerHit, splitHits } from "./formulas";
import type {
    ActiveBuff,
    BattleSetup,
    SwapTarget,
    BattleState,
    BattleWarning,
    EnemyHitResult,
    EnemyState,
    FuncSpec,
    NpResult,
    Svals,
    TurnPlan,
    TurnReport,
    UnitState,
} from "./types";

/** 每波場上最多 3 隻，其餘在後排依序遞補；我方場上也是 3 人 */
const FIELD_SIZE = 3;
/** 觸發型 buff 叫起的技能再觸發別的 buff，最多追幾層（防無限遞迴） */
const MAX_TRIGGER_DEPTH = 3;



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
    // 戰鬥外的獎勵加成（友情點、經驗、QP、掉落、活動點數、羈絆）：跟能不能清場無關，
    // 不列進來就會冒出「未模擬的效果 friendPointUpDuplicate」這種嚇人的警告
    "friendPointUp",
    "friendPointUpDuplicate",
    "expUp",
    "qpUp",
    "qpDropUp",
    "servantFriendshipUp",
    "userEquipExpUp",
    "eventDropUp",
    "eventDropRateUp",
    "eventPointUp",
    "eventPointRateUp",
    "eventFortificationPointUp",
    "classDropUp",
    "enemyEncountRateUp",
    "enemyEncountCopyRateUp",
    "enemyProbDown",
    "getRewardGift",
    "sendSupportFriendPoint",
]);

/** 會造成寶具傷害、且已模擬的函式 */
const DAMAGE_FUNCS = new Set(["damageNp", "damageNpPierce", "damageNpIndividual", "damageNpStateIndividualFix", "damageNpIndividualSum"]);

/** 掛上去但不警告的 buff：大多和寶具周回無關（爆擊、暴擊星、生存…），少數引擎有算（防禦提升、攻擊下降、donotAct／donotNoble） */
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
    // 觸發型，但只在普通攻擊／受擊／死亡時觸發，寶具周回碰不到
    "commandattackAfterFunction",
    "commandattackAfterFunctionMainOnly",
    "commandattackBeforeFunction",
    "commandattackBeforeFunctionMainOnly",
    "damageFunction",
    "deadFunction",
    "gutsFunction",
]);

interface Ctx {
    setup: BattleSetup;
    state: BattleState;
    warnings: BattleWarning[];
    random: number;
    /** 關卡特性 ＋ 目前生效的場地變化；場地變化增減時重算 */
    field: readonly number[];
}

function makeCtx(setup: BattleSetup, state: BattleState, random: number): Ctx {
    return { setup, state, warnings: [], random, field: fieldTraits(setup, state) };
}

function fieldTraits(setup: BattleSetup, state: BattleState): number[] {
    const out = new Set(setup.fieldTraits ?? []);
    for (const c of state.fieldChanges) for (const t of c.traits) out.add(t);
    return [...out];
}

const hasBuff = (u: UnitState, types: readonly string[]) => u.buffs.some((b) => types.includes(b.spec.type));

type Target = { side: "ally"; idx: number } | { side: "enemy"; idx: number };
type Selection = { ally?: number; enemy?: number; swap?: SwapTarget };

// ── 初始化 ────────────────────────────────────────────────

export function initBattle(setup: BattleSetup): { state: BattleState; warnings: BattleWarning[] } {
    const frontline = clamp(setup.frontline ?? FIELD_SIZE, 0, Math.min(FIELD_SIZE, setup.party.length));
    const state: BattleState = {
        turn: 1,
        wave: 0,
        party: setup.party.map(() => ({ np: 0, cooldowns: [0, 0, 0], buffs: [], entered: false })),
        field: Array.from({ length: frontline }, (_, i) => i),
        mcCooldowns: [0, 0, 0],
        enemies: [],
        reserve: [],
        fieldChanges: [],
    };
    spawnWave(setup, state, 0);
    const ctx = makeCtx(setup, state, 1000);
    // 全員的被動先套完，再觸發上場效果（全隊被動要先套到每個人身上）
    for (const idx of state.field) applyPassives(ctx, idx);
    for (const idx of state.field) fireTriggers(ctx, idx, "entryFunction", selfCtx(ctx, idx), undefined, 0);
    return { state, warnings: ctx.warnings };
}

function applyPassives(ctx: Ctx, idx: number) {
    const u = ctx.state.party[idx];
    if (u.entered) return;
    u.entered = true;
    for (const p of ctx.setup.party[idx].passives) runFunc(ctx, idx, p.func, p.vals, {});
}

const onField = (state: BattleState, idx: number) => state.field.includes(idx);

/** 換人：場上的 out 與後排的 in 交換位置，in 第一次上場時套用被動，每次上場觸發 entryFunction */
function swapMember(ctx: Ctx, swap: SwapTarget | undefined) {
    const { state } = ctx;
    const pos = swap ? state.field.indexOf(swap.out) : -1;
    if (!swap || pos < 0 || !state.party[swap.in] || onField(state, swap.in)) {
        ctx.warnings.push({ code: "swapInvalid" });
        return;
    }
    const locked = [swap.out, swap.in].find((idx) => hasBuff(state.party[idx], ["donotReplace"]));
    if (locked !== undefined) {
        ctx.warnings.push({ code: "swapBlocked", unit: locked });
        return;
    }
    state.field[pos] = swap.in;
    applyPassives(ctx, swap.in);
    fireTriggers(ctx, swap.in, "entryFunction", selfCtx(ctx, swap.in), undefined, 0);
}

function spawnWave(setup: BattleSetup, state: BattleState, wave: number) {
    const list = (setup.waves[wave] ?? []).map((spec, i) => ({ uid: wave * 100 + i, spec }));
    state.enemies = list.slice(0, FIELD_SIZE).map((e) => ({ uid: e.uid, spec: e.spec, hp: e.spec.hp, buffs: [] }));
    state.reserve = list.slice(FIELD_SIZE);
}

/** 死掉的格子由後排依序遞補（格子位置不變，所以敵人 index 會被重用，統計看 uid） */
function refillField(state: BattleState) {
    state.enemies = state.enemies.map((e) => {
        if (e.hp > 0) return e;
        const next = state.reserve.shift();
        return next ? { uid: next.uid, spec: next.spec, hp: next.spec.hp, buffs: [] } : e;
    });
}

function cloneState(s: BattleState): BattleState {
    const cloneBuffs = (bs: ActiveBuff[]) => bs.map((b) => (b.skillUses ? { ...b, skillUses: [...b.skillUses] } : { ...b }));
    return {
        turn: s.turn,
        wave: s.wave,
        party: s.party.map((u) => ({ np: u.np, cooldowns: [...u.cooldowns], buffs: cloneBuffs(u.buffs), entered: u.entered })),
        field: [...s.field],
        mcCooldowns: [...s.mcCooldowns],
        enemies: s.enemies.map((e) => ({ uid: e.uid, spec: e.spec, hp: e.hp, buffs: cloneBuffs(e.buffs) })),
        reserve: [...s.reserve],
        fieldChanges: s.fieldChanges.map((c) => ({ ...c })),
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
    const ctx = makeCtx(setup, state, random);
    runSkillPhase(ctx, plan);

    const nps = resolveNpPhase(ctx, plan);
    const waveCleared = state.enemies.length > 0 && state.enemies.every((e) => e.hp <= 0) && state.reserve.length === 0;
    endTurn(ctx, waveCleared);

    return {
        state,
        report: { nps, npAfter: state.party.map((u) => u.np), waveCleared, warnings: ctx.warnings },
    };
}

/**
 * 只跑這回合的技能（不開寶具、不結束回合）：UI 用來顯示「已排的技能放完之後」的冷卻、NP 與場上成員 ——
 * 減冷卻的技能放完，被減到 0 的技能同一回合就能再按。技能階段和亂數無關。
 */
export function previewSkills(setup: BattleSetup, input: BattleState, plan: TurnPlan): BattleState {
    const state = cloneState(input);
    runSkillPhase(makeCtx(setup, state, 1000), plan);
    return state;
}

function runSkillPhase(ctx: Ctx, plan: TurnPlan) {
    const { setup, state } = ctx;
    for (const action of plan.skills) {
        const isMc = action.kind === "mc";
        const skill = isMc ? setup.mysticCode?.skills[action.skill] : setup.party[action.unit]?.skills[action.skill];
        if (!skill) continue;
        const cds = isMc ? state.mcCooldowns : state.party[action.unit].cooldowns;
        const unit = isMc ? undefined : action.unit;
        if (unit !== undefined && !onField(state, unit)) {
            ctx.warnings.push({ code: "notOnField", unit });
            continue;
        }
        if (cds[action.skill] > 0) {
            ctx.warnings.push({ code: "skillOnCooldown", unit, skill: action.skill });
            continue;
        }
        cds[action.skill] = skill.cooldown;
        const sel = { ally: action.ally, enemy: action.enemy ?? plan.enemyTarget, swap: action.swap };
        for (const fn of skill.funcs) runFunc(ctx, unit ?? null, fn.func, fn.vals, sel);
        if (unit !== undefined) shortenAfterUse(state, unit, action.skill);
    }
}

/**
 * 「技能使用後，該技能冷卻減少」（`shortenSkillAfterUseSkill`，附加 5「技能再裝填」）：
 * 技能效果結算完才縮短；`ShortenMaxCountEachSkill[i]` = 第 i 個技能最多觸發幾次，
 * 已達上限的技能不觸發、也不扣 buff 次數（假設）。魔術禮裝的技能不算。
 */
function shortenAfterUse(state: BattleState, unit: number, skill: number) {
    const u = state.party[unit];
    const used: ActiveBuff[] = [];
    for (const b of u.buffs) {
        if (b.spec.type !== "shortenSkillAfterUseSkill" || b.count === 0) continue;
        const max = b.vals.ShortenMaxCountEachSkill;
        const limit = Array.isArray(max) ? (max[skill] ?? 0) : Infinity;
        const uses = (b.skillUses ??= [0, 0, 0]);
        if ((uses[skill] ?? 0) >= limit) continue;
        uses[skill] = (uses[skill] ?? 0) + 1;
        u.cooldowns[skill] = Math.max(u.cooldowns[skill] - (sval(b.vals, "Value") ?? 0), 0);
        used.push(b);
    }
    if (used.length > 0) u.buffs = consumeCounts(u.buffs, used);
}

function resolveNpPhase(ctx: Ctx, plan: TurnPlan): NpResult[] {
    const { setup, state } = ctx;
    const queue = plan.nps.filter((idx, pos) => {
        if (plan.nps.indexOf(idx) !== pos || !setup.party[idx]) return false;
        if (!onField(state, idx)) {
            ctx.warnings.push({ code: "notOnField", unit: idx });
            return false;
        }
        if (hasBuff(state.party[idx], ["donotAct", "donotNoble"])) {
            ctx.warnings.push({ code: "npBlocked", unit: idx });
            return false;
        }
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
        refillField(state);
    }
    return results;
}

function endTurn(ctx: Ctx, waveCleared: boolean) {
    const { setup, state } = ctx;
    // 後排不參與回合結束（冷卻、buff 回合數凍結）
    [...state.field].forEach((idx) => {
        fireTriggers(ctx, idx, "selfturnendFunction", selfCtx(ctx, idx), undefined, 0);
        const u = state.party[idx];
        const regen = actionValue(setup.tables, "turnendNp", u.buffs, selfCtx(ctx, idx)).value;
        if (regen !== 0) u.np = clamp(u.np + regen, 0, MAX_NP);
        const expiring = u.buffs.filter((b) => b.turn === 1 && b.spec.type === "delayFunction");
        u.buffs = tickTurns(u.buffs);
        for (const b of expiring) runTrigger(ctx, idx, b, undefined, 0);
        state.party[idx].cooldowns = state.party[idx].cooldowns.map((c) => Math.max(c - 1, 0));
    });
    for (const e of state.enemies) e.buffs = tickTurns(e.buffs);
    for (const c of state.fieldChanges) if (c.turn > 0) c.turn -= 1;
    state.fieldChanges = state.fieldChanges.filter((c) => c.turn !== 0);
    ctx.field = fieldTraits(setup, state);
    state.mcCooldowns = state.mcCooldowns.map((c) => Math.max(c - 1, 0));
    state.turn += 1;
    if (waveCleared) {
        state.wave += 1;
        spawnWave(setup, state, state.wave);
    }
}

// ── 函式執行 ──────────────────────────────────────────────

function runFunc(
    ctx: Ctx,
    caster: number | null,
    func: FuncSpec,
    vals: Svals,
    sel: Selection,
    np?: NpResult,
    depth = 0,
) {
    if (IGNORED_FUNCS.has(func.type)) return;
    if (func.type === "replaceMember") {
        swapMember(ctx, sel.swap);
        return;
    }
    // 只在特定場地／活動關卡生效的效果
    if (func.questTraits.length > 0 && !func.questTraits.some((t) => ctx.field.includes(t))) return;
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
        const enemyTargets = targets.flatMap((t) => (t.side === "enemy" ? [t.idx] : []));
        const main = enemyTargets[0];
        if (main === undefined) return;
        fireTriggers(ctx, caster, "attackBeforeFunction", attackCtx(ctx, caster, main), main, depth);
        // 次數型 buff 一發寶具只扣一次（全體寶具打完所有敵人才扣）
        const used = new Set<ActiveBuff>();
        for (const idx of enemyTargets) {
            const r = attack(ctx, caster, idx, func, vals);
            np.targets.push(r.result);
            for (const b of r.used) used.add(b);
            fireTriggers(ctx, caster, "attackAfterFunction", attackCtx(ctx, caster, idx), idx, depth);
        }
        fireTriggers(ctx, caster, "attackAfterFunctionMainOnly", attackCtx(ctx, caster, main), main, depth);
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
                holder.buffs.push({ spec, vals, value, turn: sval(vals, "Turn") ?? -1, count: sval(vals, "Count") ?? -1 });
            }
            return;
        }
        case "gainNp":
            for (const t of targets) if (t.side === "ally") addNp(ctx.state.party[t.idx], value);
            return;
        case "lossNp":
            for (const t of targets) if (t.side === "ally") addNp(ctx.state.party[t.idx], -value);
            return;
        case "addFieldChangeToField": {
            const raw = vals.FieldIndividuality;
            const traits = Array.isArray(raw) ? raw : [];
            if (traits.length === 0) return;
            ctx.state.fieldChanges.push({ name: func.buff?.name ?? "", traits, turn: sval(vals, "Turn") ?? -1 });
            ctx.field = fieldTraits(ctx.setup, ctx.state);
            return;
        }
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
        const set = new Set<string>(["addIndividuality", "pierceDefence", "shortenSkillAfterUseSkill", "buffRate", "donotReplace", ...TRIGGER_BUFF_TYPES]);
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

function resolveTargets(ctx: Ctx, caster: number | null, func: FuncSpec, sel: Selection): Target[] | null {
    const { state, setup } = ctx;
    const allies = state.field;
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
            // 指定的人不在場上（例如已被換下）就退回施放者自己
            const want = sel.ally !== undefined && onField(state, sel.ally) ? sel.ally : caster;
            const idx = want !== null && onField(state, want) ? want : state.field[0];
            list = idx !== undefined ? [{ side: "ally", idx }] : [];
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

    const actorTraits = effectiveTraits(spec.traits, actor.buffs, [...cardTraits, ...ctx.field]);
    const enemyTraits = effectiveTraits(enemy.spec.traits, enemy.buffs);
    // 防禦側 buff 的卡色條件（例如「Buster 耐性下降」）也是看進攻卡，所以兩側都帶卡片 trait；場地特性兩側都算
    const atkCtx: TraitContext = { self: actorTraits, op: enemyTraits };
    const defCtx: TraitContext = { self: [...enemyTraits, ...cardTraits, ...ctx.field], op: actorTraits };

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
    if (func.type === "damageNpIndividualSum") {
        superEffective = individualSumCorrection(vals, target === 0 ? { traits: spec.traits, buffs: actor.buffs } : { traits: enemy.spec.traits, buffs: enemy.buffs });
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

    return { result: { enemy: enemyIdx, uid: enemy.uid, damage, hpBefore, hpAfter: hp, killed: hp <= 0, refund }, used };
}

/**
 * damageNpIndividualSum 的特攻倍率（參數意義由技能說明文字推得，待實測）：
 * 數 TargetList 的 trait 出現幾次（本身特性＋身上 buff 的 trait＋addIndividuality），Target 0 = 數自己、1 = 數目標；
 * 0 個 → 無特攻；否則 Value2 + Correction × min(數量, ParamAddMaxCount)（上限 0 = 不限）。
 * 例：宮本武藏 Value2 1500、Correction 0 =「有 Alterego / Moon Cancer 就 1.5 倍」；查理曼 Value2 1000、Correction 100、上限 12。
 */
function individualSumCorrection(vals: Svals, holder: { traits: readonly number[]; buffs: readonly ActiveBuff[] }): number {
    const listRaw = vals.TargetList;
    const list = Array.isArray(listRaw) ? listRaw : [];
    let n = holder.traits.filter((t) => list.includes(t)).length;
    for (const b of holder.buffs) {
        if (b.spec.traits.some((t) => list.includes(t))) n += 1;
        else if (b.spec.type === "addIndividuality" && list.includes(b.value)) n += 1;
    }
    const max = sval(vals, "ParamAddMaxCount") ?? 0;
    if (max > 0) n = Math.min(n, max);
    if (n === 0) return 1000;
    return (sval(vals, "Value2") ?? 1000) + (sval(vals, "Correction") ?? 0) * n;
}

// ── 觸發型 buff ───────────────────────────────────────────

/** 觸發持有者身上所有符合條件的某類觸發型 buff；有次數的每觸發一次扣一次 */
function fireTriggers(ctx: Ctx, holder: number, type: string, traits: TraitContext, enemy: number | undefined, depth: number) {
    const u = ctx.state.party[holder];
    // 複製一份：觸發的技能可能再掛新 buff
    for (const b of [...u.buffs]) {
        if (b.spec.type !== type || b.count === 0 || !buffApplies(b, traits)) continue;
        runTrigger(ctx, holder, b, enemy, depth);
        if (b.count > 0) b.count -= 1;
    }
    ctx.state.party[holder].buffs = ctx.state.party[holder].buffs.filter((b) => b.count !== 0);
}

function runTrigger(ctx: Ctx, holder: number, b: ActiveBuff, enemy: number | undefined, depth: number) {
    if (depth >= MAX_TRIGGER_DEPTH) return;
    const skillId = sval(b.vals, "Value");
    const level = sval(b.vals, "Value2") ?? 1;
    const useRate = sval(b.vals, "UseRate");
    if (useRate !== undefined && useRate < 1000) ctx.warnings.push({ code: "chance", funcType: b.spec.type, rate: useRate, unit: holder });
    const skill = skillId !== undefined ? ctx.setup.triggers?.get(skillId) : undefined;
    if (!skill || skillId === undefined) {
        ctx.warnings.push({ code: "triggerMissing", buffType: b.spec.type, skillId: skillId ?? 0, unit: holder });
        return;
    }
    for (const f of skill.funcs) {
        const vals = f.svalsByLevel[Math.min(Math.max(level, 1), f.svalsByLevel.length) - 1] ?? {};
        runFunc(ctx, holder, f.func, vals, { ally: holder, enemy }, undefined, depth + 1);
    }
}

/** 寶具攻擊當下的 trait 條件（給觸發型 buff 判斷卡色等條件） */
function attackCtx(ctx: Ctx, caster: number, enemyIdx: number): TraitContext {
    const spec = ctx.setup.party[caster];
    const enemy = ctx.state.enemies[enemyIdx];
    return {
        self: effectiveTraits(spec.traits, ctx.state.party[caster].buffs, [CARD_TRAIT[spec.np.card], ...spec.np.traits, ...ctx.field]),
        op: enemy ? effectiveTraits(enemy.spec.traits, enemy.buffs) : [],
    };
}

// ── 小工具 ────────────────────────────────────────────────

function selfCtx(ctx: Ctx, idx: number): TraitContext {
    const traits = effectiveTraits(ctx.setup.party[idx].traits, ctx.state.party[idx].buffs, ctx.field);
    return { self: traits, op: [] };
}

function addNp(u: UnitState, v: number) {
    u.np = clamp(u.np + v, 0, MAX_NP);
}

function clamp(v: number, lo: number, hi: number) {
    return Math.min(Math.max(v, lo), hi);
}
