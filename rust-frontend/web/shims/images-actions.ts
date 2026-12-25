// 上傳要分得出「沒送到」（提示連線中斷、自動重試）與「伺服器拒絕」。Next.js 的 Server Action 沒送到時會丟錯，
// 這裡沒有那一層，原本的包裝會把兩種都變成 `{ ok: false }`
import * as images from "@/api/images";
import { apiErrorStatus, toActionFailure, type ActionResult } from "@/libs/api-error";
import type { Image } from "@/types";

export { deleteImage } from "../../../frontend/api/images.actions";

export async function uploadImage(formData: FormData): Promise<ActionResult<Image>> {
    try {
        return { ok: true, data: await images.uploadImage(formData) };
    } catch (e) {
        if (apiErrorStatus(e) === undefined) throw e;
        return toActionFailure(e);
    }
}
