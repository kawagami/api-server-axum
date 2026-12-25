// 瀏覽器版的 React 不支援 async 元件：每次重畫都會重跑、重抓資料，永遠停不下來。
// 建立元素時（shims/jsx-runtime.ts）換成下面的包裝：同一個元素只跑一次，還沒好就讓外層的 <Suspense> 顯示骨架
import { use, type ReactNode } from "react";

type Props = object;
type AsyncComponent = (props: Props) => Promise<ReactNode>;
type Host = ((props: Props) => ReactNode) & { source: AsyncComponent };

const hosts = new WeakMap<AsyncComponent, Host>();
const isAsync = (type: unknown): type is AsyncComponent => typeof type === "function" && type.constructor.name === "AsyncFunction";

export function hostOf(type: unknown): unknown {
    if (!isAsync(type)) return type;
    let host = hosts.get(type);
    if (!host) {
        // 等待期間 React 會丟掉元件的狀態，但同一個元素的 props 物件不變，拿它當鑰匙
        const started = new WeakMap<Props, Promise<ReactNode>>();
        host = Object.assign((props: Props) => {
            let result = started.get(props);
            if (!result) started.set(props, result = type(props));
            return use(result);
        }, { source: type });
        hosts.set(type, host);
    }
    return host;
}

/** 包裝裡面原本的 async 元件；不是的話回 `undefined` */
export const asyncSource = (type: unknown): AsyncComponent | undefined => (typeof type === "function" ? (type as Partial<Host>).source : undefined);
