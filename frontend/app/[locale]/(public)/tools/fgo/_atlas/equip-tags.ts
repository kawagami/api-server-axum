// 禮裝篩選用的分類：類型（equipKind，索引就有、免費）與效果標籤（equipTags，要另外下載）。
//
// 效果標籤：給選禮裝視窗依「跟傷害有關的效果」篩選。
// 來源是 /export/{region}/nice_equip.json（台服解開約 18MB），只在使用者第一次點效果篩選時下載，
// 算完只把 { 禮裝 id: 標籤[] } 存進 IndexedDB，不留原始資料（見 client.ts fetchEquipTags）。
//
// 判斷規則刻意寬鬆、只看禮裝技能本身直接掛的 buff：
// - 任何突破階段、任何生效條件（含只在活動關卡生效）都算
// - 觸發型（回合開始時 / 攻擊時再發動另一個技能）不展開，那些效果抓不到
// - 只看給我方（自己 / 隊伍）的 buff；掛在我方身上的負面效果（防禦力下降等）本來就不是 up 類型，不會中

import type { BasicEquip, RawSkill } from "./types";

/** 禮裝類型，畫面依這個順序排 */
export const EQUIP_KINDS = ["normal", "event", "eventReward", "manaExchange", "campaign", "bond", "valentine", "exp"] as const;
export type EquipKind = (typeof EQUIP_KINDS)[number];

/** flags 有多個時依序取第一個對上的（實際資料目前都只有一個） */
const KIND_BY_FLAG: [string, EquipKind][] = [
    ["svtEquipFriendShip", "bond"],
    ["svtEquipChocolate", "valentine"],
    ["svtEquipExp", "exp"],
    ["svtEquipManaExchange", "manaExchange"],
    ["svtEquipEventReward", "eventReward"],
    ["svtEquipEvent", "event"],
    ["svtEquipCampaign", "campaign"],
];

/** 認不得的 flag 回 undefined：只在沒選類型時出現，不會被誤分類 */
export function equipKind(e: Pick<BasicEquip, "flag" | "flags">): EquipKind | undefined {
    const flags = new Set([e.flag, ...(e.flags ?? [])]);
    for (const [flag, kind] of KIND_BY_FLAG) if (flags.has(flag)) return kind;
    return e.flag === "normal" ? "normal" : undefined;
}

export const EQUIP_TAGS = ["atk", "npDamage", "buster", "arts", "quick", "power", "crit", "pierce"] as const;
export type EquipTag = (typeof EQUIP_TAGS)[number];

/** nice_equip 一筆裡用得到的部分 */
export interface RawNiceEquip {
    id: number;
    type: string;
    skills: Pick<RawSkill, "functions">[];
}

const BY_BUFF: Record<string, EquipTag> = {
    upAtk: "atk",
    upNpdamage: "npDamage",
    upDamage: "power",
    upDamageIndividuality: "power",
    upDamageIndividualityActiveonly: "power",
    addDamage: "power",
    upCriticaldamage: "crit",
    pierceInvincible: "pierce",
    breakAvoidance: "pierce",
    pierceDefence: "pierce",
};

const CARD_BUFFS = new Set(["upCommandall", "upCommandatk"]);
const BY_CARD: Record<string, EquipTag> = { cardBuster: "buster", cardArts: "arts", cardQuick: "quick" };

/** 我方對象（敵方的 funcTargetType 都以 enemy 開頭） */
const isAlly = (target: string) => target === "self" || target.startsWith("pt");

export function equipTags(list: readonly RawNiceEquip[]): Record<number, EquipTag[]> {
    const out: Record<number, EquipTag[]> = {};
    for (const e of list) {
        if (e.type !== "servantEquip") continue;
        const tags = new Set<EquipTag>();
        for (const s of e.skills)
            for (const f of s.functions) {
                if (!isAlly(f.funcTargetType)) continue;
                for (const b of f.buffs) {
                    const tag = BY_BUFF[b.type];
                    if (tag) tags.add(tag);
                    if (CARD_BUFFS.has(b.type))
                        for (const ck of b.ckSelfIndv) {
                            const card = BY_CARD[ck.name];
                            if (card) tags.add(card);
                        }
                }
            }
        if (tags.size) out[e.id] = EQUIP_TAGS.filter((t) => tags.has(t));
    }
    return out;
}
