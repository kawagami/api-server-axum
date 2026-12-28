// admin-shell：後台專用的樣式作用域（見 globals.css 的 `.admin-shell`：黏住的表頭、col-* 欄寬、admin-table-dense）
export default function AdminLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="admin-shell min-h-screen flex flex-col">
            {children}
        </div>
    );
}
