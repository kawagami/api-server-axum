import { adminApi, path } from "@/libs/backend";
import type { AuthUser, PasskeyItem } from "@/types";
import type {
    PublicKeyCredentialCreationOptionsJSON,
    RegistrationResponseJSON,
} from "@simplewebauthn/browser";

export interface ChangePasswordBody {
    current_password: string;
    new_password: string;
}

export interface PasskeyRegistrationOptions {
    publicKey: PublicKeyCredentialCreationOptionsJSON;
}

/** 目前登入管理員（id / name / permissions / is_super_admin）；super_admin 的 permissions 含全部權限 */
export async function getMe(): Promise<AuthUser> {
    return adminApi.get("/admin/auth/me");
}

export async function postChangePassword(body: ChangePasswordBody): Promise<void> {
    await adminApi.send("POST", "/admin/auth/change_password", { json: body });
}

/** passkey 註冊挑戰；ceremony 本體在瀏覽器跑，前端取回傳的 publicKey 內層餵 startRegistration */
export async function beginPasskeyRegistration(): Promise<PasskeyRegistrationOptions> {
    return adminApi.post("/admin/auth/passkeys/register/begin");
}

export async function finishPasskeyRegistration(credential: RegistrationResponseJSON, label: string): Promise<void> {
    await adminApi.send("POST", "/admin/auth/passkeys/register/finish", { json: { label, credential } });
}

export async function getPasskeys(): Promise<PasskeyItem[]> {
    return adminApi.get("/admin/auth/passkeys");
}

export async function deletePasskey(id: number): Promise<void> {
    await adminApi.send("DELETE", path`/admin/auth/passkeys/${id}`);
}
