import { describe, expect, it } from "vitest";
import { defaultSlotConfig, emptyPlanner, type PlannerState } from "./planner-model";
import { applyTeam, MAX_TEAMS, parseTeams, sameTeam, teamFromPlanner, teamToPlanner } from "./team-presets";

function plannerWith(ids: (number | null)[]): PlannerState {
    const p = emptyPlanner();
    p.slots = p.slots.map((_, i) => (ids[i] ? { svtId: ids[i]!, cfg: defaultSlotConfig() } : null));
    return p;
}

describe("parseTeams", () => {
    it("round-trips a saved team", () => {
        const p = plannerWith([100, 200, null, 300]);
        p.mc = { id: 20, level: 10 };
        const team = teamFromPlanner(p, "  Koyan 3T  ", "abc-1", 5);
        const [back] = parseTeams(JSON.stringify([team]));
        expect(back).toEqual({ ...team, name: "Koyan 3T" });
        expect(sameTeam(p, back)).toBe(true);
    });

    it("drops broken entries, duplicate ids and empty teams; sorts newest first", () => {
        const ok = (id: string, savedAt: number) => ({ id, name: id, slots: [{ svtId: 1, cfg: {} }], mc: null, savedAt });
        const raw = JSON.stringify([
            ok("a", 1),
            ok("b", 3),
            ok("a", 9),
            { id: "c", name: "", slots: [{ svtId: 1 }] },
            { id: "bad id!", name: "x", slots: [{ svtId: 1 }] },
            { id: "d", name: "empty", slots: [null, null] },
            "junk",
        ]);
        expect(parseTeams(raw).map((t) => t.id)).toEqual(["b", "a"]);
        expect(parseTeams("{")).toEqual([]);
        expect(parseTeams(JSON.stringify({ id: "a" }))).toEqual([]);
    });

    it("caps the list and fills slot defaults", () => {
        const many = Array.from({ length: MAX_TEAMS + 5 }, (_, i) => ({ id: `t${i}`, name: `t${i}`, slots: [{ svtId: 1, cfg: { npLevel: 99 } }] }));
        const teams = parseTeams(JSON.stringify(many));
        expect(teams).toHaveLength(MAX_TEAMS);
        expect(teams[0].slots).toHaveLength(6);
        expect(teams[0].slots[0]?.cfg.npLevel).toBe(1);
    });
});

describe("applyTeam", () => {
    it("replaces party and mc, keeps quest data, drops commands for slots that became empty", () => {
        const cur = plannerWith([1, 2, 3, 4]);
        cur.quest = { id: 9, phase: 1, name: "q", region: "TW", truncated: [] };
        cur.field = [2038];
        cur.turns = [
            {
                skills: [
                    { kind: "skill", unit: 0, skill: 0 },
                    { kind: "skill", unit: 2, skill: 1 },
                    { kind: "skill", unit: 1, skill: 0, ally: 2 },
                    { kind: "mc", skill: 2, swap: { out: 0, in: 3 } },
                ],
                nps: [0, 2],
            },
        ];
        const team = teamFromPlanner(plannerWith([7, 8]), "t", "x", 1);
        const next = applyTeam(cur, { ...team, mc: { id: 210, level: 5 } });
        expect(next.slots.map((s) => s?.svtId ?? null)).toEqual([7, 8, null, null, null, null]);
        expect(next.mc).toEqual({ id: 210, level: 5 });
        expect(next.quest).toBe(cur.quest);
        expect(next.field).toBe(cur.field);
        expect(next.turns[0].skills).toEqual([{ kind: "skill", unit: 0, skill: 0 }]);
        expect(next.turns[0].nps).toEqual([0]);
    });

    it("share payload carries only the team", () => {
        const team = teamFromPlanner(plannerWith([5]), "t", "x", 1);
        const p = teamToPlanner(team);
        expect(p.slots[0]?.svtId).toBe(5);
        expect(p.quest).toBeNull();
        expect(p.turns).toEqual(emptyPlanner().turns);
    });
});
