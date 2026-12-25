import { boot } from "../boot";

/** 前台外框用它認出會員。token 已由伺服器解讀，這裡只回傳結果；能不能存取資料由 backend 驗 */
export async function jwtVerify(_token: string, _secret: unknown) {
    return { payload: { role: boot.member ? "member" : undefined, sub: boot.member } };
}
