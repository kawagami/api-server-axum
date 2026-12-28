// FGO 周回規劃器：引擎內部型別。
// 這裡的資料都已經從 Atlas 原始格式正規化過（見 ../_atlas/normalize.ts），並且依使用者設定
// （技能等級、寶具等級、禮裝滿破…）解析成「單一數值」，引擎不再處理等級查表（例外：觸發技能由引擎依等級查，寶具保留各段 OC）。
// 數值單位一律沿用 Atlas：倍率類為千分比整數，NP 槽 10000 = 100%。

export type CardType = "arts" | "buster" | "quick";

/** svals：Atlas 的函式參數（Rate / Value / Turn / Count / Target / Correction …） */
export type Svals = Readonly<Record<string, number | number[] | undefined>>;

export interface BuffSpec {
    id: number;
    name: string;
    type: string;
    icon?: string;
    /** buff 自身帶的 trait（Atlas `vals`），例如 buffPositiveEffect、buffPoison */
    traits: readonly number[];
    /** 持有者側（攻擊時＝自己＋卡片）的條件 trait */
    ckSelf: readonly number[];
    /** 對手側的條件 trait（特攻條件） */
    ckOp: readonly number[];
    /** script.checkIndvType === 1：條件要全部符合（預設任一符合） */
    checkAll: boolean;
    /** 單一 buff 的上限（Atlas buff.maxRate），0 = 無 */
    maxRate: number;
    /** script.INDIVIDUALITIE：持有者側（含場地特性）有這個 trait 時 buff 才有效，例：「僅限場地為〔千年城〕時」 */
    selfIndiv?: number;
    /** buffRate 專用（script.UpBuffRateBuffIndiv）：帶有其中任一 trait 的 buff 效果量 ×(1 + Value/1000) */
    rateUp?: readonly number[];
}

export interface FuncSpec {
    id: number;
    type: string;
    target: string;
    /** 只作用於帶有這些 trait 的目標（Atlas functvals），空 = 不限 */
    targetTraits: readonly number[];
    /** 只在帶有其中任一特性的關卡生效（Atlas funcquestTvals：場地、活動關卡），空 = 不限 */
    questTraits: readonly number[];
    buff?: BuffSpec;
}

export interface FuncWithVals {
    func: FuncSpec;
    vals: Svals;
}

export interface SkillSpec {
    id: number;
    num: number;
    name: string;
    icon?: string;
    cooldown: number;
    funcs: readonly FuncWithVals[];
}

export interface NpFunc {
    func: FuncSpec;
    /** index 0..4 = OC1..OC5（已套用寶具等級） */
    valsByOc: readonly Svals[];
}

export interface NpSpec {
    id: number;
    name: string;
    card: CardType;
    /** 寶具卡 trait（Atlas individuality：cardBuster / cardNP / aoeNP …） */
    traits: readonly number[];
    /** 每 hit 傷害百分比，加總 100 */
    hits: readonly number[];
    /** 攻擊 NP 率（Atlas npGain.np，86 = 0.86%） */
    npRate: number;
    funcs: readonly NpFunc[];
}

export interface UnitSpec {
    svtId: number;
    name: string;
    face?: string;
    className: string;
    attribute: string;
    traits: readonly number[];
    atk: number;
    skills: readonly SkillSpec[];
    np: NpSpec;
    /** 上場時套用一次（前排開場、後排第一次換上場）：職階被動、附加技能、禮裝效果 */
    passives: readonly FuncWithVals[];
    /** 正規化時發現無法模擬的特性（變身等），給 UI 顯示 */
    notes: readonly UnitNote[];
}

export type UnitNote = "transform";

export interface MysticCodeSpec {
    id: number;
    name: string;
    skills: readonly SkillSpec[];
}

export interface EnemySpec {
    name: string;
    face?: string;
    className: string;
    attribute: string;
    traits: readonly number[];
    hp: number;
    /** 攻擊 NP 的敵方補正（Atlas serverMod.tdRate，1000 = 1.0） */
    tdRate: number;
}

export interface BuffAction {
    limit: "normal" | "upper" | "lower" | "none";
    plusTypes: readonly string[];
    minusTypes: readonly string[];
    baseParam: number;
    baseValue: number;
}

export interface GameTables {
    classRelation: Readonly<Record<string, Readonly<Record<string, number>>>>;
    attributeRelation: Readonly<Record<string, Readonly<Record<string, number>>>>;
    classAttackRate: Readonly<Record<string, number>>;
    buffActions: Readonly<Record<string, BuffAction>>;
}

/** 被觸發型 buff 叫起來的技能（buff 的 svals Value = skill id、Value2 = 等級） */
export interface TriggerSkill {
    id: number;
    funcs: readonly { func: FuncSpec; svalsByLevel: readonly Svals[] }[];
}

export interface BattleSetup {
    /** 全隊：前 frontline 個開場在場上，其餘是後排（換人用） */
    party: readonly UnitSpec[];
    /** 開場在場上的人數，預設 min(party.length, 3) */
    frontline?: number;
    mysticCode?: MysticCodeSpec;
    /** 每波敵人：前 3 隻上場，其餘依序在場上有空位時遞補 */
    waves: readonly (readonly EnemySpec[])[];
    tables: GameTables;
    /** 關卡特性（場地、活動關卡旗標），給 funcquestTvals 與 buff 條件判斷 */
    fieldTraits?: readonly number[];
    /** 觸發型 buff 用到的技能，沒抓到的會發警告 */
    triggers?: ReadonlyMap<number, TriggerSkill>;
}

// ── 執行期狀態 ─────────────────────────────────────────────

export interface ActiveBuff {
    spec: BuffSpec;
    /** 掛上時的完整參數（觸發型 buff 要讀 Value2 / UseRate） */
    vals: Svals;
    value: number;
    /** 剩餘回合，-1 = 永久 */
    turn: number;
    /** 剩餘次數，-1 = 無限 */
    count: number;
    /** 每個技能各觸發過幾次（`shortenSkillAfterUseSkill` 用，例：附加 5 每個技能限 1 次） */
    skillUses?: number[];
}

export interface UnitState {
    np: number;
    cooldowns: number[];
    buffs: ActiveBuff[];
    /** 上場過了（被動與禮裝效果已套用；後排第一次上場才套用） */
    entered: boolean;
}

export interface EnemyState {
    /** 在整場戰鬥中唯一（波次 × 100 + 該波內順序），後排遞補後 index 會被重用，統計要看這個 */
    uid: number;
    spec: EnemySpec;
    hp: number;
    buffs: ActiveBuff[];
}

export interface BattleState {
    /** 從 1 開始 */
    turn: number;
    /** 從 0 開始；等於 waves.length 代表全部清完 */
    wave: number;
    party: UnitState[];
    /** 場上各位置的 party index；不在這裡的是後排 */
    field: number[];
    mcCooldowns: number[];
    /** 場上 3 格（死掉的留著，直到有後排遞補） */
    enemies: EnemyState[];
    /** 本波尚未上場的後排 */
    reserve: { uid: number; spec: EnemySpec }[];
    /** 戰鬥中的場地變化（addFieldChangeToField，例：Archetype：Earth 寶具的〔千年城〕），跨波保留 */
    fieldChanges: FieldChange[];
}

export interface FieldChange {
    /** Atlas buff 名稱（顯示用，例：「場地變化〔千年城〕」） */
    name: string;
    traits: readonly number[];
    /** 剩餘回合，-1 = 永久 */
    turn: number;
}

// ── 回合指令與報告 ─────────────────────────────────────────

/** 換人（Order Change）：場上的 out 換成後排的 in，都是 party index */
export interface SwapTarget {
    out: number;
    in: number;
}

export type SkillAction =
    | { kind: "skill"; unit: number; skill: number; ally?: number; enemy?: number; swap?: SwapTarget }
    | { kind: "mc"; skill: number; ally?: number; enemy?: number; swap?: SwapTarget };

export interface TurnPlan {
    skills: readonly SkillAction[];
    /** 開寶具的隊伍 index，依施放順序 */
    nps: readonly number[];
    /** 單體寶具 / 對敵單體技能的預設目標（敵人 index） */
    enemyTarget?: number;
}

/** 引擎不輸出文字，只給代碼 + 參數，由 UI 翻譯 */
export type BattleWarning =
    | { code: "unsupportedFunc"; funcType: string; unit?: number }
    | { code: "unsupportedBuff"; buffType: string; unit?: number }
    | { code: "unsupportedTarget"; targetType: string; unit?: number }
    | { code: "chance"; funcType: string; rate: number; unit?: number }
    | { code: "skillOnCooldown"; unit?: number; skill: number }
    | { code: "npNotReady"; unit: number }
    | { code: "npCancelled"; unit: number }
    | { code: "notOnField"; unit: number }
    | { code: "swapInvalid" }
    | { code: "swapBlocked"; unit: number }
    | { code: "npBlocked"; unit: number }
    | { code: "triggerMissing"; buffType: string; skillId: number; unit?: number };

export interface EnemyHitResult {
    enemy: number;
    uid: number;
    damage: number;
    hpBefore: number;
    hpAfter: number;
    killed: boolean;
    /** 這個敵人帶來的 NP 回收（NP 槽單位） */
    refund: number;
}

export interface NpResult {
    unit: number;
    oc: number;
    targets: EnemyHitResult[];
    refund: number;
}

export interface TurnReport {
    nps: NpResult[];
    /** 回合結束（含回合結束回充）後各角色 NP */
    npAfter: number[];
    waveCleared: boolean;
    warnings: BattleWarning[];
}
