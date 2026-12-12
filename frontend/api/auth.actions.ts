"use server";

import * as auth from "@/api/auth";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { PasskeyItem } from "@/types";
import type { RegistrationResponseJSON } from "@simplewebauthn/browser";

/** client 要靠 status 分辨「目前密碼錯誤（422）」 */
export async function postChangePassword(body: auth.ChangePasswordBody): Promise<ActionResult> {
    return runAction(() => auth.postChangePassword(body));
}

export async function beginPasskeyRegistration(): Promise<ActionResult<auth.PasskeyRegistrationOptions>> {
    return runAction(() => auth.beginPasskeyRegistration());
}

/** client 要靠 status 分辨「此 passkey 已註冊過（409）」 */
export async function finishPasskeyRegistration(credential: RegistrationResponseJSON, label: string): Promise<ActionResult> {
    return runAction(() => auth.finishPasskeyRegistration(credential, label));
}

export async function getPasskeys(): Promise<PasskeyItem[]> {
    return auth.getPasskeys();
}

export async function deletePasskey(id: number): Promise<ActionResult> {
    return runAction(() => auth.deletePasskey(id));
}
