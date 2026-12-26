import { useEffect, useRef, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import type { CardId } from "../engine/rules";
import type { Result } from "../engine/types";
import { SENSITIVITY } from "../record";
import { BUTTON, MAIN_BUTTON, SKETCH } from "./styles";

/** 遊戲裡的對話框。不用 components/modal：那個會自己處理 Esc 與捲動，和滑鼠鎖定打架 */
function Dialog({ title, children }: { title: string; children: ReactNode }) {
    const box = useRef<HTMLDivElement>(null);
    // 焦點放在框上而不是按鈕上：玩家可能還按著空白鍵，直接聚焦按鈕會誤觸
    useEffect(() => box.current?.focus(), []);
    return (
        <div className="absolute inset-0 grid place-items-center overflow-auto bg-[#2c2320]/45 p-4">
            <div
                ref={box}
                role="dialog"
                aria-modal="true"
                aria-label={title}
                tabIndex={-1}
                className={`min-w-[340px] max-w-full bg-[#f3e6c8] px-10 py-7 text-center shadow-[5px_6px_0_rgba(44,35,32,.45)] outline-none ${SKETCH}`}
            >
                <h2 className="mb-4 text-4xl font-bold">{title}</h2>
                {children}
            </div>
        </div>
    );
}

export function CardDialog({ ids, onPick }: { ids: readonly CardId[]; onPick: (i: number) => void }) {
    const t = useTranslations("NightWatch");
    return (
        <Dialog title={t("pickTitle")}>
            <div className="flex flex-wrap justify-center gap-5">
                {ids.map((id, i) => (
                    <button key={id} type="button" onClick={() => onPick(i)} className={`flex min-h-[220px] w-[205px] cursor-pointer flex-col items-center gap-3 bg-[#fff6e0] px-3.5 py-4 transition-transform hover:-translate-y-1.5 hover:bg-[#ffe9b8] ${SKETCH}`}>
                        <span className="grid size-8 place-items-center rounded-full border-2 border-[#2c2320]">{i + 1}</span>
                        <strong className="text-3xl">{t(`cards.${id}.name`)}</strong>
                        <span className="text-lg leading-snug">{t(`cards.${id}.text`)}</span>
                    </button>
                ))}
            </div>
        </Dialog>
    );
}

export function PauseDialog({ muted, sensitivity, onSensitivity, onMute, onResume, onRestart, onExit }: {
    muted: boolean; sensitivity: number;
    onSensitivity: (v: number) => void; onMute: () => void; onResume: () => void; onRestart: () => void; onExit: () => void;
}) {
    const t = useTranslations("NightWatch");
    return (
        <Dialog title={t("paused")}>
            <label className="mb-5 flex items-center justify-center gap-3 text-xl">
                {t("sensitivity")}
                <input type="range" {...SENSITIVITY} value={sensitivity} onChange={(e) => onSensitivity(Number(e.target.value))} className="accent-[#b8372a]" />
            </label>
            <button type="button" onClick={onResume} className={MAIN_BUTTON}>{t("resume")}</button>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button type="button" onClick={onMute} className={BUTTON}>{t(muted ? "soundOff" : "soundOn")}</button>
                <button type="button" onClick={onRestart} className={BUTTON}>{t("restart")}</button>
                <button type="button" onClick={onExit} className={BUTTON}>{t("exit")}</button>
            </div>
        </Dialog>
    );
}

export function ResultDialog({ result: r, best, onRestart, onExit }: { result: Result; best: number; onRestart: () => void; onExit: () => void }) {
    const t = useTranslations("NightWatch");
    const rows = [
        [t("result.score"), r.score],
        [t("result.best"), Math.max(best, r.score)],
        [t("result.kills"), r.kills],
        [t("result.time"), `${Math.floor(r.time / 60)}:${String(Math.floor(r.time % 60)).padStart(2, "0")}`],
        [t("result.accuracy"), `${Math.round(r.accuracy * 100)}%`],
        [t("result.walls"), `${r.walls} / 12`],
    ];
    return (
        <Dialog title={t(r.win ? "result.win" : "result.lose")}>
            <p className="mb-4 text-xl">{r.win ? t("result.winText") : t("result.loseText", { n: r.night })}</p>
            <dl className="mb-6 grid grid-cols-[auto_auto] justify-center gap-x-7 gap-y-1 text-left text-xl">
                {rows.map(([k, v]) => <div key={k} className="contents"><dt>{k}</dt><dd className="text-right font-bold">{v}</dd></div>)}
            </dl>
            <div className="flex justify-center gap-3">
                <button type="button" onClick={onRestart} className={MAIN_BUTTON}>{t("again")}</button>
                <button type="button" onClick={onExit} className={BUTTON}>{t("exit")}</button>
            </div>
        </Dialog>
    );
}
