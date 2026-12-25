// 「台服之後的活動」：用日服資料預覽台服還沒開的活動。
//
// 活動 ID 台服與日服共用（台服照日服順序復刻，約晚一年半以上），所以：
// 1. 錨點 = 台服已開過、而且是「照日服延後」開的活動裡，日服開始日期最晚的那個
//    —— 排除兩服同步開的全球活動（例如 DL 紀念），否則錨點會被拉到現在、未來活動變成零
// 2. 未來活動 = 日服開始日期晚於錨點、台服還沒開過、而且有關卡（warIds）的活動，依日服日期排序
// 台服跳過或打亂順序的活動不保證準確，所以畫面上只標「第幾個」當參考。

import type { BasicEvent } from "./types";

/** 台服比日服晚多少才算「延後復刻」；同步活動通常同一天，正常延後在一年半以上 */
const MIN_LAG_SEC = 180 * 86400;

export interface FutureEvent {
    /** 台服進度之後第幾個（1 起算） */
    offset: number;
    eventId: number;
    warId: number;
    name: string;
    /** 日服開始時間（unix 秒） */
    jpStartedAt: number;
}

export function futureEvents(tw: readonly BasicEvent[], jp: readonly BasicEvent[], nowSec: number): FutureEvent[] {
    const jpById = new Map(jp.map((e) => [e.id, e]));
    const twStarted = new Set<number>();
    let anchor = -Infinity;
    for (const e of tw) {
        if (e.startedAt > nowSec) continue;
        twStarted.add(e.id);
        const j = jpById.get(e.id);
        if (j && (e.warIds?.length ?? 0) > 0 && e.startedAt - j.startedAt >= MIN_LAG_SEC) anchor = Math.max(anchor, j.startedAt);
    }
    if (anchor === -Infinity) return [];

    const events = jp
        .filter((e) => (e.warIds?.length ?? 0) > 0 && e.startedAt > anchor && !twStarted.has(e.id))
        .sort((a, b) => a.startedAt - b.startedAt || a.id - b.id);
    const rows: FutureEvent[] = [];
    events.forEach((e, i) => {
        for (const warId of e.warIds) rows.push({ offset: i + 1, eventId: e.id, warId, name: e.name.replace(/\s+/g, " ").trim(), jpStartedAt: e.startedAt });
    });
    return rows;
}
