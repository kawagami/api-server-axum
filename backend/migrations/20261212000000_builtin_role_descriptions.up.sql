-- 內建角色說明對齊實際權限（2026-12-11 後台巡檢）：
-- admin 的「後台全功能」是 baseline 的舊說明，20260705100000 已把 role_permissions 清空，
-- 之後只陸續補了留言／訪客留言／單字／系統指標共 7 項，角色頁卻還寫全功能，誤導指派的人。
-- super_admin 的權限不看 role_permissions（程式直接給全部），說明寫清楚。
-- 只改仍是舊字串的列：內建角色沒有改說明的 API，但萬一維運手動改過就不覆蓋。
UPDATE roles SET description = '留言、訪客留言、單字題庫與系統指標'
WHERE name = 'admin' AND description = '後台全功能';
UPDATE roles SET description = '全部權限（含管理帳號與角色）'
WHERE name = 'super_admin' AND description = '含管理帳號/角色';
