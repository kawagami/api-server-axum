import "server-only";

import { adminApi, memberApi, path } from "@/libs/backend";
import type { Member, MemberDetail, PaginatedResponse } from "@/types";

export async function getMembers(): Promise<PaginatedResponse<Member>> {
    return adminApi.get("/admin/members");
}

export async function getMember(id: number): Promise<MemberDetail> {
    return adminApi.get(path`/admin/members/${id}`);
}

export async function getCurrentMember(): Promise<MemberDetail> {
    return memberApi.get("/member/me");
}
