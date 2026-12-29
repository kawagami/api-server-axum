import { useEffect, useState } from "react";
import { Check, Eye, EyeOff } from "lucide-react";
import { updateSetting } from "./actions";
import { callAction } from "@/libs/api-error";
import type { Setting, SettingsResponse, SettingValue } from "@/types";
import { BOOLEAN_OPTIONS, FIELD_CONFIGS, CATEGORY_LABELS } from "./field-config";
import { cn } from "@/libs/cn";
import { ADMIN_INPUT } from "@/libs/input-styles";
import PendingButton from "@/components/pending-button";

const inputClass = cn(ADMIN_INPUT, "text-sm");

/** 表單欄位一律以字串編輯；送出時依欄位型別轉回後端要的型別 */
function toSettingValue(key: string, draft: string): SettingValue {
    const kind = FIELD_CONFIGS[key]?.kind;
    if (kind === "number") return Number(draft);
    if (kind === "boolean") return draft === "true";
    return draft;
}

/** 分類區塊的 id，給 settings-view 的目錄捲過去用 */
export const sectionId = (category: string) => `settings-${category}`;

const settingLabel = (setting: Setting) => FIELD_CONFIGS[setting.key]?.label ?? setting.description;

export default function SettingsClient({
    initialSettings,
    onDirtyChange,
}: {
    initialSettings: SettingsResponse;
    /** 未儲存欄位的名稱有變動時呼叫（傳進來的函式要穩定，例如 setState） */
    onDirtyChange: (labels: string[]) => void;
}) {
    const initialValues = Object.fromEntries(
        Object.values(initialSettings).flat().map(s => [s.key, String(s.value)])
    );
    // description / category 不會在 client 端變動,結構直接讀 initialSettings;只有 value 進 state
    const [values, setValues] = useState<Record<string, string>>(initialValues);
    const [drafts, setDrafts] = useState<Record<string, string>>(initialValues);
    const [saving, setSaving] = useState<Record<string, boolean>>({});
    const [saved, setSaved] = useState<Record<string, boolean>>({});
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [revealed, setRevealed] = useState<Record<string, boolean>>({});

    const isDirty = (key: string) => (drafts[key] ?? "") !== (values[key] ?? "");
    const dirtyLabels = JSON.stringify(Object.values(initialSettings).flat().filter(s => isDirty(s.key)).map(settingLabel));
    useEffect(() => {
        onDirtyChange(JSON.parse(dirtyLabels));
    }, [dirtyLabels, onDirtyChange]);

    const handleSave = async (key: string) => {
        const config = FIELD_CONFIGS[key];
        const draft = drafts[key] ?? "";
        if (config?.kind === "number") {
            if (!/^\d+$/.test(draft)) {
                setErrors(prev => ({ ...prev, [key]: "必須是整數" }));
                return;
            }
            if (config.min !== undefined && Number(draft) < config.min) {
                setErrors(prev => ({ ...prev, [key]: `最小值為 ${config.min}` }));
                return;
            }
            if (config.max !== undefined && Number(draft) > config.max) {
                setErrors(prev => ({ ...prev, [key]: `最大值為 ${config.max}` }));
                return;
            }
        }
        setSaving(prev => ({ ...prev, [key]: true }));
        setErrors(prev => ({ ...prev, [key]: "" }));
        try {
            const res = await callAction(() => updateSetting(key, toSettingValue(key, draft)));
            if (!res.ok) {
                setErrors(prev => ({ ...prev, [key]: res.message ?? "儲存失敗，請稍後再試" }));
                return;
            }
            const updated = String(res.data.value);
            setValues(prev => ({ ...prev, [key]: updated }));
            setDrafts(prev => ({ ...prev, [key]: updated }));
            setSaved(prev => ({ ...prev, [key]: true }));
            setTimeout(() => setSaved(prev => ({ ...prev, [key]: false })), 2000);
        } finally {
            setSaving(prev => ({ ...prev, [key]: false }));
        }
    };

    const renderInput = (setting: Setting) => {
        const config = FIELD_CONFIGS[setting.key];
        const id = `setting-${setting.key}`;
        const draft = drafts[setting.key] ?? "";
        const onChange = (value: string) =>
            setDrafts(prev => ({ ...prev, [setting.key]: value }));

        if (config?.kind === "enum" || config?.kind === "boolean") {
            const options = config.kind === "enum" ? config.options : BOOLEAN_OPTIONS;
            return (
                <select
                    id={id}
                    value={draft}
                    onChange={e => onChange(e.target.value)}
                    className={`${inputClass} flex-1 min-w-0`}
                >
                    {/* 現值不在選項中時保留顯示,避免 select 靜默換值 */}
                    {!options.some(opt => opt.value === draft) && (
                        <option value={draft}>{draft || "(空值)"}</option>
                    )}
                    {options.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                </select>
            );
        }

        if (config?.kind === "number") {
            return (
                <input
                    id={id}
                    type="number"
                    min={config.min}
                    max={config.max}
                    value={draft}
                    onChange={e => onChange(e.target.value)}
                    className={`${inputClass} flex-1 min-w-0`}
                    placeholder={setting.description}
                />
            );
        }

        if (config?.kind === "secret") {
            const shown = revealed[setting.key];
            return (
                <div className="relative flex-1 min-w-0">
                    <input
                        id={id}
                        type={shown ? "text" : "password"}
                        autoComplete="new-password"
                        value={draft}
                        onChange={e => onChange(e.target.value)}
                        className={`${inputClass} w-full pr-10`}
                        placeholder={setting.description}
                    />
                    <button
                        type="button"
                        onClick={() => setRevealed(prev => ({ ...prev, [setting.key]: !shown }))}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-sm text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300 transition-colors"
                        aria-label={shown ? "隱藏內容" : "顯示內容"}
                        aria-pressed={!!shown}
                    >
                        {shown ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                </div>
            );
        }

        return (
            <input
                id={id}
                type="text"
                value={draft}
                onChange={e => onChange(e.target.value)}
                className={`${inputClass} flex-1 min-w-0`}
                placeholder={setting.description}
            />
        );
    };

    const renderSetting = (setting: Setting) => {
        const dirty = isDirty(setting.key);
        return (
            <div
                key={setting.key}
                className={`bg-white dark:bg-neutral-900 border rounded-lg p-4 ${dirty
                    ? "border-amber-400 dark:border-amber-600"
                    : "border-neutral-200 dark:border-neutral-700"}`}
            >
                <label htmlFor={`setting-${setting.key}`} className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    {settingLabel(setting)}
                    <span className="ml-2 text-xs text-neutral-500 dark:text-neutral-400 font-mono">{setting.key}</span>
                </label>
                <div className="flex gap-2 mt-2">
                    {renderInput(setting)}
                    <PendingButton
                        onClick={() => handleSave(setting.key)}
                        pending={!!saving[setting.key]}
                        pendingLabel="儲存中…"
                        disabled={!saving[setting.key] && !dirty}
                        className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-primary-700 hover:bg-primary-800 disabled:opacity-50 text-white rounded-lg transition-colors"
                    >
                        儲存
                    </PendingButton>
                </div>
                {dirty && !saving[setting.key] && (
                    <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">有未儲存的變更</p>
                )}
                {errors[setting.key] && (
                    <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">{errors[setting.key]}</p>
                )}
                {saved[setting.key] && (
                    <p role="status" className="mt-1 text-xs text-green-700 dark:text-green-400 flex items-center gap-1">
                        <Check size={12} /> 已儲存
                    </p>
                )}
            </div>
        );
    };

    return (
        <div className="space-y-8">
            {Object.entries(initialSettings).map(([category, items]) => (
                <section key={category} id={sectionId(category)} className="scroll-mt-4">
                    <h2 className="flex items-baseline gap-2 text-sm font-semibold text-neutral-900 dark:text-white mb-3">
                        {CATEGORY_LABELS[category] ?? category}
                        <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400 font-mono">{category}</span>
                    </h2>
                    <div className="space-y-3">{items.map(renderSetting)}</div>
                </section>
            ))}
        </div>
    );
}
