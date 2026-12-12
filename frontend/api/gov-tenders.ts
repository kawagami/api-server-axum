import "server-only";

import { adminApi } from "@/libs/backend";
import type { GovTender, PaginatedResponse } from "@/types";

export interface GetGovTendersParams {
    q?: string;
    keyword?: string;
    tender_type?: string;
    page?: number;
    per_page?: number;
}

export async function getGovTenders({
    q,
    keyword,
    tender_type,
    page = 1,
    per_page = 50,
}: GetGovTendersParams = {}): Promise<PaginatedResponse<GovTender>> {
    return adminApi.get("/admin/gov_tenders", { query: { q, keyword, tender_type, page, per_page } });
}

export async function getGovTenderTypes(): Promise<string[]> {
    return adminApi.get("/admin/gov_tenders/types");
}
