import { useEffect } from "react";
import { startTokenRefresh } from "@/libs/token-refresh";

// (main) layout 有登入才會渲染，直接啟動刷新即可；
// session 失效時 libs/token-refresh.ts 收到 401 / 403 會自行導回 /admin/login
export default function TokenRefreshInit() {
    useEffect(() => {
        startTokenRefresh();
    }, []);

    return null;
}
