// Atlas Academy nice 格式的子集：只列正規化用得到的欄位。
// 完整 schema：https://api.atlasacademy.io/docs

/** 資料來源伺服器。台服為主，日服用於台服尚未實裝的內容（見 client.ts） */
export type Region = "TW" | "JP";

export interface RawTrait {
    id: number;
    name: string;
}

export type RawSvals = Record<string, number | number[]>;

export interface RawBuff {
    id: number;
    name: string;
    type: string;
    icon?: string;
    script?: { checkIndvType?: number } & Record<string, unknown>;
    vals: RawTrait[];
    ckSelfIndv: RawTrait[];
    ckOpIndv: RawTrait[];
    maxRate: number;
}

export interface RawFunction {
    funcId: number;
    funcType: string;
    funcTargetType: string;
    functvals: RawTrait[];
    /** 只在帶有其中任一特性的關卡生效 */
    funcquestTvals?: RawTrait[];
    buffs: RawBuff[];
    svals: RawSvals[];
    svals2?: RawSvals[];
    svals3?: RawSvals[];
    svals4?: RawSvals[];
    svals5?: RawSvals[];
}

export interface RawSkill {
    id: number;
    num: number;
    priority: number;
    name: string;
    icon?: string;
    coolDown: number[];
    functions: RawFunction[];
    /** 禮裝：需要的突破次數（4 = 滿破） */
    condLimitCount?: number;
}

export interface RawNoblePhantasm {
    id: number;
    num: number;
    priority: number;
    name: string;
    card: string;
    individuality: RawTrait[];
    npDistribution: number[];
    npGain: { np: number[] };
    functions: RawFunction[];
}

export interface RawServant {
    id: number;
    collectionNo: number;
    name: string;
    type: string;
    className: string;
    attribute: string;
    rarity: number;
    lvMax: number;
    traits: RawTrait[];
    atkGrowth: number[];
    skills: RawSkill[];
    classPassive: RawSkill[];
    appendPassive: { num: number; skill: RawSkill }[];
    noblePhantasms: RawNoblePhantasm[];
    svtChange?: unknown[];
    extraAssets?: { faces?: { ascension?: Record<string, string> } };
    /** client 附加，非 Atlas 欄位：實際取自哪一服（台服沒有才是 JP） */
    region?: Region;
}

export interface RawEquip {
    id: number;
    collectionNo: number;
    name: string;
    rarity: number;
    lvMax: number;
    atkGrowth: number[];
    skills: RawSkill[];
    extraAssets?: { faces?: { equip?: Record<string, string> } };
    /** client 附加，非 Atlas 欄位：實際取自哪一服 */
    region?: Region;
}

export interface RawMysticCode {
    id: number;
    name: string;
    skills: RawSkill[];
}

/** /export/TW/basic_servant.json 的一筆（picker 索引） */
export interface BasicServant {
    id: number;
    collectionNo: number;
    name: string;
    type: string;
    className: string;
    rarity: number;
    face: string;
}

/** /export/TW/basic_equip.json 的一筆 */
export interface BasicEquip {
    id: number;
    collectionNo: number;
    name: string;
    type: string;
    /** 禮裝類型（羈絆、情人節…）；部分禮裝 flag 是 unknown，要看 flags */
    flag: string;
    flags?: string[];
    rarity: number;
    face: string;
}

export interface RawBuffAction {
    limit: "normal" | "upper" | "lower" | "none";
    plusTypes: string[];
    minusTypes: string[];
    baseParam: number;
    baseValue: number;
}

/** /export/{region}/basic_event.json 的一筆。活動 ID 台服與日服共用（台服照日服順序復刻） */
export interface BasicEvent {
    id: number;
    type: string;
    name: string;
    /** unix 秒 */
    startedAt: number;
    endedAt: number;
    warIds: number[];
}

/** /export/TW/basic_war.json 的一筆（章節 / 活動） */
export interface BasicWar {
    id: number;
    name: string;
    longName: string;
    flags: string[];
    eventId: number;
    eventName: string;
}

export interface RawWarQuest {
    id: number;
    name: string;
    type: string;
    /** "repeatLast" = 可重複周回（free 本、活動周回本） */
    afterClear: string;
    phases: number[];
    consume: number;
    recommendLv: string;
    spotName: string;
}

export interface RawWar {
    id: number;
    name: string;
    longName: string;
    spots: { id: number; name: string; quests: RawWarQuest[] }[];
}

export interface RawQuestEnemy {
    deckId: number;
    deck: string;
    name: string;
    hp: number;
    svt: { name: string; className: string; attribute: string; face?: string };
    traits: RawTrait[];
    serverMod: { tdRate: number };
}

export interface RawQuestPhase {
    id: number;
    phase: number;
    name: string;
    /** 關卡特性（場地、活動旗標） */
    individuality?: RawTrait[];
    stages: { wave: number; enemies: RawQuestEnemy[] }[];
}
