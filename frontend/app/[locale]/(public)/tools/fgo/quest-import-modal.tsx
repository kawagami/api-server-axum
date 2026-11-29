"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, Loader2, X } from "lucide-react";
import Modal from "@/components/modal";
import { cn } from "@/libs/cn";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import { fetchQuestEnemies, fetchWar, fetchWarIndex } from "./_atlas/client";
import type { BasicWar, RawWar, RawWarQuest } from "./_atlas/types";
import { questToWaves, type EnemyInput, type QuestInfo } from "./planner-model";

type Tab = "main" | "event";

function warLabel(w: BasicWar): string {
    const name = w.longName?.split("\n").filter(Boolean).join(" ") || w.name;
    return name && name !== "-" ? name : w.eventName;
}

export default function QuestImportModal({
    onImport,
    onClose,
}: {
    onImport: (waves: EnemyInput[][], quest: QuestInfo, field: number[]) => void;
    onClose: () => void;
}) {
    const t = useTranslations("FgoPlanner");
    const [wars, setWars] = useState<BasicWar[] | null>(null);
    const [tab, setTab] = useState<Tab>("main");
    const [query, setQuery] = useState("");
    const [war, setWar] = useState<RawWar | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<"load" | "noEnemy" | null>(null);

    useEffect(() => {
        let alive = true;
        fetchWarIndex()
            .then((list) => alive && setWars(list))
            .catch(() => alive && setError("load"));
        return () => {
            alive = false;
        };
    }, []);

    const shown = useMemo(() => {
        if (!wars) return [];
        const q = query.trim().toLowerCase();
        return wars
            .filter((w) => warLabel(w))
            .filter((w) => (tab === "main" ? w.flags.includes("mainScenario") : !w.flags.includes("mainScenario")))
            .filter((w) => !q || warLabel(w).toLowerCase().includes(q))
            // 主線照章節順序，活動新的在前
            .sort((a, b) => (tab === "main" ? a.id - b.id : b.id - a.id));
    }, [wars, tab, query]);

    const quests = useMemo(
        () => war?.spots.flatMap((s) => s.quests.filter((q) => q.afterClear === "repeatLast")) ?? [],
        [war],
    );

    const openWar = (id: number) => {
        setBusy(true);
        setError(null);
        fetchWar(id)
            .then(setWar)
            .catch(() => setError("load"))
            .finally(() => setBusy(false));
    };

    const pickQuest = (q: RawWarQuest) => {
        // 周回的是最後一個 phase（repeatLast）
        const phase = Math.max(...q.phases);
        setBusy(true);
        setError(null);
        fetchQuestEnemies(q.id, phase)
            .then((res) => {
                if (!res) {
                    setError("noEnemy");
                    return;
                }
                const { waves, truncated } = questToWaves(res.quest);
                if (waves.length === 0) {
                    setError("noEnemy");
                    return;
                }
                // 名稱用台服的（日服退路時 res.quest.name 是日文）
                onImport(waves, { id: q.id, phase, name: q.name, region: res.region, truncated }, res.field);
            })
            .catch(() => setError("load"))
            .finally(() => setBusy(false));
    };

    const chip = (active: boolean) =>
        cn(
            "rounded-full border px-3 py-0.5 text-sm transition-colors",
            active ? "border-primary-600 bg-primary-600 text-white" : "border-neutral-300 text-neutral-600 dark:border-neutral-600 dark:text-neutral-300",
        );
    const row = "flex w-full items-center justify-between gap-2 rounded px-2 py-2 text-left text-sm transition-colors hover:bg-primary-50 dark:hover:bg-primary-900/30";

    return (
        <Modal label={t("importTitle")} onClose={onClose} size="lg" surface="public" className="flex max-h-[85svh] flex-col gap-3 p-4 sm:p-6">
            <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1 text-lg font-semibold">
                    {war && (
                        <button type="button" onClick={() => setWar(null)} aria-label={t("back")} className="rounded p-1 hover:bg-neutral-100 dark:hover:bg-neutral-700">
                            <ChevronLeft size={18} />
                        </button>
                    )}
                    {war ? war.longName.split("\n").join(" ") || war.name : t("importTitle")}
                </h2>
                <button type="button" onClick={onClose} aria-label={t("close")} className="rounded p-1 hover:bg-neutral-100 dark:hover:bg-neutral-700">
                    <X size={18} />
                </button>
            </div>

            {error && (
                <p role="alert" className="rounded bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">
                    {error === "load" ? t("loadFailed") : t("noEnemyData")}
                </p>
            )}

            {!war && (
                <>
                    <div className="flex gap-2">
                        <button type="button" className={chip(tab === "main")} onClick={() => setTab("main")}>
                            {t("mainStory")}
                        </button>
                        <button type="button" className={chip(tab === "event")} onClick={() => setTab("event")}>
                            {t("events")}
                        </button>
                    </div>
                    <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={t("searchWar")}
                        aria-label={t("searchWar")}
                        className={cn(PUBLIC_INPUT, "w-full")}
                    />
                </>
            )}

            <div className="min-h-40 overflow-y-auto">
                {busy || (!wars && !error) ? (
                    <div className="flex justify-center py-10">
                        <Loader2 className="animate-spin text-primary-600" aria-label={t("loading")} />
                    </div>
                ) : war ? (
                    quests.length === 0 ? (
                        <p className="py-10 text-center text-sm text-neutral-500">{t("noFreeQuests")}</p>
                    ) : (
                        <ul className="flex flex-col">
                            {quests.map((q) => (
                                <li key={q.id}>
                                    <button type="button" className={row} onClick={() => pickQuest(q)}>
                                        <span className="min-w-0">
                                            <span className="block truncate font-medium">{q.name}</span>
                                            {q.spotName && q.spotName !== q.name && <span className="block truncate text-xs text-neutral-500">{q.spotName}</span>}
                                        </span>
                                        <span className="shrink-0 text-xs tabular-nums text-neutral-500">{t("ap", { n: q.consume })}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )
                ) : (
                    <ul className="flex flex-col">
                        {shown.map((w) => (
                            <li key={w.id}>
                                <button type="button" className={row} onClick={() => openWar(w.id)}>
                                    <span className="truncate">{warLabel(w)}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </Modal>
    );
}
