// 周回規劃器的畫面狀態與「狀態 → 引擎輸入」轉換。純邏輯、不碰 React，可單獨測試。
//
// 隊伍有 6 格（0..2 前排、3..5 後排＝換人用），可以有空格；引擎的 party 只收已填的從者，
// 所以 UI 一律用「格子 index」，交給引擎前才轉成 party index，結果再轉回來。

import { analyzeTurn, type TurnAnalysis } from "./_engine/analyze";
import { initBattle, previewSkills } from "./_engine/battle";
import type {
    BattleState,
    BattleWarning,
    EnemySpec,
    GameTables,
    MysticCodeSpec,
    SkillAction,
    SwapTarget,
    TriggerSkill,
    TurnPlan,
    UnitSpec,
} from "./_engine/types";
import type { UnitConfig } from "./_atlas/normalize";
import type { RawEquip, RawQuestPhase, RawServant } from "./_atlas/types";

export const SLOT_COUNT = 6;
/** 前 3 格開場在場上，其餘是後排 */
export const FRONT_SLOTS = 3;
export const MAX_WAVES = 3;
/** 每波上限：前 3 隻上場，其餘是後排（FGO 一波最多 6 隻） */
export const MAX_ENEMIES_PER_WAVE = 6;
export const FIELD_SIZE = 3;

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

/** 場地（funcquestTvals 與部分 buff 條件會看），key 對應 i18n `FgoPlanner.fieldName.*` */
export const FIELDS = [
    { key: "sunlight", id: 2038 },
    { key: "shore", id: 2039 },
    { key: "city", id: 2392 },
    { key: "forest", id: 2073 },
    { key: "burning", id: 2121 },
    { key: "darkness", id: 2884 },
    { key: "imaginarySpace", id: 2730 },
    { key: "air", id: 2878 },
] as const;

// ── 畫面狀態 ─────────────────────────────────────────────

export interface SlotConfig {
    /** 0 = 該從者的最高等級（lvMax）；選人時索引資料沒有 lvMax，用 0 免得先等完整資料 */
    level: number;
    npLevel: number;
    skillLevels: [number, number, number];
    appendNp: number;
    appendAntiClass: number;
    /** 附加 5（技能再裝填）；舊存檔沒有這欄，parse 時補 0 */
    appendCd: number;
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
    /** 關卡匯入時帶入的遊戲內名稱與頭像；手動輸入的敵人沒有 */
    name?: string;
    face?: string;
}

/** 匯入的關卡（顯示用） */
export interface QuestInfo {
    id: number;
    phase: number;
    name: string;
    /** 敵人資料來源；台服 free 本沒有敵人資料時會退回日服 */
    region: "TW" | "JP";
    /** 台服還沒開的未來活動（整關取自日服，名稱也是日文） */
    future?: true;
    /** 敵人超過上限、只匯入前 MAX_ENEMIES_PER_WAVE 隻的波次（0-based） */
    truncated: number[];
}

export interface PlannerState {
    slots: (SlotState | null)[];
    mc: { id: number; level: number } | null;
    waves: EnemyInput[][];
    quest: QuestInfo | null;
    /** 關卡特性：場地＋匯入關卡帶來的活動旗標等 */
    field: number[];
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
        appendCd: 0,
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
        slots: Array.from({ length: SLOT_COUNT }, () => null),
        mc: null,
        waves: [[defaultEnemy()], [defaultEnemy()], [defaultEnemy()]],
        quest: null,
        field: [],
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
        appendCd: cfg.appendCd,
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
        name: e.name ?? CLASS_LABEL[e.className] ?? e.className,
        face: e.face,
        className: e.className,
        attribute: e.attribute,
        traits: [...traits],
        hp: e.hp,
        tdRate: e.tdRate,
    };
}

/**
 * 關卡（Atlas quest phase）→ 敵人輸入。每波依 deckId 排序、只取正規敵人（前 3 隻上場、其餘是後排），
 * 超過 MAX_ENEMIES_PER_WAVE 隻才截斷。traits 全部保留，特攻判定才會準。
 */
export function questToWaves(q: RawQuestPhase): { waves: EnemyInput[][]; truncated: number[] } {
    const truncated: number[] = [];
    const waves = [...q.stages]
        .sort((a, b) => a.wave - b.wave)
        .map((stage) => stage.enemies.filter((e) => e.deck === "enemy").sort((a, b) => a.deckId - b.deckId))
        .filter((list) => list.length > 0)
        .slice(0, MAX_WAVES)
        .map((list, wi) => {
            if (list.length > MAX_ENEMIES_PER_WAVE) truncated.push(wi);
            return list.slice(0, MAX_ENEMIES_PER_WAVE).map((e) => ({
                className: e.svt.className,
                attribute: e.svt.attribute,
                hp: e.hp,
                tdRate: e.serverMod.tdRate,
                traits: e.traits.map((t) => t.id),
                name: e.name,
                face: e.svt.face,
            }));
        });
    return { waves, truncated };
}

// ── localStorage ─────────────────────────────────────────

export const STORAGE_KEY = "fgo-planner:v1";

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const intIn = (v: unknown, lo: number, hi: number, fallback: number) => (isInt(v) && v >= lo && v <= hi ? v : fallback);

const MAX_NAME = 60;
const MAX_TRAITS = 64;
/** 頭像只接受 Atlas CDN：存檔可能來自別人的分享連結，不能讓它變成任意外部圖片（追蹤像素） */
const FACE_PREFIX = "https://static.atlasacademy.io/";

function parseEnemy(e: unknown): EnemyInput {
    const x = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
    const out: EnemyInput = {
        // 匯入的敵人可能是 beastII 這類非一般職階，只檢查形狀不檢查清單
        className: typeof x.className === "string" && /^[A-Za-z0-9]{1,40}$/.test(x.className) ? x.className : "saber",
        attribute: typeof x.attribute === "string" && x.attribute in ATTRIBUTE_TRAIT ? x.attribute : "earth",
        hp: intIn(x.hp, 1, 1_000_000_000, 10000),
        tdRate: intIn(x.tdRate, 0, 10000, 1000),
        traits: Array.isArray(x.traits) ? x.traits.filter(isInt).slice(0, MAX_TRAITS) : [],
    };
    if (typeof x.name === "string" && x.name) out.name = x.name.slice(0, MAX_NAME);
    if (typeof x.face === "string" && x.face.startsWith(FACE_PREFIX) && x.face.length < 300) out.face = x.face;
    return out;
}

/** 隊伍 6 格（存檔、分享連結、常用隊伍共用）；不足補空格、多的丟掉 */
export function parseSlots(raw: unknown): (SlotState | null)[] {
    const slots = Array.isArray(raw) ? raw : [];
    return Array.from({ length: SLOT_COUNT }, (_, i) => {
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
                appendCd: intIn(c.appendCd, 0, 10, 0),
                fou: intIn(c.fou, 0, 2000, 1000),
                ceId: isInt(c.ceId) ? c.ceId : null,
                ceLevel: intIn(c.ceLevel, 0, 100, 0),
                ceMlb: c.ceMlb !== false,
                support: c.support === true,
            },
        };
    });
}

export function parseMc(raw: unknown): PlannerState["mc"] {
    const mc = raw as { id?: unknown; level?: unknown } | null | undefined;
    return mc && isInt(mc.id) ? { id: mc.id, level: intIn(mc.level, 1, 10, 10) } : null;
}

/** 回合計畫裡拿掉指到這些格子的技能、目標、換人與寶具（清空格子、套用隊伍後格子變空時用） */
export function dropSlotRefs(turns: TurnPlan[], slots: ReadonlySet<number>): TurnPlan[] {
    if (slots.size === 0) return turns;
    const hit = (v: number | undefined) => v !== undefined && slots.has(v);
    return turns.map((tp) => ({
        ...tp,
        skills: tp.skills.filter((a) => !(a.kind === "skill" && slots.has(a.unit)) && !hit(a.ally) && !hit(a.swap?.out) && !hit(a.swap?.in)),
        nps: tp.nps.filter((n) => !slots.has(n)),
    }));
}

/** 讀回存檔或分享連結；格式不對的欄位退回預設，整包壞掉回 null。來源是使用者瀏覽器或別人給的連結，不信任 */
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

    base.slots = parseSlots(d.slots);
    base.mc = parseMc(d.mc);

    if (Array.isArray(d.waves)) {
        const waves = d.waves
            .slice(0, MAX_WAVES)
            .map((w) => (Array.isArray(w) ? w : []).slice(0, MAX_ENEMIES_PER_WAVE).map(parseEnemy))
            .filter((w) => w.length > 0);
        if (waves.length > 0) base.waves = waves;
    }

    const q = d.quest as Record<string, unknown> | null | undefined;
    if (q && isInt(q.id) && isInt(q.phase) && typeof q.name === "string") {
        base.quest = {
            id: q.id,
            phase: q.phase,
            name: q.name.slice(0, MAX_NAME),
            region: q.region === "JP" ? "JP" : "TW",
            ...(q.future === true && q.region === "JP" ? { future: true as const } : {}),
            truncated: Array.isArray(q.truncated) ? q.truncated.filter((v) => isInt(v) && v >= 0 && v < MAX_WAVES) : [],
        };
    }

    if (Array.isArray(d.field)) base.field = d.field.filter(isInt).slice(0, MAX_TRAITS);

    if (Array.isArray(d.turns) && d.turns.length > 0) {
        const slotIdx = (v: unknown) => (isInt(v) && v >= 0 && v < SLOT_COUNT ? v : undefined);
        const parseSwap = (v: unknown): SwapTarget | undefined => {
            const s = v as Record<string, unknown> | null | undefined;
            const out = slotIdx(s?.out);
            const inn = slotIdx(s?.in);
            return out !== undefined && inn !== undefined && out !== inn ? { out, in: inn } : undefined;
        };
        base.turns = d.turns.slice(0, 20).map((t: Record<string, unknown>) => ({
            skills: (Array.isArray(t?.skills) ? t.skills : []).flatMap((a: Record<string, unknown>): SkillAction[] => {
                const skill = intIn(a?.skill, 0, 2, -1);
                if (skill < 0) return [];
                const ally = slotIdx(a.ally);
                const enemy = isInt(a.enemy) ? a.enemy : undefined;
                const swap = parseSwap(a.swap);
                const extra = swap ? { swap } : {};
                if (a.kind === "mc") return [{ kind: "mc", skill, ally, enemy, ...extra }];
                const unit = slotIdx(a.unit);
                return a.kind === "skill" && unit !== undefined ? [{ kind: "skill", unit, skill, ally, enemy, ...extra }] : [];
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
    /** 這回合已排的技能全部放完、開寶具之前的狀態（冷卻、NP、場上成員以這個為準） */
    afterSkills: BattleState;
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
    fieldTraits?: readonly number[];
    triggers?: ReadonlyMap<number, TriggerSkill>;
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

    const swapToParty = (swap: SwapTarget | undefined): SwapTarget | undefined => {
        const out = slotToParty(swap?.out);
        const inn = slotToParty(swap?.in);
        return out !== undefined && inn !== undefined ? { out, in: inn } : undefined;
    };
    // 前排已填的格子開場在場上（前排有空格時後排不會自動補上）
    const frontline = partyToSlot.filter((slot) => slot < FRONT_SLOTS).length;

    const waves = input.waves.filter((w) => w.length > 0);
    const setup = {
        party,
        frontline,
        mysticCode: input.mysticCode,
        waves,
        tables: input.tables,
        fieldTraits: input.fieldTraits,
        triggers: input.triggers,
    };
    const init = initBattle(setup);
    let state = init.state;
    const turns: TurnRun[] = [];

    for (const plan of input.turns) {
        if (state.wave >= waves.length) break;
        const skills = plan.skills.flatMap((a): SkillAction[] => {
            const ally = slotToParty(a.ally);
            // 換人的格子有一邊是空的 → 不帶 swap，引擎發 swapInvalid 警告
            const swap = a.swap ? swapToParty(a.swap) : undefined;
            if (a.kind === "mc") return [{ ...a, ally, swap }];
            const unit = slotToParty(a.unit);
            return unit === undefined ? [] : [{ ...a, unit, ally, swap }];
        });
        const nps = plan.nps.map(slotToParty).filter((v): v is number => v !== undefined);
        const enginePlan = { skills, nps, enemyTarget: plan.enemyTarget };
        const analysis = analyzeTurn(setup, state, enginePlan);
        turns.push({ start: state, afterSkills: previewSkills(setup, state, enginePlan), analysis });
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

/** 技能是不是換人（Order Change） */
export function isSwapSkill(funcs: readonly { func: { type: string } }[]): boolean {
    return funcs.some((f) => f.func.type === "replaceMember");
}

/** 技能需不需要指定我方目標 */
export function needsAllyTarget(funcs: readonly { func: { target: string } }[]): boolean {
    return funcs.some((f) => f.func.target === "ptOne" || f.func.target === "ptOneOther");
}

/** NP 槽單位 → 顯示用百分比（無條件捨去到 0.1%，和遊戲顯示一致） */
export function npPercent(np: number): string {
    return (Math.floor(np / 10) / 10).toFixed(1);
}

/**
 * 同名從者的區分標記：隊伍裡有兩格以上同名（例：自己的＋助戰的斯卡蒂、Caster 與 Ruler 版同名）時，
 * 那幾格回傳 `#格子號`（1 起算，前排 1–3、後排 4–6），其餘回傳 null。
 * 以前選技能對象、施放順序、回合結束 NP 都只印名字，兩隻同名就分不出誰是誰（2026-12-12 巡檢）。
 */
export function duplicateTags(names: readonly (string | null | undefined)[]): (string | null)[] {
    const count = new Map<string, number>();
    for (const n of names) if (n) count.set(n, (count.get(n) ?? 0) + 1);
    return names.map((n, i) => (n && (count.get(n) ?? 0) > 1 ? `#${i + 1}` : null));
}

/** 名字＋同名標記，給純文字場合（警告、回合結束 NP） */
export function slotLabels(names: readonly (string | null | undefined)[]): string[] {
    const tags = duplicateTags(names);
    return names.map((n, i) => (n ? (tags[i] ? `${n} ${tags[i]}` : n) : ""));
}
