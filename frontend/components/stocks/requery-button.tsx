"use client";

import { useFormStatus } from "react-dom";
import PendingButton from "@/components/pending-button";

/** 異動列表「再查詢」：送出後到頁面重整前會有一段空窗，沒有回饋容易連點 */
export default function RequeryButton() {
    const { pending } = useFormStatus();
    return (
        <PendingButton
            type="submit"
            pending={pending}
            pendingLabel="排入中…"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-sm bg-primary-700 hover:bg-primary-800 text-white transition-colors"
        >
            再查詢
        </PendingButton>
    );
}
