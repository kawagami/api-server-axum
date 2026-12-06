/**
 * 登入後導回的目的地（`?redirect=`、OAuth 的 post_login_redirect cookie）只收站內路徑，防 open redirect。
 *
 * 以前三處各寫 `startsWith('/') && !startsWith('//')`，擋不住兩種會被瀏覽器當成 `//外站` 的寫法：
 * - `/\evil.com`：WHATWG URL 對 http(s) 把 `\` 當 `/`
 * - `/<tab>/evil.com`、`/<換行>/evil.com`：URL 解析前會先剝掉 tab / 換行
 * 所以第二個字元不能是 `/` 或 `\`，且整串不能有控制字元。
 */
export function safeRedirectPath(raw: string | null | undefined, fallback: string): string {
    if (!raw || raw[0] !== "/") return fallback;
    if (raw[1] === "/" || raw[1] === "\\") return fallback;
    if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback;
    return raw;
}
