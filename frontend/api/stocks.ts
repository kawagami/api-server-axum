"use server";

import { revalidatePath } from "next/cache";
import { adminApi, path } from "@/libs/backend";
import type { StockDayAll, StockBuybackPeriod, StockBuybackPriceGap, StockChangePaginatedResponse, PaginatedResponse } from "@/types";

// 異動列表「重查」按鈕（components/stocks/stock-table-row.tsx 的 <form action>）：把該筆異動改回 pending 等排程重查
export async function patchStockPendingAction(formData: FormData): Promise<void> {
    const id = Number(formData.get('id'));
    await patchOneStockChangePending({ id });
}

export async function patchOneStockChangePending({ id }: { id: string | number }): Promise<void> {
    await adminApi.send("PATCH", path`/admin/stocks/changes/${id}/pending`);
    // Server Action 裡呼叫 revalidatePath 會讓回應附上「當前頁」的重新渲染，清單即時更新。
    // 以前寫 revalidatePath("/")：清單照樣會更新（靠的就是上面這條），但失效對象寫成了前台首頁
    revalidatePath("/admin/stocks/list");
}

export async function getStockChanges(
    status: string | null = null,
    page = 1,
    perPage = 50,
): Promise<StockChangePaginatedResponse> {
    return adminApi.get("/admin/stocks/changes", { query: { status, page, per_page: perPage } });
}

export async function getStockDayAll({ trade_date = "", stock_code = "", page = 1, perPage = 100 } = {}): Promise<PaginatedResponse<StockDayAll>> {
    return adminApi.get("/admin/stocks/day_all", {
        query: { trade_date, stock_code, page, per_page: perPage },
    });
}

export async function getStockBuybackPeriods(): Promise<StockBuybackPeriod[]> {
    return adminApi.get("/admin/stocks/buyback_periods");
}

export async function getUnfinishedBuybackPriceGap(): Promise<StockBuybackPriceGap[]> {
    return adminApi.get("/admin/stocks/buyback_price_gaps");
}
