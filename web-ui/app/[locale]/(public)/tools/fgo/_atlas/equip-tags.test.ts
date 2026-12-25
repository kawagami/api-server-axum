import { describe, expect, it } from "vitest";
import { equipKind, equipTags, type RawNiceEquip } from "./equip-tags";

type Fn = RawNiceEquip["skills"][number]["functions"][number];

const fn = (funcTargetType: string, type: string, cards: string[] = []): Fn =>
    ({
        funcId: 1,
        funcType: "addStateShort",
        funcTargetType,
        functvals: [],
        svals: [],
        buffs: [{ id: 1, name: "", type, vals: [], ckSelfIndv: cards.map((name, i) => ({ id: i, name })), ckOpIndv: [], maxRate: 0 }],
    }) as Fn;

const ce = (id: number, ...functions: Fn[]): RawNiceEquip => ({ id, type: "servantEquip", skills: [{ functions }] });

describe("equipTags", () => {
    it("tags damage buffs on self / party, card buffs by card type, in fixed order", () => {
        const out = equipTags([
            ce(1, fn("self", "upNpdamage"), fn("self", "upCommandall", ["cardBuster"])),
            ce(2, fn("ptFull", "upCommandall", ["cardQuick", "cardArts"]), fn("self", "upAtk")),
            ce(3, fn("self", "upDamageIndividuality"), fn("self", "breakAvoidance"), fn("self", "upCriticaldamage")),
        ]);
        expect(out).toEqual({
            1: ["npDamage", "buster"],
            2: ["atk", "arts", "quick"],
            3: ["power", "crit", "pierce"],
        });
    });

    it("skips enemy-targeted functions, unrelated buffs and non-CE entries", () => {
        const out = equipTags([
            ce(1, fn("enemy", "upAtk")),
            ce(2, fn("self", "upDropnp"), fn("self", "upCommandall", ["cardExtra"])),
            { id: 3, type: "svtEquipMaterial", skills: [{ functions: [fn("self", "upAtk")] }] },
        ]);
        expect(out).toEqual({});
    });
});

describe("equipKind", () => {
    it("maps flags, falling back to flags when flag is unknown", () => {
        expect(equipKind({ flag: "normal", flags: [] })).toBe("normal");
        expect(equipKind({ flag: "svtEquipFriendShip", flags: ["svtEquipFriendShip"] })).toBe("bond");
        expect(equipKind({ flag: "svtEquipChocolate" })).toBe("valentine");
        expect(equipKind({ flag: "unknown", flags: ["svtEquipManaExchange"] })).toBe("manaExchange");
        expect(equipKind({ flag: "unknown", flags: [] })).toBeUndefined();
    });
});
