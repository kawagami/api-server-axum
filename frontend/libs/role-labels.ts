/**
 * 內建角色的中文名。後端角色名是英文 key（`backend/src/repositories/roles.rs` 的 `BUILT_IN_ROLES`），
 * 側欄身分卻寫「超級管理員／管理員」，以前管理員頁、角色頁直接顯示 `super_admin` 兩邊對不起來（2026-12-11 巡檢）。
 * 自訂角色沒有對照，照原名顯示。
 */
export const BUILT_IN_ROLE_LABELS: Record<string, string> = {
    guest: "訪客",
    member: "會員",
    admin: "管理員",
    super_admin: "超級管理員",
};

export const BUILT_IN_ROLES = new Set(Object.keys(BUILT_IN_ROLE_LABELS));

export function roleLabel(name: string): string {
    return BUILT_IN_ROLE_LABELS[name] ?? name;
}
