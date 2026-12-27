import { startTransition, useActionState, useEffect, useRef } from "react";
import { useTranslations } from "use-intl";
import { Send } from "lucide-react";
import { PublicPendingButton } from "@/components/pending-button";
import { submitMessageAction, type ContactFormState } from "./actions";

const initialState: ContactFormState = { status: null, messageKey: null };

export default function ContactForm() {
    const t = useTranslations("Contact");
    const [state, formAction, isPending] = useActionState(submitMessageAction, initialState);
    const formRef = useRef<HTMLFormElement>(null);

    // 送出成功後清空表單
    useEffect(() => {
        if (state.status === "success") formRef.current?.reset();
    }, [state]);

    // 這支刻意不用 libs/input-styles 的 PUBLIC_INPUT：那支是給「卡片內」的欄位用的
    // （深色 bg-neutral-700 才浮得出 -800 的卡片底）。本表單直接坐在頁面漸層上，
    // 底色要跟頁面同階，套 PUBLIC_INPUT 會多出一塊比背景更亮的框。
    const inputClass =
        "w-full px-3 py-2 rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 transition-colors";

    return (
        // onSubmit 自己送：只用 action 的話，React 送完不論成敗都會清空欄位，失敗時打的字就沒了。
        // action 仍要留著：React 接手前就按送出時，瀏覽器才不會把內容接在網址後面送出去
        <form ref={formRef} action={formAction} className="flex flex-col gap-4"
            onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                startTransition(() => formAction(data));
            }}>
            <div className="flex flex-col gap-1">
                <label htmlFor="name" className="text-sm text-neutral-600 dark:text-neutral-300">
                    {t("nameLabel")}
                </label>
                <input id="name" name="name" type="text" maxLength={100}
                    placeholder={t("namePlaceholder")} className={inputClass} />
            </div>

            <div className="flex flex-col gap-1">
                <label htmlFor="email" className="text-sm text-neutral-600 dark:text-neutral-300">
                    {t("emailLabel")}
                </label>
                <input id="email" name="email" type="email" maxLength={200}
                    placeholder={t("emailPlaceholder")} className={inputClass} />
                <span className="text-xs text-neutral-500 dark:text-neutral-400">{t("emailHint")}</span>
            </div>

            <div className="flex flex-col gap-1">
                <label htmlFor="content" className="text-sm text-neutral-600 dark:text-neutral-300">
                    {t("contentLabel")}
                </label>
                <textarea id="content" name="content" rows={6} maxLength={5000} required
                    placeholder={t("contentPlaceholder")} className={`${inputClass} resize-y`} />
            </div>

            <PublicPendingButton type="submit" pending={isPending} pendingLabel={t("submitting")}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-md bg-primary-700 hover:bg-primary-800 text-white font-medium transition-colors">
                <Send className="w-4 h-4" />
                {t("submit")}
            </PublicPendingButton>

            {state.status && state.messageKey && (
                <p className={`text-sm text-center ${state.status === "success" ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>
                    {t(`result.${state.messageKey}`)}
                </p>
            )}
        </form>
    );
}
