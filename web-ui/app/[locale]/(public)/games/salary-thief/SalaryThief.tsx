import { lazy, Suspense, useMemo, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "use-intl";
import { Banknote } from "lucide-react";
import Image from "@/runtime/image";
import PageShell from "@/components/page-shell";
import PageTitle from "@/components/page-title";
import { formatInt } from "@/libs/format-number";
import cover from "./cover.webp";
import { parseDare } from "./link";
import { loadRecord } from "./record";

// 遊戲本體按下開始才下載
const loadStage = () => import("./ui/Stage");
const Stage = lazy(loadStage);

const onHashChange = (changed: () => void) => {
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
};
const noop = () => () => {};
const RULES = ["hold", "combo", "close", "fake"] as const;

export default function SalaryThief() {
    const t = useTranslations("SalaryThief");
    const locale = useLocale();
    const [playing, setPlaying] = useState(false);
    // 預先產生的 HTML 不知道網址後半與本機紀錄，先當作沒有
    const hash = useSyncExternalStore(onHashChange, () => location.hash, () => "");
    const best = useSyncExternalStore(noop, () => loadRecord().best, () => 0);
    const dare = useMemo(() => parseDare(hash), [hash]);
    const money = (n: number) => `NT$${formatInt(n, locale)}`;

    return (
        <PageShell className="flex flex-col gap-6">
            <PageTitle title={t("title")} description={t("subtitle")} />
            {dare && (
                <p className="rounded-xl bg-amber-300 px-5 py-3 text-lg font-bold text-neutral-900">{t("dared", { money: money(dare.score) })}</p>
            )}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <button
                    type="button"
                    onPointerEnter={() => { void loadStage().catch(() => {}); }}
                    onClick={() => setPlaying(true)}
                    className="flex items-center gap-2 rounded-lg bg-primary-700 px-6 py-3 text-lg font-semibold text-white transition-colors hover:bg-primary-800"
                >
                    <Banknote size={20} aria-hidden="true" />
                    {t("start")}
                </button>
                {best > 0 && <p className="text-neutral-600 dark:text-neutral-300">{t("best", { money: money(best) })}</p>}
            </div>
            <Image src={cover} alt={t("coverAlt")} width={1200} height={630} loading="eager" className="w-full rounded-xl shadow-md" />
            <section>
                <h2 className="mb-3 text-lg font-semibold text-neutral-800 dark:text-neutral-100">{t("rulesTitle")}</h2>
                <ul className="list-disc space-y-2 pl-5 leading-relaxed text-neutral-700 dark:text-neutral-200">
                    {RULES.map((k) => <li key={k}>{t(`rules.${k}`)}</li>)}
                </ul>
            </section>
            {playing && (
                <Suspense fallback={<p role="status" className="fixed inset-0 z-100 grid place-items-center bg-neutral-900 text-lg text-white">{t("loading")}</p>}>
                    <Stage dare={dare} onExit={() => setPlaying(false)} />
                </Suspense>
            )}
        </PageShell>
    );
}
