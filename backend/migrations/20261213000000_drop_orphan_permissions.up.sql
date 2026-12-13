-- 刪掉沒有對應 `Perm` variant 的權限列（baseline 帶進來、功能早已移除）。
-- 留著的話後台角色頁看得到、勾得下去，但沒有任何 require_permission 比對它們，勾了什麼都不會發生。
-- role_permissions 對 permissions 是 ON DELETE CASCADE，已勾的關聯一併清掉。
DELETE FROM permissions
WHERE (resource, action) IN (
    ('blog', 'create'),
    ('note', 'read'), ('note', 'create'), ('note', 'update'), ('note', 'delete'),
    ('stock', 'create'), ('stock', 'delete'), ('stock', 'manage'),
    ('user', 'update')
);
