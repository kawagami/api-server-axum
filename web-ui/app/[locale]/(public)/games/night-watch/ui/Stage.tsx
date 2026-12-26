import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "use-intl";
import { isAudioMuted } from "@/libs/audio";
import { Session, type HudState } from "../engine/session";
import { loadRecord, saveRecord } from "../record";
import { CardDialog, PauseDialog, ResultDialog } from "./Dialogs";
import { Hud } from "./Hud";

/** 標楷體只有部分電腦有，沒有就退回襯線字；日文、英文各用自己的，免得一行裡混兩種字 */
const FONT = "font-serif [&:lang(zh)]:[font-family:'DFKai-SB','BiauKai','Kaiti_TC','KaiTi',serif]";

/** 全螢幕的遊戲畫面。掛在 body 上，蓋住網站的頂欄 */
export default function Stage({ onExit, onUnsupported }: { onExit: () => void; onUnsupported: () => void }) {
    const t = useTranslations("NightWatch");
    const canvas = useRef<HTMLCanvasElement>(null);
    const cross = useRef<HTMLDivElement>(null);
    const marker = useRef<HTMLSpanElement>(null);
    const map = useRef<HTMLCanvasElement>(null);
    const session = useRef<Session | null>(null);
    const fail = useRef(onUnsupported);
    const [hud, setHud] = useState<HudState | null>(null);
    const [record, setRecord] = useState(loadRecord);
    const [muted, setMuted] = useState(isAudioMuted);

    useEffect(() => {
        let s: Session;
        try {
            s = new Session(canvas.current!, { cross: cross.current!, marker: marker.current!, map: map.current! }, (next) => {
                setHud(next);
                const score = next.result?.score ?? 0;
                if (score > loadRecord().best) setRecord(saveRecord({ best: score }));
            });
        } catch (e) {
            console.error(e);
            fail.current();
            return;
        }
        session.current = s;
        s.sensitivity = loadRecord().sensitivity;
        s.start();
        const { overflow } = document.body.style;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = overflow;
            session.current = null;
            s.dispose();
        };
    }, []);

    const restart = () => session.current?.start();
    return createPortal(
        <div className={`fixed inset-0 z-[100] select-none bg-[#d9c39a] text-[#2c2320] ${FONT}`}>
            <canvas ref={canvas} aria-label={t("title")} className="absolute inset-0 h-full w-full" />
            <Hud hud={hud} cross={cross} marker={marker} map={map} />
            {hud?.cards && <CardDialog ids={hud.cards} onPick={(i) => session.current?.pick(i)} />}
            {hud?.paused && (
                <PauseDialog
                    muted={muted}
                    sensitivity={record.sensitivity}
                    onSensitivity={(v) => {
                        setRecord(saveRecord({ sensitivity: v }));
                        if (session.current) session.current.sensitivity = v;
                    }}
                    onMute={() => { if (session.current) setMuted(session.current.toggleMute()); }}
                    onResume={() => session.current?.setPaused(false)}
                    onRestart={restart}
                    onExit={onExit}
                />
            )}
            {hud?.result && <ResultDialog result={hud.result} best={record.best} onRestart={restart} onExit={onExit} />}
        </div>,
        document.body,
    );
}
