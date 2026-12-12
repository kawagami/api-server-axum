import "server-only";

import { memberApi, path } from "@/libs/backend";
import type { PortfolioEntry, PortfolioEntryInput, PortfolioSummaryEntry, HistoryRecord } from "@/types";

export async function getPortfolioSummary(): Promise<PortfolioSummaryEntry[]> {
    return memberApi.get("/member/portfolio/summary");
}

export async function getPortfolioHistory(portfolioId: string): Promise<HistoryRecord[]> {
    return memberApi.get(path`/member/portfolio/${portfolioId}/history`);
}

export async function postPortfolio(input: PortfolioEntryInput): Promise<PortfolioEntry> {
    return memberApi.post("/member/portfolio", { json: input });
}

export async function putPortfolio(id: string, input: PortfolioEntryInput): Promise<PortfolioEntry> {
    return memberApi.put(path`/member/portfolio/${id}`, { json: input });
}

export async function deletePortfolio(id: string): Promise<void> {
    await memberApi.send("DELETE", path`/member/portfolio/${id}`);
}
