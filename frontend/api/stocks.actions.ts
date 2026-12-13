"use server";

import { revalidatePath } from "next/cache";
import * as stocks from "@/api/stocks";

// 異動列表「重查」按鈕（components/stocks/stock-table-row.tsx 的 <form action>，Server Component 直接掛）
export async function patchStockPendingAction(formData: FormData): Promise<void> {
    await stocks.patchStockChangePending(Number(formData.get('id')));
    // Server Action 裡呼叫 revalidatePath 會讓回應附上「當前頁」的重新渲染，清單即時更新。
    // 失效對象要寫這頁，不是 "/"（那是前台首頁；清單照樣會更新只是靠上面那條，看不出寫錯）
    revalidatePath("/admin/stocks/list");
}
