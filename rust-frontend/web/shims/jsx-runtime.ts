// 編譯 JSX 用的 react/jsx-runtime，只多做一件事：async 元件換成瀏覽器跑得動的包裝
import * as runtime from "react/jsx-runtime";
import { hostOf } from "../async-host";

export const Fragment = runtime.Fragment;
export const jsx: typeof runtime.jsx = (type, props, key) => runtime.jsx(hostOf(type) as typeof type, props, key);
export const jsxs: typeof runtime.jsxs = (type, props, key) => runtime.jsxs(hostOf(type) as typeof type, props, key);
