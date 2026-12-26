import type { RefObject } from "react";
import { useTranslations } from "use-intl";
import { cn } from "@/libs/cn";
import type { HudState } from "../engine/session";
import { SKETCH } from "./styles";

interface Props {
    hud: HudState | null;
    cross: RefObject<HTMLDivElement | null>;
    marker: RefObject<HTMLSpanElement | null>;
    map: RefObject<HTMLCanvasElement | null>;
}

/** 遊戲中的資訊。準星、命中記號、小地圖由 session 每幀直接畫，這裡只給位置 */
export function Hud({ hud, cross, marker, map }: Props) {
    const t = useTranslations("NightWatch");
    const playing = hud?.phase === "day" || hud?.phase === "night";
    return (
        <div
            className={cn(
                "pointer-events-none absolute inset-0 text-lg font-bold",
                hud?.dark
                    ? "text-[#fbeecb] [text-shadow:0_0_4px_#14162c,0_0_4px_#14162c,0_2px_3px_#14162c]"
                    : "[text-shadow:0_0_5px_#f3e6c8,0_0_5px_#f3e6c8,0_0_2px_#f3e6c8]",
            )}
        >
            <canvas ref={map} width={170} height={170} aria-hidden="true" className="absolute right-5 top-4" />
            <div ref={cross} aria-hidden="true" className="absolute left-1/2 top-1/2 opacity-0 [--gap:13px]">
                {["left-[-1px] top-[calc(-8px-var(--gap))] h-2 w-0.5", "left-[-1px] top-[var(--gap)] h-2 w-0.5", "left-[calc(-8px-var(--gap))] top-[-1px] h-0.5 w-2", "left-[var(--gap)] top-[-1px] h-0.5 w-2"].map((c) => (
                    <i key={c} className={`absolute bg-[#fff8e6] shadow-[0_0_0_1.5px_#2c2320] ${c}`} />
                ))}
                <span ref={marker} className="absolute left-[-15px] top-[-23px] w-[30px] text-center font-sans text-[34px] leading-[46px] opacity-0">×</span>
            </div>
            {hud && (
                <>
                    <p className="absolute inset-x-0 top-5 text-center text-2xl">
                        {hud.phase === "day" && t("dayLeft", { n: hud.dayLeft })}
                        {hud.phase === "night" && t("nightLeft", { night: hud.night + 1, n: hud.enemies })}
                    </p>
                    {hud.boss !== null && (
                        <div className="absolute left-1/2 top-[46px] w-[min(560px,56vw)] -translate-x-1/2 text-center">
                            {t("speakers.boss")}
                            <Bar value={hud.boss} max={100} colors={["#c8402f", "#8f2a1f"]} />
                        </div>
                    )}
                    <p role="status" className={cn("absolute inset-x-0 top-[106px] text-center text-2xl", hud.dark ? "text-[#ff9a72]" : "text-[#b8372a]")}>
                        {hud.tip && t(`tips.${hud.tip}`, { n: hud.tipN })}
                    </p>
                    {hud.banner && (
                        <div className="absolute inset-x-0 top-[19%] text-center">
                            <p className="text-[clamp(44px,6vw,76px)] leading-tight tracking-widest">{t(`banners.${hud.banner}.title`)}</p>
                            <p className="text-2xl">{t(`banners.${hud.banner}.text`)}</p>
                        </div>
                    )}
                    <p className="absolute inset-x-0 top-[61%] text-center text-2xl">{playing && hud.prompt && t(`prompts.${hud.prompt}`, { n: hud.promptN })}</p>
                    {hud.say && !hud.result && (
                        <p className={`absolute bottom-[150px] left-1/2 w-max max-w-[70vw] -translate-x-1/2 bg-[#f3e6c8] px-5 py-2 text-xl font-normal text-[#2c2320] [text-shadow:none] ${SKETCH}`}>
                            <b className="mr-3 text-[#b8372a]">{t(hud.say === "bossIn" ? "speakers.boss" : "speakers.elder")}</b>
                            {t(`lines.${hud.say}`)}
                        </p>
                    )}
                    <div className="absolute bottom-6 left-6 w-[290px]">
                        <Label name={t("fire")} value={hud.fire} />
                        <Bar value={hud.fire} max={hud.fireMax} colors={["#f08a35", "#c8602a"]} />
                        <Label name={t("hp")} value={hud.hp} />
                        <Bar value={hud.hp} max={hud.hpMax} colors={["#c8402f", "#96301f"]} />
                    </div>
                    <dl className="absolute bottom-6 right-6 grid grid-cols-[auto_auto] items-baseline gap-x-4 text-right text-xl">
                        <dt>{t("rifle")}</dt>
                        <dd className="min-w-[3em] text-2xl">{hud.reloading ? t("reloading") : `${hud.ammo} / ${hud.reserve}`}</dd>
                        <dt>{t("bombs")}</dt>
                        <dd className="text-2xl">{hud.bombs}</dd>
                        <dt>{t("scrap")}</dt>
                        <dd className="text-2xl">{hud.scrap}</dd>
                    </dl>
                </>
            )}
        </div>
    );
}

function Label({ name, value }: { name: string; value: number }) {
    return <div className="flex justify-between"><span>{name}</span><span>{value}</span></div>;
}
function Bar({ value, max, colors: [a, b] }: { value: number; max: number; colors: [string, string] }) {
    return (
        <div className="mb-2 mt-0.5 h-[17px] overflow-hidden rounded border-[2.5px] border-[#2c2320] bg-[#f3e6c8]/75">
            <div
                className="h-full origin-left"
                style={{ transform: `scaleX(${Math.max(0, value) / max})`, background: `repeating-linear-gradient(115deg, ${a} 0 7px, ${b} 7px 9px)` }}
            />
        </div>
    );
}
