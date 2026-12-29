import { useState } from "react";
import { useRouter } from "@/runtime/router";
import ConfirmDialog from "@/components/confirm-dialog";
import ReadOnlyFields from "@/components/admin/read-only-fields";
import { navigateWithProgress } from "@/components/navigation-progress";
import { useBeforeUnload } from "@/hooks/useBeforeUnload";
import { useLeaveGuard } from "@/hooks/useLeaveGuard";
import type { SiteThemeSetting, ThemeRotation } from "@/libs/site-theme";
import type { SettingsResponse } from "@/types";
import { CATEGORY_LABELS } from "./field-config";
import HomeFeaturesPicker from "./home-features-picker";
import SettingsClient, { sectionId } from "./settings-client";
import ThemePicker from "./theme-picker";

interface Props {
    readOnly: boolean;
    siteTheme: SiteThemeSetting;
    rotation: ThemeRotation;
    homeFeatures: string[];
    settings: SettingsResponse;
}

/** 一般設定的版面：分類目錄＋各區塊。未儲存的變更集中在這裡管，因為離開守門同時只能有一個（libs/leave-guard.ts） */
export default function SettingsView({ readOnly, siteTheme, rotation, homeFeatures, settings }: Props) {
    const router = useRouter();
    const [homeDirty, setHomeDirty] = useState(false);
    const [dirtyFields, setDirtyFields] = useState<string[]>([]);
    const [leaveTo, setLeaveTo] = useState<string | null>(null);
    const unsaved = [...(homeDirty ? ["首頁功能卡片"] : []), ...dirtyFields];
    useLeaveGuard(unsaved.length > 0, setLeaveTo);
    useBeforeUnload(unsaved.length > 0);

    const sections = [
        { id: "settings-site-theme", label: "網站風格" },
        { id: "settings-home-features", label: "首頁功能卡片" },
        ...Object.keys(settings).map(c => ({ id: sectionId(c), label: CATEGORY_LABELS[c] ?? c })),
    ];

    return (
        <div className="flex flex-col gap-6 xl:flex-row-reverse xl:justify-end xl:gap-10">
            <nav aria-label="設定分類" className="flex flex-wrap gap-1 self-start xl:sticky xl:top-4 xl:w-44 xl:flex-col">
                {sections.map(({ id, label }) => (
                    <button
                        key={id}
                        type="button"
                        onClick={() => document.getElementById(id)?.scrollIntoView()}
                        className="rounded-lg px-3 py-1.5 text-left text-sm text-neutral-600 dark:text-neutral-400 bg-neutral-100 dark:bg-neutral-800 xl:bg-transparent xl:dark:bg-transparent hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
                    >
                        {label}
                    </button>
                ))}
            </nav>

            <div className="flex w-full min-w-0 max-w-2xl flex-col gap-6">
                <ReadOnlyFields readOnly={readOnly}>
                    <div id="settings-site-theme" className="scroll-mt-4">
                        <ThemePicker initialSetting={siteTheme} initialRotation={rotation} />
                    </div>
                    <div id="settings-home-features" className="scroll-mt-4">
                        <HomeFeaturesPicker initialEnabled={homeFeatures} onDirtyChange={setHomeDirty} />
                    </div>
                    <SettingsClient initialSettings={settings} onDirtyChange={setDirtyFields} />
                </ReadOnlyFields>
            </div>

            {leaveTo && (
                <ConfirmDialog
                    title="離開設定頁？"
                    confirmLabel="離開"
                    onConfirm={() => {
                        setLeaveTo(null);
                        navigateWithProgress(() => router.push(leaveTo));
                    }}
                    onClose={() => setLeaveTo(null)}
                >
                    還沒儲存的變更會遺失：{unsaved.join("、")}
                </ConfirmDialog>
            )}
        </div>
    );
}
