// 通用設定表單的 per-key 欄位型別。未登記的 key 一律當純文字 input;
// 新增列舉/數字/布林/秘密類設定時在這裡補一行即可。
// label：蓋掉後端的說明文字（後端那份寫著原始值，跟選單上的中文對不起來）
// number / boolean 送出時轉成數字／布林（後端 `TYPED_KEYS` 的型別），其餘送字串
export type FieldConfig = { label?: string } & (
    | { kind: "enum"; options: { value: string; label: string }[] }
    | { kind: "number"; min?: number; max?: number }
    | { kind: "boolean" }
    | { kind: "secret" }
);

export const BOOLEAN_OPTIONS = [
    { value: "true", label: "開啟" },
    { value: "false", label: "關閉" },
];

export const FIELD_CONFIGS: Record<string, FieldConfig> = {
    default_color_mode: {
        kind: "enum",
        label: "全站深淺色預設",
        options: [
            { value: "light", label: "淺色" },
            { value: "dark", label: "深色" },
            { value: "system", label: "跟隨系統" },
        ],
    },
    smtp_password: { kind: "secret" },
    torrent_max_active: { kind: "number", min: 1 },
    torrent_retention_days: { kind: "number", min: 1 },
    torrent_max_total_size_gb: { kind: "number", min: 1 },
    torrent_link_ttl_minutes: { kind: "number", min: 1 },
    torrent_metadata_timeout_seconds: { kind: "number", min: 30, max: 3600 },
    image_webp_quality: { kind: "number", min: 1, max: 100 },
    image_client_compress: { kind: "boolean", label: "上傳前先在瀏覽器壓縮圖片" },
    image_client_quality: { kind: "number", min: 1, max: 100 },
    image_client_max_edge: { kind: "number", min: 64, max: 16383 },
    log_db_level: { kind: "enum", options: ["ERROR", "WARN", "INFO"].map(value => ({ value, label: value })) },
};

// category slug → 中文標題(未登記的 fallback 顯示原字串)
export const CATEGORY_LABELS: Record<string, string> = {
    appearance: "外觀",
    oauth: "OAuth",
    notification: "通知",
    storage: "儲存",
    cors: "CORS",
    torrent: "Torrent",
    gov_tender: "標案追蹤",
    user: "管理員",
    integration: "整合",
    observability: "觀測",
};
