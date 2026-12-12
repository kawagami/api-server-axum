import "server-only";

import { adminApi, path } from "@/libs/backend";
import type { StockDayAll, StockBuybackPeriod, StockBuybackPriceGap, StockChangePaginatedResponse, PaginatedResponse } from "@/types";

/** 把一筆異動改回 pending 等排程重查（列表的「重查」按鈕，見 api/stocks.actions.ts） */
export async function patchStockChangePending(id: string | number): Promise<void> {
    await adminApi.send("PATCH", path`/admin/stocks/changes/${id}/pending`);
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
