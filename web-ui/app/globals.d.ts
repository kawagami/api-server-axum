declare module "*.css";
/** 打包後的網址 */
declare module "*.webp" {
    const url: string;
    export default url;
}

/** Vite 提供的 */
interface ImportMeta {
    /** 正在打包時預先產生 HTML（web-server/web/prerender.tsx），不是在瀏覽器裡 */
    env: { SSR: boolean };
    glob<T>(pattern: string, options?: { query: string }): Record<string, () => Promise<T>>;
}
