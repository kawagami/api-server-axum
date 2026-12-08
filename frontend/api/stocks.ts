"use server";

import { revalidatePath } from "next/cache";
import adminRequest from "@/libs/adminRequest";
import type { StockDayAll, StockBuybackPeriod, StockBuybackPriceGap, StockChangePaginatedResponse, PaginatedResponse } from "@/types";

// 異動列表「重查」按鈕（components/stocks/stock-table-row.tsx 的 <form action>）：把該筆異動改回 pending 等排程重查
export async function patchStockPendingAction(formData: FormData): Promise<void> {
    const id = Number(formData.get('id'));
    await patchOneStockChangePending({ id });
}

export async function patchOneStockChangePending({ id }: { id: string | number }): Promise<void> {
    await adminRequest({
        url: `${process.env.API_URL}/admin/stocks/changes/${id}/pending`,
        method: "PATCH",
    });
    // Server Action 裡呼叫 revalidatePath 會讓回應附上「當前頁」的重新渲染，清單即時更新。
    // 以前寫 revalidatePath("/")：清單照樣會更新（靠的就是上面這條），但失效對象寫成了前台首頁
    revalidatePath("/admin/stocks/list");
}

export async function getStockChanges(
    status: string | null = null,
    page = 1,
    perPage = 50,
): Promise<StockChangePaginatedResponse> {
    const url = `${process.env.API_URL}/admin/stocks/changes`;
    const params = new URLSearchParams();
    if (status) params.append("status", status);
    params.append("page", String(page));
    params.append("per_page", String(perPage));

    return adminRequest<StockChangePaginatedResponse>({
        url: `${url}?${params}`,
    });
}

export async function getStockDayAll({ trade_date = "", stock_code = "", page = 1, perPage = 100 } = {}): Promise<PaginatedResponse<StockDayAll>> {
    const url = new URL(`${process.env.API_URL}/admin/stocks/day_all`);
    if (trade_date) url.searchParams.append("trade_date", trade_date);
    if (stock_code) url.searchParams.append("stock_code", stock_code);
    url.searchParams.append("page", String(page));
    url.searchParams.append("per_page", String(perPage));
    const res = await adminRequest<PaginatedResponse<StockDayAll>>({ url: url.toString() });
    return res ?? { data: [], total: 0 };
}

export async function getStockBuybackPeriods(): Promise<StockBuybackPeriod[]> {
    return adminRequest<StockBuybackPeriod[]>({ url: `${process.env.API_URL}/admin/stocks/buyback_periods` });
}

export async function getUnfinishedBuybackPriceGap(): Promise<StockBuybackPriceGap[]> {
    const res = await adminRequest<StockBuybackPriceGap[]>({
        url: `${process.env.API_URL}/admin/stocks/buyback_price_gaps`,
    });
    return res ?? [];
}
