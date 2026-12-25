// 頁面載入時先把 async 元件跑完、換成結果，畫面才不會先空一塊（沒先跑的由 async-host.ts 在畫的時候處理）
import { cloneElement, createElement, Fragment, isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { asyncSource } from "./async-host";

type Props = Record<string, unknown>;

const withKey = (key: string | null, props?: object) => (key === null ? props : { ...props, key });
const hasElement = (v: unknown): boolean => isValidElement(v) || (Array.isArray(v) && v.some(hasElement));

/**
 * `waitAll`：連 `<Suspense>` 裡的也等完（第一次開公開頁：畫面上已經有內容，不能退回骨架）。
 * 否則 `<Suspense>` 裡的先顯示骨架，資料到了再換上。沒有 async 元件的部分原樣回傳
 */
export async function resolveAsync(node: ReactNode, waitAll: boolean, inSuspense = false): Promise<ReactNode> {
    if (Array.isArray(node)) {
        const all = await Promise.all(node.map((n) => resolveAsync(n, waitAll, inSuspense)));
        return all.some((n, i) => n !== node[i]) ? all : node;
    }
    if (!isValidElement(node)) return node;
    const el = node as ReactElement<Props>;
    const { type } = el;
    const source = asyncSource(type);
    if (source) {
        if (inSuspense && !waitAll) return el;
        return createElement(Fragment, withKey(el.key), await resolveAsync(await source(el.props), waitAll, inSuspense));
    }
    // children 以外的屬性也可能帶元件（例如標題旁的按鈕區）
    const changed: Props = {};
    await Promise.all(Object.entries(el.props).filter(([, v]) => hasElement(v)).map(async ([name, value]) => {
        const next = await resolveAsync(value as ReactNode, waitAll, inSuspense || type === Suspense);
        if (next !== value) changed[name] = next;
    }));
    if (!Object.keys(changed).length) return el;
    const { children, ...props } = changed;
    // 固定位置的子元件要攤開傳，包成陣列的話 React 會要求 key
    return "children" in changed
        ? cloneElement(el, props, ...(Array.isArray(children) ? children : [children as ReactNode]))
        : cloneElement(el, props);
}
