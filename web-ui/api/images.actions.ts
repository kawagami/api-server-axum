import * as images from "@/api/images";
import { apiErrorStatus, runAction, toActionFailure, type ActionResult } from "@/libs/api-error";
import type { Image } from "@/types";

/** 沒送到（斷線、逾時）會丟錯，跟伺服器拒絕分開：上傳流程要提示連線中斷並自動重試 */
export async function uploadImage(formData: FormData): Promise<ActionResult<Image>> {
    try {
        return { ok: true, data: await images.uploadImage(formData) };
    } catch (e) {
        if (apiErrorStatus(e) === undefined) throw e;
        return toActionFailure(e);
    }
}

export async function deleteImage(id: number): Promise<ActionResult> {
    return runAction(() => images.deleteImage(id));
}
