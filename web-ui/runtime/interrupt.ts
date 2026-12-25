// redirect() / notFound() 用丟錯誤的方式離開載入函式，由路由器（router.tsx）接住

export class Interrupt extends Error {
    /** `url`：要轉去哪裡；沒有 = 找不到這一頁 */
    constructor(readonly url?: string) {
        super(url === undefined ? "notFound" : `redirect: ${url}`);
    }
}

export function redirect(url: string): never {
    throw new Interrupt(url);
}
export function notFound(): never {
    throw new Interrupt();
}

/** catch 裡第一行呼叫：轉址不是失敗，要繼續往外丟 */
export function rethrowInterrupt(e: unknown): void {
    if (e instanceof Interrupt) throw e;
}
