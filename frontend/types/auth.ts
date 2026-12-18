// Auth（GET /admin/auth/me）
export interface AuthUser {
  id: number;
  name: string;
  permissions: string[];
  /** 只用於後台側欄顯示身分；權限判斷一律看 permissions */
  is_super_admin: boolean;
}

export interface Permission {
  id: number;
  resource: string;
  action: string;
  description?: string;
}

export interface Role {
  id: number;
  name: string;
  description?: string;
  /** 內建角色（後端 `is_built_in_role`）：不可刪、權限組唯讀。清單只在後端 */
  built_in: boolean;
  permissions?: Permission[];
}

// Passkey（GET /admin/auth/passkeys；不含公鑰/credential_id）
export interface PasskeyItem {
  id: number;
  label: string;
  created_at: string;
  last_used_at: string | null;
}

// User（後台管理員；name 為登入識別，email 選填）
export interface User {
  id: number;
  name: string;
  email: string | null;
}

/** `GET /admin/users` 的一筆：呼叫者有 `role:read` 才帶 `roles`（沒有就整欄省略） */
export interface UserListItem extends User {
  roles?: Role[];
}

// Member
export interface Member {
  id: number;
  name: string;
  email: string | null;
  avatar_url: string | null;
  created_at: string;
}

export interface MemberDetail {
  id: number;
  name: string;
  email: string | null;
  avatar_url: string | null;
  created_at: string;
  providers: string[];
}
