import "server-only";

import { adminApi, publicApi } from "@/libs/backend";
import { SETTINGS_TAG } from "@/libs/cache-tags";
import type { PublicSettings, SettingsResponse, SettingValue } from "@/types";

export async function getPublicSettings(): Promise<PublicSettings> {
    try {
        // 60s cache + tag：後台任何設定寫入（admin/(main)/settings/actions.ts）都 updateTag('settings') 立即失效。
        // 用 tag 而不是靠 revalidatePath('/', 'layout') 順帶清掉：後者只在少數幾支 action 有呼叫，
        // 一般設定頁改 default_color_mode / image_client_* 時前台會吃最多 60 秒舊值
        return await publicApi.get<PublicSettings>("/settings/public", {
            next: { revalidate: 60, tags: [SETTINGS_TAG] },
        });
    } catch {
        // 後端不可用時不擋頁面渲染，fallback 預設主題
        return {};
    }
}

/** 後台設定頁的完整清單（含非公開 key）；寫入在 `app/admin/(main)/settings/actions.ts`（只有該頁的 client 元件用） */
export async function getSettings(): Promise<SettingsResponse> {
    return adminApi.get("/admin/settings");
}

/** 從分類後的清單找單一 key 的值（沒有這個 key 就 undefined） */
export function findSetting(settings: SettingsResponse, key: string): SettingValue | undefined {
    for (const items of Object.values(settings)) {
        const hit = items.find((s) => s.key === key);
        if (hit) return hit.value;
    }
    return undefined;
}
