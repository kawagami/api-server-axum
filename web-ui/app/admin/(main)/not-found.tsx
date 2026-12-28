import AdminStatusView from "@/components/admin/admin-status-view";

// 後台頁面裡的 notFound()（查無會員、文章 id 格式不對…）與打錯的後台網址（伺服器回 404，見 web-server/src/admin.rs 的 admin_page）都走這裡，
// 保留側欄；落到前台的 404 的話，「回首頁」會把人帶去前台
export default function AdminNotFound() {
    return (
        <AdminStatusView
            code="404"
            title="找不到這個頁面"
            description="網址可能打錯，或資料已經被刪除。"
        />
    );
}
