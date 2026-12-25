import { describe, expect, it } from "vitest";
import { futureEvents } from "./future";
import type { BasicEvent } from "./types";

const DAY = 86400;
const NOW = 1000 * DAY;

function ev(id: number, startedAt: number, warIds: number[] = [id]): BasicEvent {
    return { id, type: "eventQuest", name: `event ${id}`, startedAt, endedAt: startedAt + 14 * DAY, warIds };
}

describe("futureEvents", () => {
    it("lists JP events after the latest lagged TW event, in JP order", () => {
        const jp = [ev(1, 100 * DAY), ev(2, 120 * DAY), ev(3, 140 * DAY), ev(4, 130 * DAY)];
        const tw = [ev(1, 700 * DAY), ev(2, 720 * DAY)];
        expect(futureEvents(tw, jp, NOW).map((r) => [r.offset, r.eventId])).toEqual([
            [1, 4],
            [2, 3],
        ]);
    });

    it("ignores simultaneous global events when picking the anchor", () => {
        const jp = [ev(1, 100 * DAY), ev(2, 120 * DAY), ev(9, 990 * DAY)];
        const tw = [ev(1, 700 * DAY), ev(9, 990 * DAY)];
        // 9 兩服同步：不能當錨點，也因為台服已開而不列入
        expect(futureEvents(tw, jp, NOW).map((r) => r.eventId)).toEqual([2]);
    });

    it("skips events without quests, TW events not started yet still count as future", () => {
        const jp = [ev(1, 100 * DAY), ev(2, 110 * DAY, []), ev(3, 120 * DAY)];
        const tw = [ev(1, 700 * DAY), ev(3, NOW + 5 * DAY)];
        expect(futureEvents(tw, jp, NOW).map((r) => r.eventId)).toEqual([3]);
    });

    it("emits one row per war with the same offset", () => {
        const jp = [ev(1, 100 * DAY), ev(2, 120 * DAY, [20, 21])];
        const tw = [ev(1, 700 * DAY)];
        expect(futureEvents(tw, jp, NOW).map((r) => [r.offset, r.warId])).toEqual([
            [1, 20],
            [1, 21],
        ]);
    });

    it("returns nothing without an anchor", () => {
        expect(futureEvents([], [ev(1, 100 * DAY)], NOW)).toEqual([]);
    });
});
