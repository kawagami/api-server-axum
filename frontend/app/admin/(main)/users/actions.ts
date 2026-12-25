import { revalidate } from "@/runtime/router";
import { adminApi, path } from "@/libs/backend";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { User } from "@/types";

// 回結果而不 throw（見 libs/api-error.ts 的 ActionFailure）：畫面要顯示後端給的原因，
// 使用者才知道是重名、密碼不合規則還是缺 role:assign。

export async function createUser(input: {
    name: string;
    email?: string;
    password: string;
    role_ids: number[];
}): Promise<ActionResult<User>> {
    // email 選填：空字串就不送（後端當 NULL）
    const body = {
        name: input.name,
        password: input.password,
        role_ids: input.role_ids,
        ...(input.email ? { email: input.email } : {}),
    };
    return runAction(async () => {
        const user = await adminApi.post<User>("/admin/users", { json: body });
        revalidate(false);
        return user;
    });
}

export async function deleteUser(id: number): Promise<ActionResult> {
    return runAction(async () => {
        await adminApi.send("DELETE", path`/admin/users/${id}`);
        revalidate(false);
    });
}
