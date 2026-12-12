"use server";

import * as portfolio from "@/api/portfolio";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { HistoryRecord, PortfolioEntry, PortfolioEntryInput } from "@/types";

export async function getPortfolioHistory(portfolioId: string): Promise<HistoryRecord[]> {
    return portfolio.getPortfolioHistory(portfolioId);
}

export async function postPortfolio(input: PortfolioEntryInput): Promise<ActionResult<PortfolioEntry>> {
    return runAction(() => portfolio.postPortfolio(input));
}

export async function putPortfolio(id: string, input: PortfolioEntryInput): Promise<ActionResult<PortfolioEntry>> {
    return runAction(() => portfolio.putPortfolio(id, input));
}

export async function deletePortfolio(id: string): Promise<ActionResult> {
    return runAction(() => portfolio.deletePortfolio(id));
}
