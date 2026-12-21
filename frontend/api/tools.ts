import "server-only";

import { publicApi } from "@/libs/backend";
import type { ConversionDirection } from "@/libs/convert-text";

/** 後端只回 `converted_text`（原文是呼叫端自己傳的，回傳只會讓 response 體積翻倍） */
export async function postConvertText(text: string, direction: ConversionDirection): Promise<{ converted_text: string }> {
    return publicApi.post("/tools/convert_text", { json: { text, direction } });
}

