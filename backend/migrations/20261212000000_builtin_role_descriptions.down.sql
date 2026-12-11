UPDATE roles SET description = '後台全功能'
WHERE name = 'admin' AND description = '留言、訪客留言、單字題庫與系統指標';
UPDATE roles SET description = '含管理帳號/角色'
WHERE name = 'super_admin' AND description = '全部權限（含管理帳號與角色）';
