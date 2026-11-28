// 周回規劃器的畫面狀態與「狀態 → 引擎輸入」轉換。純邏輯、不碰 React，可單獨測試。
//
// 隊伍有 3 格，可以有空格；引擎的 party 只收已填的從者，所以 UI 一律用「格子 index」，
// 交給引擎前才轉成 party index，結果再轉回來。

import { analyzeTurn, type TurnAnalysis } from "./_engine/analyze";
import { initBattle } from "./_engine/battle";
import type {
    BattleState,
    BattleWarning,
    EnemySpec,
    GameTables,
    MysticCodeSpec,
    SkillAction,
    TurnPlan,
    UnitSpec,
} from "./_engine/types";
import type { UnitConfig } from "./_atlas/normalize";
import type { RawEquip, RawServant } from "./_atlas/types";

export const SLOT_COUNT = 3;
export const MAX_WAVES = 3;
export const MAX_ENEMIES_PER_WAVE = 3;

// ── 敵人手動輸入用的選項（trait id 取自 Atlas 台服資料） ─────────────

export const ENEMY_CLASSES = [
    "saber",
    "archer",
    "lancer",
    "rider",
    "caster",
    "assassin",
    "berserker",
    "shielder",
    "ruler",
    "alterEgo",
    "avenger",
    "moonCancer",
    "foreigner",
    "pretender",
    "beast",
] as const;

/** 職階顯示名（遊戲內專有名詞，三語系都用英文） */
export const CLASS_LABEL: Record<string, string> = {
    saber: "Saber",
    archer: "Archer",
    lancer: "Lancer",
    rider: "Rider",
    caster: "Caster",
    assassin: "Assassin",
    berserker: "Berserker",
    shielder: "Shielder",
    ruler: "Ruler",
    alterEgo: "Alter Ego",
    avenger: "Avenger",
    moonCancer: "Moon Cancer",
    foreigner: "Foreigner",
    pretender: "Pretender",
    beast: "Beast",
};

const CLASS_TRAIT: Record<string, number> = {
    saber: 100,
    lancer: 101,
    archer: 102,
    rider: 103,
    caster: 104,
    assassin: 105,
    berserker: 106,
    shielder: 107,
    ruler: 108,
    alterEgo: 109,
    avenger: 110,
    moonCancer: 115,
    foreigner: 117,
    pretender: 120,
    beast: 124,
};

export const ATTRIBUTES = ["human", "sky", "earth", "star", "beast"] as const;

const ATTRIBUTE_TRAIT: Record<string, number> = { sky: 200, earth: 201, human: 202, star: 203, beast: 204 };

/** 手動輸入敵人時可勾選的常見特性（特攻判定用），key 對應 i18n `FgoPlanner.trait.*` */
export const COMMON_TRAITS = [
    { key: "servant", id: 1000 },
    { key: "humanoid", id: 2001 },
    { key: "genderMale", id: 1 },
    { key: "genderFemale", id: 2 },
    { key: "divine", id: 2000 },
    { key: "dragon", id: 2002 },
    { key: "demonic", id: 2019 },
    { key: "wildbeast", id: 2005 },
    { key: "demonBeast", id: 1004 },
    { key: "king", id: 2113 },
    { key: "riding", id: 2009 },
    { key: "roman", id: 2004 },
    { key: "superGiant", id: 2076 },
    { key: "threatToHumanity", id: 1172 },
] as const;

// ── 畫面狀態 ─────────────────────────────────────────────

export interface SlotConfig {
    /** 0 = 該從者的最高等級（lvMax）；選人時索引資料沒有 lvMax，用 0 免得先等完整資料 */
    level: number;
    npLevel: number;
    skillLevels: [number, number, number];
    appendNp: number;
    appendAntiClass: number;
    fou: number;
    ceId: number | null;
    /** 0 = 該禮裝的最高等級 */
    ceLevel: number;
    ceMlb: boolean;
    support: boolean;
}

export interface SlotState {
    svtId: number;
    cfg: SlotConfig;
}

export interface EnemyInput {
    className: string;
    attribute: string;
    hp: number;
    /** 千分比，1000 = 100% */
    tdRate: number;
    traits: number[];
}

export interface PlannerState {
    slots: (SlotState | null)[];
    mc: { id: number; level: number } | null;
    waves: EnemyInput[][];
    /** 回合計畫，unit / ally / nps 都是「格子 index」 */
    turns: TurnPlan[];
}

export function defaultSlotConfig(): SlotConfig {
    return {
        level: 0,
        npLevel: 1,
        skillLevels: [10, 10, 10],
        appendNp: 0,
        appendAntiClass: 0,
        fou: 1000,
        ceId: null,
        ceLevel: 0,
        ceMlb: true,
        support: false,
    };
}

export function defaultEnemy(): EnemyInput {
    return { className: "saber", attribute: "earth", hp: 10000, tdRate: 1000, traits: [] };
}

export function emptyPlanner(): PlannerState {
    return {
        slots: [null, null, null],
        mc: null,
        waves: [[defaultEnemy()], [defaultEnemy()], [defaultEnemy()]],
        turns: [{ skills: [], nps: [] }],
    };
}

export function toUnitConfig(cfg: SlotConfig, svt: Pick<RawServant, "lvMax">, ce: RawEquip | undefined): UnitConfig {
    return {
        level: cfg.level || svt.lvMax,
        npLevel: cfg.npLevel,
        skillLevels: cfg.skillLevels,
        appendNp: cfg.appendNp,
        appendAntiClass: cfg.appendAntiClass,
        fou: cfg.fou,
        ce: ce && cfg.ceId === ce.id ? { equip: ce, level: cfg.ceLevel || ce.lvMax, mlb: cfg.ceMlb } : undefined,
    };
}

export function toEnemySpec(e: EnemyInput): EnemySpec {
    const traits = new Set<number>(e.traits);
    const cls = CLASS_TRAIT[e.className];
    const attr = ATTRIBUTE_TRAIT[e.attribute];
    if (cls !== undefined) traits.add(cls);
    if (attr !== undefined) traits.add(attr);
    return {
        name: CLASS_LABEL[e.className] ?? e.className,
        className: e.className,
        attribute: e.attribute,
        traits: [...traits],
        hp: e.hp,
        tdRate: e.tdRate,
    };
}

// ── localStorage ─────────────────────────────────────────

export const STORAGE_KEY = "fgo-planner:v1";

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const intIn = (v: unknown, lo: number, hi: number, fallback: number) => (isInt(v) && v >= lo && v <= hi ? v : fallback);

/** 讀回存檔；格式不對的欄位退回預設，整包壞掉回 null。存檔來自使用者瀏覽器，不信任 */
export function parsePlanner(raw: string | null): PlannerState | null {
    if (!raw) return null;
    let data: unknown;
    try {
        data = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!data || typeof data !== "object") return null;
    const d = data as Record<string, unknown>;
    const base = emptyPlanner();

    const slots = Array.isArray(d.slots) ? d.slots : [];
    base.slots = base.slots.map((_, i) => {
        const s = slots[i] as { svtId?: unknown; cfg?: Record<string, unknown> } | null | undefined;
        if (!s || !isInt(s.svtId)) return null;
        const c = s.cfg ?? {};
        const skills = Array.isArray(c.skillLevels) ? c.skillLevels : [];
        return {
            svtId: s.svtId,
            cfg: {
                level: intIn(c.level, 0, 120, 0),
                npLevel: intIn(c.npLevel, 1, 5, 1),
                skillLevels: [0, 1, 2].map((k) => intIn(skills[k], 1, 10, 10)) as [number, number, number],
                appendNp: intIn(c.appendNp, 0, 10, 0),
                appendAntiClass: intIn(c.appendAntiClass, 0, 10, 0),
                fou: intIn(c.fou, 0, 2000, 1000),
                ceId: isInt(c.ceId) ? c.ceId : null,
                ceLevel: intIn(c.ceLevel, 0, 100, 0),
                ceMlb: c.ceMlb !== false,
                support: c.support === true,
            },
        };
    });

    const mc = d.mc as { id?: unknown; level?: unknown } | null | undefined;
    base.mc = mc && isInt(mc.id) ? { id: mc.id, level: intIn(mc.level, 1, 10, 10) } : null;

    if (Array.isArray(d.waves) && d.waves.length > 0) {
        base.waves = d.waves.slice(0, MAX_WAVES).map((w) =>
            (Array.isArray(w) ? w : []).slice(0, MAX_ENEMIES_PER_WAVE).map((e: Record<string, unknown>) => ({
                className: typeof e?.className === "string" && e.className in CLASS_LABEL ? e.className : "saber",
                attribute: typeof e?.attribute === "string" && e.attribute in ATTRIBUTE_TRAIT ? e.attribute : "earth",
                hp: intIn(e?.hp, 1, 100_000_000, 10000),
                tdRate: intIn(e?.tdRate, 0, 10000, 1000),
                traits: Array.isArray(e?.traits) ? e.traits.filter(isInt) : [],
            })),
        );
    }

    if (Array.isArray(d.turns) && d.turns.length > 0) {
        const slotIdx = (v: unknown) => (isInt(v) && v >= 0 && v < SLOT_COUNT ? v : undefined);
        base.turns = d.turns.slice(0, 20).map((t: Record<string, unknown>) => ({
            skills: (Array.isArray(t?.skills) ? t.skills : []).flatMap((a: Record<string, unknown>): SkillAction[] => {
                const skill = intIn(a?.skill, 0, 2, -1);
                if (skill < 0) return [];
                const ally = slotIdx(a.ally);
                const enemy = isInt(a.enemy) ? a.enemy : undefined;
                if (a.kind === "mc") return [{ kind: "mc", skill, ally, enemy }];
                const unit = slotIdx(a.unit);
                return a.kind === "skill" && unit !== undefined ? [{ kind: "skill", unit, skill, ally, enemy }] : [];
            }),
            nps: (Array.isArray(t?.nps) ? t.nps : []).map(slotIdx).filter((v): v is number => v !== undefined),
            enemyTarget: isInt(t?.enemyTarget) ? t.enemyTarget : undefined,
        }));
    }
    return base;
}

// ── 串接模擬 ─────────────────────────────────────────────

export interface TurnRun {
    /** 回合開始時的狀態（上一回合保底路線的結果） */
    start: BattleState;
    analysis: TurnAnalysis;
}

export interface PlannerRun {
    /** 引擎 party index → 格子 index */
    partyToSlot: number[];
    initWarnings: BattleWarning[];
    turns: TurnRun[];
    /** 最後一回合結束後的狀態（全部清完時 wave === waves.length） */
    end: BattleState;
    finished: boolean;
}

export function runPlanner(input: {
    units: (UnitSpec | null)[];
    mysticCode?: MysticCodeSpec;
    waves: EnemySpec[][];
    turns: TurnPlan[];
    tables: GameTables;
}): PlannerRun {
    const partyToSlot: number[] = [];
    const party: UnitSpec[] = [];
    input.units.forEach((u, slot) => {
        if (!u) return;
        partyToSlot.push(slot);
        party.push(u);
    });
    const slotToParty = (slot: number | undefined) => {
        if (slot === undefined) return undefined;
        const idx = partyToSlot.indexOf(slot);
        return idx < 0 ? undefined : idx;
    };

    const waves = input.waves.filter((w) => w.length > 0);
    const setup = { party, mysticCode: input.mysticCode, waves, tables: input.tables };
    const init = initBattle(setup);
    let state = init.state;
    const turns: TurnRun[] = [];

    for (const plan of input.turns) {
        if (state.wave >= waves.length) break;
        const skills = plan.skills.flatMap((a): SkillAction[] => {
            const ally = slotToParty(a.ally);
            if (a.kind === "mc") return [{ ...a, ally }];
            const unit = slotToParty(a.unit);
            return unit === undefined ? [] : [{ ...a, unit, ally }];
        });
        const nps = plan.nps.map(slotToParty).filter((v): v is number => v !== undefined);
        const analysis = analyzeTurn(setup, state, { skills, nps, enemyTarget: plan.enemyTarget });
        turns.push({ start: state, analysis });
        state = analysis.worst.state;
    }

    return {
        partyToSlot,
        initWarnings: init.warnings,
        turns,
        end: state,
        finished: waves.length > 0 && state.wave >= waves.length,
    };
}

/** 技能需不需要指定我方目標 */
export function needsAllyTarget(funcs: readonly { func: { target: string } }[]): boolean {
    return funcs.some((f) => f.func.target === "ptOne" || f.func.target === "ptOneOther");
}

/** NP 槽單位 → 顯示用百分比（無條件捨去到 0.1%，和遊戲顯示一致） */
export function npPercent(np: number): string {
    return (Math.floor(np / 10) / 10).toFixed(1);
}
