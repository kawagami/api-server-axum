import { findSetting, getSettings } from "@/api/settings";
import { resolveEnabledFeatures } from "@/libs/enabled-features";
import EnabledFeaturesPicker from "./enabled-features-picker";
import WebauthnSettings from "./webauthn-settings";
import { getMyPermissions, requirePermission } from "@/libs/admin-permissions";
import ReadOnlyFields from "@/components/admin/read-only-fields";
import PageHeader from "@/components/admin/page-header";
import type { Metadata } from "@/types";

export const metadata: Metadata = {
    title: "平台設定",
    description: "Platform reserved settings",
};

// 平台保留設定頁：只有 platform:read 看得到（sidebar 同權限過濾）。
// 商家 instance 的管理員拿 setting:* 管日常設定，這頁與保留 key 對他們不存在。
export default async function PlatformSettingsPage() {
    await requirePermission("platform:read");
    const [settings, permissions] = await Promise.all([getSettings(), getMyPermissions()]);
    const text = (key: string) => String(findSetting(settings, key) ?? '');
    const enabledFeatures = resolveEnabledFeatures(findSetting(settings, 'enabled_features'));

    return (
        <div className="w-full max-w-2xl flex flex-col gap-6">
            <PageHeader
                title="平台設定"
                description="平台保留設定，修改需要 platform:update 權限，一般設定權限（setting:*）碰不到這裡的項目。"
            />
            <ReadOnlyFields readOnly={!permissions.includes("platform:update")}>
                <EnabledFeaturesPicker initial={enabledFeatures} />
                <WebauthnSettings initialRpId={text('webauthn_rp_id')} initialRpOrigin={text('webauthn_rp_origin')} />
            </ReadOnlyFields>
        </div>
    );
}
