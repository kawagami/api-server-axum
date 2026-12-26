import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";
import { Flame } from "lucide-react";
import Image from "@/runtime/image";
import PageShell from "@/components/page-shell";
import PageTitle from "@/components/page-title";
import cover from "./cover.webp";
import { loadRecord } from "./record";

// 3D 引擎壓縮後約 170 KB，按下開始才下載
const loadStage = () => import("./ui/Stage");
const Stage = lazy(loadStage);

// 平板接了滑鼠也算可以玩，所以看「有沒有」精準指標，不看主要的那個
const POINTER = "(any-pointer: fine)";
const onPointerChange = (changed: () => void) => {
    const query = matchMedia(POINTER);
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
};
const noop = () => () => {};

const KEYS = ["move", "melee", "shoot", "roll", "bomb", "build", "night", "reload", "pause"] as const;

export default function NightWatch() {
    const t = useTranslations("NightWatch");
    const [playing, setPlaying] = useState(false);
    const [failed, setFailed] = useState(false);
    // 預先產生的 HTML 不知道裝置，先當作可以玩、沒有紀錄
    const playable = useSyncExternalStore(onPointerChange, () => matchMedia(POINTER).matches, () => true);
    const best = useSyncExternalStore(noop, () => loadRecord().best, () => 0);

    return (
        <PageShell className="flex flex-col gap-6">
            <PageTitle title={t("title")} description={t("subtitle")} />
            <Image src={cover} alt={t("coverAlt")} width={1120} height={630} className="w-full rounded-xl shadow-md" />
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                {playable ? (
                    <button
                        type="button"
                        onPointerEnter={() => { void loadStage().catch(() => {}); }}
                        onClick={() => { setFailed(false); setPlaying(true); }}
                        className="flex items-center gap-2 rounded-lg bg-primary-700 px-6 py-3 text-lg font-semibold text-white transition-colors hover:bg-primary-800"
                    >
                        <Flame size={20} aria-hidden="true" />
                        {t("start")}
                    </button>
                ) : (
                    <p className="rounded-lg bg-primary-100 px-4 py-3 font-medium text-primary-900 dark:bg-primary-900 dark:text-primary-100">{t("desktopOnly")}</p>
                )}
                {best > 0 && <p className="text-neutral-600 dark:text-neutral-300">{t("best", { score: best })}</p>}
            </div>
            {failed && <p role="alert" className="text-red-700 dark:text-red-300">{t("unsupported")}</p>}
            <p className="leading-relaxed text-neutral-700 dark:text-neutral-200">{t("intro")}</p>
            <section>
                <h2 className="mb-3 text-lg font-semibold text-neutral-800 dark:text-neutral-100">{t("controls")}</h2>
                <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-5 gap-y-2 text-neutral-700 dark:text-neutral-200">
                    {KEYS.map((k) => (
                        <div key={k} className="contents">
                            <dt className="font-semibold">{t(`keys.${k}.key`)}</dt>
                            <dd>{t(`keys.${k}.does`)}</dd>
                        </div>
                    ))}
                </dl>
            </section>
            {playing && (
                <Suspense fallback={<p role="status" className="fixed inset-0 z-[100] grid place-items-center bg-neutral-900 text-lg text-white">{t("loading")}</p>}>
                    <Stage
                        onExit={() => setPlaying(false)}
                        onUnsupported={() => { setPlaying(false); setFailed(true); }}
                    />
                </Suspense>
            )}
        </PageShell>
    );
}
