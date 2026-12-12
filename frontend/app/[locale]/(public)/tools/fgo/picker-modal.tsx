"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, X } from "lucide-react";
import Modal from "@/components/modal";
import ScrollFade from "@/components/scroll-fade";
import { cn } from "@/libs/cn";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import AtlasImg from "./atlas-img";
import JpBadge from "./jp-badge";
import { CLASS_LABEL, ENEMY_CLASSES } from "./planner-model";
import { EQUIP_KINDS, type EquipKind, type EquipTag } from "./_atlas/equip-tags";

export interface PickerItem {
    id: number;
    collectionNo: number;
    name: string;
    face: string;
    rarity: number;
    className?: string;
    /** 台服還沒實裝（日服資料） */
    jpOnly?: true;
    /** 禮裝類型（羈絆、情人節…） */
    kind?: EquipKind;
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

/** 禮裝類型篩選也記住：周回時通常固定排除羈絆、情人節，設一次就好 */
const KINDS_KEY = "fgo-planner:ce-kinds";

function readKinds(): EquipKind[] {
    try {
        const raw: unknown = JSON.parse(localStorage.getItem(KINDS_KEY) ?? "[]");
        return Array.isArray(raw) ? EQUIP_KINDS.filter((k) => raw.includes(k)) : [];
    } catch {
        return [];
    }
}

/** 篩選籤一列：手機單行橫捲（`w-max` 撐出捲動寬度），sm 以上照常折行 */
const CHIP_ROW = "flex gap-1.5 max-sm:w-max sm:flex-wrap";

/** 一次最多畫幾筆；禮裝有兩千多張，全畫會卡 */
const LIMIT = 120;

/** 效果篩選（禮裝用）：標籤資料很大，第一次點效果籤才載入 */
export interface TagFilter {
    tags: readonly EquipTag[];
    load: (includeJp: boolean) => Promise<ReadonlyMap<number, readonly EquipTag[]>>;
}

export default function PickerModal({
    title,
    load,
    withClassFilter,
    tagFilter,
    kinds,
    onPick,
    onClose,
}: {
    title: string;
    load: (includeJp: boolean) => Promise<PickerItem[]>;
    withClassFilter: boolean;
    tagFilter?: TagFilter;
    /** 有給才顯示類型籤（禮裝用） */
    kinds?: readonly EquipKind[];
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
    // 類型籤可複選，條件是「任一符合」（例：常駐＋活動卡池）
    const [kindSel, setKindSel] = useState<EquipKind[]>(readKinds);
    const setKinds = (next: EquipKind[]) => {
        setKindSel(next);
        try {
            localStorage.setItem(KINDS_KEY, JSON.stringify(next));
        } catch {
            // 私密瀏覽等：只是不記住
        }
    };
    const wantKinds = !!kinds && kindSel.length > 0;
    // 效果籤可複選，條件是「全部都要有」（例：Buster ＋ 寶具威力）
    const [tags, setTags] = useState<EquipTag[]>([]);
    const [tagMap, setTagMap] = useState<{ jp: boolean; map: ReadonlyMap<number, readonly EquipTag[]> } | null>(null);
    const [tagFailed, setTagFailed] = useState(false);
    const [tagAttempt, setTagAttempt] = useState(0);
    const wantTags = !!tagFilter && tags.length > 0;
    const tagReady = tagMap !== null && tagMap.jp === includeJp;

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

    useEffect(() => {
        if (!wantTags || tagReady || !tagFilter) return;
        let alive = true;
        tagFilter
            .load(includeJp)
            .then((map) => alive && setTagMap({ jp: includeJp, map }))
            .catch(() => alive && setTagFailed(true));
        return () => {
            alive = false;
        };
    }, [wantTags, tagReady, tagFilter, includeJp, tagAttempt]);

    const toggleTag = (tag: EquipTag) => {
        setTagFailed(false);
        setTags((cur) => (cur.includes(tag) ? cur.filter((x) => x !== tag) : [...cur, tag]));
    };

    const filtered = useMemo(() => {
        if (!items) return [];
        const q = query.trim().toLowerCase();
        return items.filter(
            (it) =>
                (!q || it.name.toLowerCase().includes(q)) &&
                (cls === null || it.className === cls) &&
                (rarity === null || it.rarity === rarity) &&
                (!wantKinds || (it.kind !== undefined && kindSel.includes(it.kind))) &&
                (!wantTags || !tagMap || tags.every((tag) => tagMap.map.get(it.id)?.includes(tag))),
        );
    }, [items, query, cls, rarity, wantKinds, kindSel, wantTags, tagMap, tags]);

    const chip = (active: boolean) =>
        cn(
            "shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs transition-colors",
            active
                ? "border-primary-700 bg-primary-700 text-white"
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
            {/* 手機上每種篩選只佔一行、左右滑：以前職階就折成四排，從者清單只剩下半個螢幕（2026-12-12 巡檢） */}
            {withClassFilter && (
                <ScrollFade>
                <div className={CHIP_ROW}>
                    <button type="button" className={chip(cls === null)} onClick={() => setCls(null)}>
                        {t("allClasses")}
                    </button>
                    {ENEMY_CLASSES.map((c) => (
                        <button key={c} type="button" className={chip(cls === c)} onClick={() => setCls(cls === c ? null : c)}>
                            {CLASS_LABEL[c]}
                        </button>
                    ))}
                </div>
                </ScrollFade>
            )}
            <ScrollFade>
            <div className={CHIP_ROW}>
                <button type="button" className={chip(rarity === null)} onClick={() => setRarity(null)}>
                    {t("allClasses")}
                </button>
                {[5, 4, 3, 2, 1].map((r) => (
                    <button key={r} type="button" className={chip(rarity === r)} onClick={() => setRarity(rarity === r ? null : r)}>
                        {t("rarity", { n: r })}
                    </button>
                ))}
            </div>
            </ScrollFade>
            {kinds && (
                <ScrollFade>
                <div className={CHIP_ROW}>
                    <button type="button" className={chip(kindSel.length === 0)} onClick={() => setKinds([])}>
                        {t("allClasses")}
                    </button>
                    {kinds.map((k) => (
                        <button
                            key={k}
                            type="button"
                            aria-pressed={kindSel.includes(k)}
                            className={chip(kindSel.includes(k))}
                            onClick={() => setKinds(kindSel.includes(k) ? kindSel.filter((x) => x !== k) : [...kindSel, k])}
                        >
                            {t(`ceKind.${k}`)}
                        </button>
                    ))}
                </div>
                </ScrollFade>
            )}
            {tagFilter && (
                <div className="flex flex-col gap-1">
                    <ScrollFade>
                    <div className={CHIP_ROW}>
                        <button type="button" className={chip(tags.length === 0)} onClick={() => setTags([])}>
                            {t("allClasses")}
                        </button>
                        {tagFilter.tags.map((tag) => (
                            <button key={tag} type="button" aria-pressed={tags.includes(tag)} className={chip(tags.includes(tag))} onClick={() => toggleTag(tag)}>
                                {t(`ceTag.${tag}`)}
                            </button>
                        ))}
                    </div>
                    </ScrollFade>
                    {wantTags && <p className="text-xs text-neutral-500 dark:text-neutral-400">{t("ceTagHint")}</p>}
                </div>
            )}
            <div className="min-h-40 overflow-y-auto">
                {failed || (wantTags && tagFailed) ? (
                    <div className="flex flex-col items-center gap-2 py-10 text-sm text-red-600 dark:text-red-400">
                        {t("loadFailed")}
                        <button
                            type="button"
                            onClick={() => {
                                if (failed) {
                                    setFailed(false);
                                    setAttempt((n) => n + 1);
                                } else {
                                    setTagFailed(false);
                                    setTagAttempt((n) => n + 1);
                                }
                            }}
                            className="rounded border border-neutral-300 px-3 py-1 text-neutral-700 dark:border-neutral-600 dark:text-neutral-200"
                        >
                            {t("retry")}
                        </button>
                    </div>
                ) : !items || (wantTags && !tagReady) ? (
                    <div className="flex justify-center py-10">
                        <Loader2 className="animate-spin text-primary-700 dark:text-primary-400" aria-label={t("loading")} />
                    </div>
                ) : filtered.length === 0 ? (
                    <p className="py-10 text-center text-sm text-neutral-500 dark:text-neutral-400">{t("noResult")}</p>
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
                                        {/* 同名不同職階（泳裝版等）只看名字分不出來 */}
                                        {withClassFilter && it.className && (
                                            <span className="text-[10px] leading-none text-neutral-500 dark:text-neutral-400">{CLASS_LABEL[it.className] ?? it.className}</span>
                                        )}
                                        {it.jpOnly && <JpBadge />}
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {filtered.length > LIMIT && (
                            <p className="py-3 text-center text-xs text-neutral-500 dark:text-neutral-400">{t("more", { count: filtered.length - LIMIT })}</p>
                        )}
                    </>
                )}
            </div>
        </Modal>
    );
}
