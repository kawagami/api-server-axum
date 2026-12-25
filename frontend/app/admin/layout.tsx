// admin-shell：後台專用的樣式作用域（見 globals.css 的統一焦點樣式）
export default function AdminLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="admin-shell min-h-screen flex flex-col">
            {children}
        </div>
    );
}
