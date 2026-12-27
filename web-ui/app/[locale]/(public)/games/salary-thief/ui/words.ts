import { useMemo } from "react";
import { useLocale, useTranslations } from "use-intl";
import { formatInt } from "@/libs/format-number";
import type { GameWords } from "../engine/hud";
import { DAY, type BossKind } from "../engine/rules";

/** 畫布不吃 CSS，字型自己列；日文放前面，免得漢字變成中文字形 */
const CJK = '"Microsoft JhengHei","PingFang TC","Noto Sans TC","Noto Sans CJK TC"';
const JA = '"Yu Gothic","Hiragino Sans","Noto Sans JP","Noto Sans CJK JP"';

/** 把這個語系的翻譯整理成畫布要的樣子 */
export function useGameWords(): GameWords {
    const t = useTranslations("SalaryThief");
    const locale = useLocale();
    return useMemo(() => {
        const levels = t.raw("levels") as GameWords["levels"];
        const bosses = t.raw("bosses") as GameWords["bosses"];
        const time = (slack: number) => {
            const m = Math.round((slack / DAY) * 540);
            return m < 60 ? t("minutes", { m }) : t("hours", { h: Math.floor(m / 60), m: m % 60 });
        };
        return {
            font: `${locale === "ja" ? `${JA},${CJK}` : `${CJK},${JA}`},sans-serif`,
            speechLang: t("speechLang"),
            scene: t.raw("scene") as GameWords["scene"],
            levels,
            bosses,
            titles: t.raw("titles") as string[],
            hold: t("hold"),
            // 手機沒有空白鍵
            holdKey: matchMedia("(any-pointer: fine)").matches ? t("holdKey") : "",
            letGo: t("letGo"),
            offWork: t("offWork"),
            closeCall: t("closeCall"),
            winSay: t("winSay"),
            resume: (times) => t("resume", { times }),
            money: (n) => `NT$${formatInt(n, locale)}`,
            card: {
                head: t("cardHead"),
                fate: (o) => (o.by ? t("cardFate", { cause: levels[o.level].dead[o.by.death] }) : t("cardSafe")),
                detail: (o) =>
                    o.by
                        ? t("cardCaught", { time: time(o.slack), by: bosses[o.by.kind as BossKind].by })
                        : t("cardWon", { time: time(o.slack), n: o.close }),
                name: t("title"),
                site: `${location.host}/games/salary-thief`,
            },
        };
    }, [t, locale]);
}
