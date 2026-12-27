import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { formatInt } from "@/libs/format-number";
import { STD_SALARY, titleIndex } from "../engine/rules";
import type { Finish } from "../engine/session";
import { dareHash } from "../link";
import { MAX_SALARY, loadRecord, saveRecord } from "../record";
import { BUTTON, MAIN_BUTTON } from "./styles";

/** 手機開系統分享選單（可直接選 LINE）；電腦的分享視窗比下載、貼上難用，所以看指標類型分流 */
const touch = () => typeof navigator.share === "function" && matchMedia("(pointer: coarse)").matches;
const cancelled = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

export function Result({ finish: { seed, outcome, card }, image, note, onAgain }: { finish: Finish; image: string; note: string; onAgain: () => void }) {
    const t = useTranslations("SalaryThief");
    const locale = useLocale();
    const again = useRef<HTMLButtonElement>(null);
    const [status, setStatus] = useState(note);
    const [manual, setManual] = useState<string | null>(null); // 複製不了：把連結顯示出來自己選
    const [salary, setSalary] = useState(() => loadRecord().salary);
    const { score } = outcome;
    const money = `NT$${formatInt(score, locale)}`;
    const file = useMemo(() => new File([card], `${t("title")}.png`, { type: "image/png" }), [card, t]);
    const [shareImage] = useState(() => touch() && navigator.canShare?.({ files: [file] }));

    useEffect(() => { again.current?.focus({ preventScroll: true }); }, []);

    const save = async () => {
        if (shareImage) {
            try {
                await navigator.share({ files: [file] });
                return;
            } catch (e) {
                if (cancelled(e)) return;
            }
        }
        const a = document.createElement("a");
        a.href = image;
        a.download = file.name;
        a.click();
        setStatus(t("saved"));
    };
    const challenge = async () => {
        const url = `${location.origin}${location.pathname.replace(/\/+$/, "")}${dareHash({ seed, score })}`;
        if (touch()) {
            try {
                await navigator.share({ text: t("dareText", { money }), url });
                return;
            } catch (e) {
                if (cancelled(e)) return;
            }
        }
        try {
            await navigator.clipboard.writeText(url);
            setStatus(t("copied"));
        } catch {
            setManual(url);
        }
    };

    return (
        <div role="dialog" aria-modal="true" aria-label={t("resultLabel")} className="absolute inset-0 overflow-y-auto bg-[#23211f]/90 text-[#fff8e7]">
            <div className="flex min-h-full flex-col items-center justify-center gap-3 px-4 py-6 text-center">
                <img
                    src={image}
                    alt={t("cardAlt", { money, title: (t.raw("titles") as string[])[titleIndex(score)] })}
                    width={1080}
                    height={1350}
                    className="h-auto max-h-[58dvh] w-auto max-w-[min(80vw,27.5rem)] rounded-lg shadow-2xl"
                />
                <p role="status" className="min-h-6 font-bold text-[#ffc933]">{status}</p>
                <button ref={again} type="button" onClick={onAgain} className={MAIN_BUTTON}>{t("again")}</button>
                <div className="flex flex-wrap justify-center gap-3 text-[#23211f]">
                    <button type="button" onClick={() => void challenge()} className={BUTTON}>{t("dare")}</button>
                    <button type="button" onClick={() => void save()} className={BUTTON}>{shareImage ? t("shareImage") : t("saveImage")}</button>
                </div>
                {manual && (
                    <input readOnly value={manual} aria-label={t("dareLink")} onFocus={(e) => e.currentTarget.select()}
                        className="w-full max-w-md rounded-md bg-[#fff8e7] px-3 py-2 text-sm text-[#23211f]" />
                )}
                <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 font-bold">
                    <label className="flex items-center gap-2">
                        {t("salary")}
                        <input
                            type="number" inputMode="numeric" min={0} max={MAX_SALARY} step={1000} placeholder={String(STD_SALARY)}
                            value={salary || ""}
                            onChange={(e) => setSalary(saveRecord({ salary: Math.min(MAX_SALARY, Math.max(0, Math.floor(Number(e.target.value) || 0))) }).salary)}
                            className="w-28 rounded-lg border-3 border-[#23211f] bg-[#fff8e7] px-2 py-1 text-right text-[#23211f]"
                        />
                    </label>
                    <span>{salary > 0 ? t("real", { money: formatInt((score / STD_SALARY) * salary, locale) }) : t("realHint")}</span>
                </div>
            </div>
        </div>
    );
}
