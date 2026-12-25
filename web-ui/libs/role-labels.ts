/**
 * 內建角色的中文名（後端角色名是英文 key，側欄身分寫的是「超級管理員／管理員」，兩邊要對得起來）。
 * 自訂角色沒有對照，照原名顯示。哪些角色是內建的看 API 回的 `built_in`，不看這張表。
 */
export const BUILT_IN_ROLE_LABELS: Record<string, string> = {
    guest: "訪客",
    member: "會員",
    admin: "管理員",
    super_admin: "超級管理員",
};

export function roleLabel(name: string): string {
    return BUILT_IN_ROLE_LABELS[name] ?? name;
}
