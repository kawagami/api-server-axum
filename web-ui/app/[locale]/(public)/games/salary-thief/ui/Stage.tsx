import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "use-intl";
import { Volume2, VolumeX, X } from "lucide-react";
import { isAudioMuted } from "@/libs/audio";
import { formatInt } from "@/libs/format-number";
import { Session, type Finish } from "../engine/session";
import type { Dare } from "../link";
import { loadRecord, saveRecord } from "../record";
import { Result } from "./Result";
import { ICON_BUTTON } from "./styles";
import { useGameWords } from "./words";

/** 全螢幕的遊戲畫面。掛在 body 上，蓋住網站的頂欄 */
export default function Stage({ dare, onExit }: { dare: Dare | null; onExit: () => void }) {
    const t = useTranslations("SalaryThief");
    const locale = useLocale();
    const words = useGameWords();
    const canvas = useRef<HTMLCanvasElement>(null);
    const session = useRef<Session | null>(null);
    const [finish, setFinish] = useState<(Finish & { note: string; image: string }) | null>(null);
    const [muted, setMuted] = useState(isAudioMuted);

    useEffect(() => {
        const s = new Session(canvas.current!, words, dare?.seed ?? null, (f) => {
            const { score } = f.outcome, { best } = loadRecord();
            if (score > best) saveRecord({ best: score });
            const money = (n: number) => `NT$${formatInt(n, locale)}`;
            let note = best > 0 && score > best ? t("newBest") : "";
            if (dare) note = score > dare.score ? t("dareWon", { money: money(score - dare.score) }) : t("dareLost", { money: money(dare.score - score + 1) });
            setFinish({ ...f, note, image: URL.createObjectURL(f.card) });
        });
        session.current = s;
        const { overflow } = document.body.style;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = overflow;
            session.current = null;
            s.dispose();
        };
    }, [dare, words, t, locale]);

    // 換下一局或離開時釋放結果圖
    useEffect(() => () => { if (finish) URL.revokeObjectURL(finish.image); }, [finish]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onExit(); };
        addEventListener("keydown", onKey);
        return () => removeEventListener("keydown", onKey);
    }, [onExit]);

    return createPortal(
        <div className="fixed inset-0 z-100 select-none overflow-hidden bg-[#23211f] text-[#23211f]">
            <canvas ref={canvas} tabIndex={0} aria-label={t("canvasLabel")} className="absolute inset-0 h-full w-full touch-none outline-none [-webkit-touch-callout:none]" />
            {finish && (
                <Result
                    finish={finish}
                    image={finish.image}
                    note={finish.note}
                    onAgain={() => {
                        setFinish(null);
                        session.current?.start();
                    }}
                />
            )}
            <button type="button" onClick={onExit} aria-label={t("exit")} className={`${ICON_BUTTON} left-3`}>
                <X size={20} aria-hidden="true" />
            </button>
            <button
                type="button"
                aria-pressed={muted}
                aria-label={t("mute")}
                onClick={() => { if (session.current) setMuted(session.current.toggleMute()); }}
                className={`${ICON_BUTTON} right-3`}
            >
                {muted ? <VolumeX size={20} aria-hidden="true" /> : <Volume2 size={20} aria-hidden="true" />}
            </button>
        </div>,
        document.body,
    );
}
