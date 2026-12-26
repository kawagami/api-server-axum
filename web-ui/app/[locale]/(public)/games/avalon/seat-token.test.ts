import { expect, it } from "vitest";
import { isResumeRejected } from "./seat-token";

it("只有後端明講接不回來才丟掉座位憑證", () => {
    for (const reason of ["resume_failed", "already_committed", "feature_disabled"]) expect(isResumeRejected(reason)).toBe(true);
    // 斷線時按下的動作，重連後比 resume_room 先送到
    for (const reason of ["not_in_game", "not_in_room", "wrong_phase", "rate_limited"]) expect(isResumeRejected(reason)).toBe(false);
});
