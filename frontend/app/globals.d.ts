declare module "*.css";

/** Vite 提供的 */
interface ImportMeta {
    /** 正在打包時預先產生 HTML（rust-frontend/web/prerender.tsx），不是在瀏覽器裡 */
    env: { SSR: boolean };
    glob<T>(pattern: string, options?: { query: string }): Record<string, () => Promise<T>>;
}
