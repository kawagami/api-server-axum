"use client";

import { useState } from "react";
import Modal from "@/components/modal";
import PendingButton from "@/components/pending-button";
import { ADMIN_INPUT } from "@/libs/input-styles";
import type { BlogTag } from "@/types";
import type { AdminTag } from "./tag-manager";

const FIELDS: { locale: keyof BlogTag["labels"]; label: string; placeholder: string }[] = [
    { locale: "zh-TW", label: "中文名稱", placeholder: "" },
    { locale: "en", label: "英文名稱", placeholder: "沒填就顯示中文名稱" },
    { locale: "ja", label: "日文名稱", placeholder: "沒填就顯示中文名稱" },
];

/**
 * 編輯標籤：代號、各語系名稱，以及併進另一個標籤。
 * 合併要另外按一次確認 —— 合併後兩個標籤的文章再也分不開。
 */
export default function TagEditModal({
    tag,
    tags,
    busy,
    onSave,
    onMerge,
    onClose,
}: {
    tag: AdminTag;
    tags: AdminTag[];
    busy: boolean;
    onSave: (next: BlogTag) => void;
    onMerge: (into: AdminTag) => void;
    onClose: () => void;
}) {
    const [slug, setSlug] = useState(tag.slug);
    const [labels, setLabels] = useState(tag.labels);
    const [mergeInto, setMergeInto] = useState("");

    const target = tags.find((t) => t.slug === mergeInto);
    const incomplete = !slug.trim() || !labels["zh-TW"]?.trim();

    return (
        <Modal label={`編輯標籤 ${tag.name}`} onClose={onClose} dismissible={!busy} size="md" className="p-6 max-h-[85vh] overflow-auto">
            <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100 mb-1">編輯標籤</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-4">
                「{tag.name}」用在 {tag.count} 篇文章，修改後全部一起更新。
            </p>

            <form
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                    e.preventDefault();
                    if (!busy && !incomplete) onSave({ slug: slug.trim(), labels });
                }}
            >
                {FIELDS.map(({ locale, label, placeholder }) => (
                    <label key={locale} className="flex flex-col gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                        {label}
                        <input
                            value={labels[locale] ?? ""}
                            onChange={(e) => setLabels({ ...labels, [locale]: e.target.value })}
                            maxLength={50}
                            placeholder={placeholder}
                            className={`${ADMIN_INPUT} w-full text-sm`}
                        />
                    </label>
                ))}
                <label className="flex flex-col gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                    代號（網址 ?tag= 用，小寫英文、數字與 -）
                    <input
                        value={slug}
                        onChange={(e) => setSlug(e.target.value)}
                        maxLength={50}
                        className={`${ADMIN_INPUT} w-full font-mono text-sm`}
                    />
                </label>
                {slug.trim() !== tag.slug && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                        改代號後，用舊代號「{tag.slug}」的網址會找不到文章。
                    </p>
                )}
                <div className="flex gap-2 mt-1">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={busy}
                        className="flex-1 px-4 py-2 rounded-lg bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-300 dark:hover:bg-neutral-600 disabled:opacity-50 transition-colors"
                    >
                        取消
                    </button>
                    <PendingButton
                        type="submit"
                        pending={busy}
                        disabled={!busy && incomplete}
                        className="flex-1 flex items-center justify-center gap-1 px-4 py-2 rounded-lg bg-primary-700 hover:bg-primary-800 text-white disabled:bg-neutral-500 disabled:cursor-not-allowed transition-colors"
                    >
                        儲存
                    </PendingButton>
                </div>
            </form>

            <div className="mt-6 border-t border-neutral-200 dark:border-neutral-700 pt-4">
                <label htmlFor="tag-merge-into" className="block text-xs text-neutral-500 dark:text-neutral-400 mb-1">
                    併進另一個標籤
                </label>
                <div className="flex gap-2">
                    <select
                        id="tag-merge-into"
                        value={mergeInto}
                        onChange={(e) => setMergeInto(e.target.value)}
                        className={`${ADMIN_INPUT} min-w-0 flex-1 text-sm`}
                    >
                        <option value="">選擇標籤…</option>
                        {tags.filter((t) => t.slug !== tag.slug).map((t) => (
                            <option key={t.slug} value={t.slug}>{t.name}（{t.count}）</option>
                        ))}
                    </select>
                    <button
                        type="button"
                        onClick={() => target && onMerge(target)}
                        disabled={busy || !target}
                        className="px-4 py-2 rounded-lg text-sm bg-red-600 hover:bg-red-700 text-white disabled:bg-neutral-500 disabled:cursor-not-allowed transition-colors"
                    >
                        合併
                    </button>
                </div>
                {target && (
                    <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                        {tag.count} 篇文章會改掛「{target.name}」，「{tag.name}」與它的翻譯會消失，合併後無法分開。
                    </p>
                )}
            </div>
        </Modal>
    );
}
