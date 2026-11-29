"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, X } from "lucide-react";
import Modal from "@/components/modal";
import { cn } from "@/libs/cn";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import AtlasImg from "./atlas-img";
import JpBadge from "./jp-badge";
import { CLASS_LABEL, ENEMY_CLASSES } from "./planner-model";

export interface PickerItem {
    id: number;
    collectionNo: number;
    name: string;
    face: string;
    rarity: number;
    className?: string;
    /** 台服還沒實裝（日服資料） */
    jpOnly?: true;
}

/** 「包含日服未實裝」是每個瀏覽者自己的偏好，記在 localStorage（讀寫失敗就當沒開） */
const INCLUDE_JP_KEY = "fgo-planner:include-jp";

function readIncludeJp(): boolean {
    try {
        return localStorage.getItem(INCLUDE_JP_KEY) === "1";
    } catch {
        return false;
    }
}

/** 一次最多畫幾筆；禮裝有兩千多張，全畫會卡 */
const LIMIT = 120;

export default function PickerModal({
    title,
    load,
    withClassFilter,
    onPick,
    onClose,
}: {
    title: string;
    load: (includeJp: boolean) => Promise<PickerItem[]>;
    withClassFilter: boolean;
    onPick: (id: number) => void;
    onClose: () => void;
}) {
    const t = useTranslations("FgoPlanner");
    const [items, setItems] = useState<PickerItem[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [query, setQuery] = useState("");
    const [cls, setCls] = useState<string | null>(null);
    const [rarity, setRarity] = useState<number | null>(null);
    const [includeJp, setIncludeJp] = useState(readIncludeJp);

    const toggleJp = (on: boolean) => {
        setIncludeJp(on);
        setItems(null);
        try {
            localStorage.setItem(INCLUDE_JP_KEY, on ? "1" : "0");
        } catch {
            // 私密瀏覽等：只是不記住
        }
    };

    useEffect(() => {
        let alive = true;
        load(includeJp)
            .then((list) => alive && setItems([...list].sort((a, b) => b.collectionNo - a.collectionNo)))
            .catch(() => alive && setFailed(true));
        return () => {
            alive = false;
        };
    }, [load, includeJp, attempt]);

    const filtered = useMemo(() => {
        if (!items) return [];
        const q = query.trim().toLowerCase();
        return items.filter(
            (it) =>
                (!q || it.name.toLowerCase().includes(q)) &&
                (cls === null || it.className === cls) &&
                (rarity === null || it.rarity === rarity),
        );
    }, [items, query, cls, rarity]);

    const chip = (active: boolean) =>
        cn(
            "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
            active
                ? "border-primary-600 bg-primary-600 text-white"
                : "border-neutral-300 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-700",
        );

    return (
        <Modal label={title} onClose={onClose} size="xl" surface="public" className="flex max-h-[85svh] flex-col gap-3 p-4 sm:p-6">
            <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{title}</h2>
                <button type="button" onClick={onClose} aria-label={t("close")} className="rounded p-1 hover:bg-neutral-100 dark:hover:bg-neutral-700">
                    <X size={18} />
                </button>
            </div>
            <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("search")}
                aria-label={t("search")}
                className={cn(PUBLIC_INPUT, "w-full")}
            />
            <label className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300">
                <input type="checkbox" checked={includeJp} onChange={(e) => toggleJp(e.target.checked)} className="accent-primary-600" />
                {t("includeJp")}
            </label>
            {/* 職階一排、星數一排，各自有「全部」；allClasses 三語都是通用的「全部」，兩排共用 */}
            {withClassFilter && (
                <div className="flex flex-wrap gap-1.5">
                    <button type="button" className={chip(cls === null)} onClick={() => setCls(null)}>
                        {t("allClasses")}
                    </button>
                    {ENEMY_CLASSES.map((c) => (
                        <button key={c} type="button" className={chip(cls === c)} onClick={() => setCls(cls === c ? null : c)}>
                            {CLASS_LABEL[c]}
                        </button>
                    ))}
                </div>
            )}
            <div className="flex flex-wrap gap-1.5">
                <button type="button" className={chip(rarity === null)} onClick={() => setRarity(null)}>
                    {t("allClasses")}
                </button>
                {[5, 4, 3, 2, 1].map((r) => (
                    <button key={r} type="button" className={chip(rarity === r)} onClick={() => setRarity(rarity === r ? null : r)}>
                        {t("rarity", { n: r })}
                    </button>
                ))}
            </div>
            <div className="min-h-40 overflow-y-auto">
                {failed ? (
                    <div className="flex flex-col items-center gap-2 py-10 text-sm text-red-600 dark:text-red-400">
                        {t("loadFailed")}
                        <button
                            type="button"
                            onClick={() => {
                                setFailed(false);
                                setAttempt((n) => n + 1);
                            }}
                            className="rounded border border-neutral-300 px-3 py-1 text-neutral-700 dark:border-neutral-600 dark:text-neutral-200"
                        >
                            {t("retry")}
                        </button>
                    </div>
                ) : !items ? (
                    <div className="flex justify-center py-10">
                        <Loader2 className="animate-spin text-primary-600" aria-label={t("loading")} />
                    </div>
                ) : filtered.length === 0 ? (
                    <p className="py-10 text-center text-sm text-neutral-500">{t("noResult")}</p>
                ) : (
                    <>
                        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                            {filtered.slice(0, LIMIT).map((it) => (
                                <li key={it.id}>
                                    <button
                                        type="button"
                                        onClick={() => onPick(it.id)}
                                        className="flex w-full flex-col items-center gap-1 rounded-lg p-1.5 text-center transition-colors hover:bg-primary-50 dark:hover:bg-primary-900/30"
                                    >
                                        <AtlasImg src={it.face} size={56} />
                                        <span className="line-clamp-2 text-xs leading-tight">{it.name}</span>
                                        {it.jpOnly && <JpBadge />}
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {filtered.length > LIMIT && (
                            <p className="py-3 text-center text-xs text-neutral-500">{t("more", { count: filtered.length - LIMIT })}</p>
                        )}
                    </>
                )}
            </div>
        </Modal>
    );
}
