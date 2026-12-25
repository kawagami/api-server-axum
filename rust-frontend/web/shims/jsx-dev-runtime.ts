// 開發時編譯 JSX 用的版本，作用同 jsx-runtime.ts
import * as runtime from "react/jsx-dev-runtime";
import { hostOf } from "../async-host";

export const Fragment = runtime.Fragment;
export const jsxDEV: typeof runtime.jsxDEV = (type, ...rest) => runtime.jsxDEV(hostOf(type) as typeof type, ...rest);
