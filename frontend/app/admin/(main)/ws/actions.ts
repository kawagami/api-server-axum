"use server";

import { unstable_rethrow } from "next/navigation";
import { adminApi } from "@/libs/backend";
import { apiErrorMessage, apiErrorStatus } from "@/libs/api-error";

export interface SaySomethingResult {
    ok: boolean;
    message?: string;
}

export async function saySomethingToSomeone(
    _prevState: SaySomethingResult,
    formData: FormData,
): Promise<SaySomethingResult> {
    const addr = ((formData.get("addr") as string | null) ?? "").trim();
    const message = ((formData.get("message") as string | null) ?? "").trim();

    if (!addr) {
        return { ok: false, message: "請先從上方連線列表選一個目標" };
    }
    if (!message) {
        return { ok: false, message: "訊息內容不可為空" };
    }

    try {
        await adminApi.send("POST", "/admin/ws/messages", { json: { addr, message } });
        return { ok: true, message: "已送出" };
    } catch (err) {
        // 401 時 adminApi 丟的是 Next 的 redirect，要重丟才會導去登入頁（吞掉的話畫面會顯示 NEXT_REDIRECT）
        unstable_rethrow(err);
        // 後端對「位址格式錯 400 / 連線不存在 404 / 送出失敗 500」都回非 2xx，
        // 這裡才不會把失敗顯示成成功
        if (apiErrorStatus(err) === 404) {
            return { ok: false, message: "該連線已不存在（可能剛斷線），請重新整理列表" };
        }
        return { ok: false, message: apiErrorMessage(err, "送出失敗") };
    }
}
