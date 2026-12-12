import { describe, expect, it } from "vitest";
import { redirect } from "next/navigation";
import { callAction, createApiError, runAction } from "./api-error";

describe("runAction", () => {
    it("成功包成 { ok: true, data }", async () => {
        expect(await runAction(async () => 42)).toEqual({ ok: true, data: 42 });
    });

    it("ApiError 轉成帶 status / message 的失敗結果", async () => {
        const res = await runAction(async () => {
            throw createApiError("API 422: Unprocessable Entity", 422, { message: "格式錯誤" });
        });
        expect(res).toEqual({ ok: false, status: 422, message: "格式錯誤" });
    });

    it("Next 的 redirect（401 導登入頁）照常重丟", async () => {
        await expect(runAction(async () => redirect("/admin/login"))).rejects.toThrow();
    });
});

describe("callAction", () => {
    it("原樣回傳 action 的結果", async () => {
        const failure = { ok: false as const, status: 403, message: "權限不足" };
        expect(await callAction(async () => failure)).toBe(failure);
    });

    it("action 沒送達（丟出一般錯誤）收成 status 為 undefined 的失敗", async () => {
        expect(await callAction(async () => { throw new TypeError("Failed to fetch"); })).toEqual({ ok: false });
    });

    it("redirect 照常重丟，不吞掉導頁", async () => {
        await expect(callAction(async () => redirect("/admin/login"))).rejects.toThrow();
    });
});
