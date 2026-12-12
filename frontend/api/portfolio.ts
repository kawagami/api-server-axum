"use server";

import { memberApi, path } from "@/libs/backend";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { PortfolioEntry, PortfolioEntryInput, PortfolioSummaryEntry, HistoryRecord } from "@/types";

export async function getPortfolioSummary(): Promise<PortfolioSummaryEntry[]> {
    return memberApi.get("/member/portfolio/summary");
}

export async function getPortfolioHistory(portfolioId: string): Promise<HistoryRecord[]> {
    return memberApi.get(path`/member/portfolio/${portfolioId}/history`);
}

// 寫入由 client 直接呼叫：回 ActionResult 不 throw（throw 的話 production 會剝掉 status，見 libs/api-error.ts）

export async function postPortfolio(input: PortfolioEntryInput): Promise<ActionResult<PortfolioEntry>> {
    return runAction(() => memberApi.post<PortfolioEntry>("/member/portfolio", { json: input }));
}

export async function putPortfolio(id: string, input: PortfolioEntryInput): Promise<ActionResult<PortfolioEntry>> {
    return runAction(() => memberApi.put<PortfolioEntry>(path`/member/portfolio/${id}`, { json: input }));
}

export async function deletePortfolio(id: string): Promise<ActionResult> {
    return runAction(() => memberApi.send("DELETE", path`/member/portfolio/${id}`));
}
