"use server";

import * as tenders from "@/api/gov-tenders";
import type { GovTender, PaginatedResponse } from "@/types";

export async function getGovTenders(params?: tenders.GetGovTendersParams): Promise<PaginatedResponse<GovTender>> {
    return tenders.getGovTenders(params);
}

export async function getGovTenderTypes(): Promise<string[]> {
    return tenders.getGovTenderTypes();
}
