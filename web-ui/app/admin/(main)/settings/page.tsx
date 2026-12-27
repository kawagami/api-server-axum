import { findSetting, getSettings } from "@/api/settings";
import SettingsClient from "./settings-client";
import ThemePicker from "./theme-picker";
import HomeFeaturesPicker from "./home-features-picker";
import { resolveSiteThemeSetting, normalizeRotation } from "@/libs/site-theme";
import { resolveHomeFeatures } from "@/libs/home-features";
import { getMyPermissions, requirePermission } from "@/libs/admin-permissions";
import ReadOnlyFields from "@/components/admin/read-only-fields";
import PageHeader from "@/components/admin/page-header";
import type { SettingsResponse } from "@/types";
import type { Metadata } from "@/types";

export const metadata: Metadata = {
    title: "一般設定",
    description: "站台主題、首頁卡片與其他營運設定",
};

export default async function SettingsPage() {
    await requirePermission("setting:read");
    const [settings, permissions] = await Promise.all([getSettings(), getMyPermissions()]);

    // site_theme / theme_rotation / home_features 由專屬 UI 管理，從通用設定表單中拿掉避免兩處改同一 key
    const siteTheme = resolveSiteThemeSetting(findSetting(settings, 'site_theme'));
    const rotation = normalizeRotation(findSetting(settings, 'theme_rotation'));
    const homeFeatureKeys = resolveHomeFeatures(findSetting(settings, 'home_features')).map(f => f.key);
    // enabled_features 由 /admin/platform 專頁管理（platform:read 才看得到；無權限者後端 GET 已濾掉）
    const MANAGED_KEYS = ['site_theme', 'theme_rotation', 'home_features', 'enabled_features'];
    // platform 分類（webauthn_rp_id / webauthn_rp_origin）同樣只在 /admin/platform 改：
    // 這裡逐 key 存會撞上「兩個值要同一批送」的配對檢查，rp_id 改了還會讓既有 passkey 全數作廢
    const MANAGED_CATEGORIES = ['platform'];
    const restSettings: SettingsResponse = Object.fromEntries(
        Object.entries(settings)
            .filter(([category]) => !MANAGED_CATEGORIES.includes(category))
            .map(([category, items]) => [category, items.filter(s => !MANAGED_KEYS.includes(s.key))] as const)
            .filter(([, items]) => items.length > 0)
    );

    return (
        <div className="w-full max-w-2xl flex flex-col gap-6">
            <PageHeader title="一般設定" description="站台主題、首頁卡片與其他營運設定" />
            <ReadOnlyFields readOnly={!permissions.includes("setting:update")}>
                <ThemePicker initialSetting={siteTheme} initialRotation={rotation} />
                <HomeFeaturesPicker initialEnabled={homeFeatureKeys} />
                <SettingsClient initialSettings={restSettings} />
            </ReadOnlyFields>
        </div>
    );
}
