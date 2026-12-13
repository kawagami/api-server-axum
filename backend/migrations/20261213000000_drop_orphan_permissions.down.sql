-- 還原原本的列（沿用原 id）；刪除時被 CASCADE 清掉的 role_permissions 關聯無法還原。
INSERT INTO permissions (id, resource, action, description) VALUES
    (2, 'blog', 'create', '新增文章'),
    (8, 'note', 'read', '讀取筆記'),
    (9, 'note', 'create', '新增筆記'),
    (10, 'note', 'update', '編輯筆記'),
    (11, 'note', 'delete', '刪除筆記'),
    (13, 'stock', 'create', '新增股票資料'),
    (15, 'stock', 'delete', '刪除股票資料'),
    (16, 'stock', 'manage', '管理股票任務'),
    (19, 'user', 'update', '更新使用者')
ON CONFLICT DO NOTHING;
