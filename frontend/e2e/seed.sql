-- E2E 測試資料：run.sh 在後端跑完 migration（啟動時自動跑）之後灌進一次性的 PG 容器。
-- 角色（admin / super_admin）與權限來自 migration 內建資料。
-- 每次 run.sh 都是全新容器，測試可以放心改資料；斷言盡量寫成「相對變化」，別依賴其他 spec 的副作用。

-- 管理員：tester（super_admin）、editor（admin，權限測試用它，會被暫時拔權限）。密碼都是 Test-pass-1234
CREATE EXTENSION IF NOT EXISTS pgcrypto;
INSERT INTO users (name, password, created_at, updated_at) VALUES
    ('tester', crypt('Test-pass-1234', gen_salt('bf', 10)), now(), now()),
    ('editor', crypt('Test-pass-1234', gen_salt('bf', 10)), now(), now());
DROP EXTENSION pgcrypto;
INSERT INTO user_roles (user_id, role_id)
SELECT u.id, r.id FROM users u
JOIN roles r ON r.name = CASE u.name WHEN 'tester' THEN 'super_admin' ELSE 'admin' END;

-- 文章：A 給存檔與留言用，B 給刪除用
INSERT INTO blogs (id, markdown, tocs, tags, created_at, updated_at, author_id, excerpt, image_count)
SELECT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', E'# 測試文章\n\nhello', ARRAY['測試文章'], ARRAY['test', 'C++'],
       now(), now(), id, 'hello', 0
FROM users WHERE name = 'tester';
INSERT INTO blogs (id, markdown, tocs, tags, created_at, updated_at, author_id, excerpt, image_count)
SELECT 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', E'# 要刪的文章\n\nbye', ARRAY['要刪的文章'], ARRAY['test'],
       now(), now(), id, 'bye', 0
FROM users WHERE name = 'tester';

-- 聯絡訊息
INSERT INTO messages (name, content, created_at) VALUES
    ('路人', '測試訊息一', now()),
    ('路人', '測試訊息二', now());

-- 圖片：使用中、未使用各一（只測分類切換，網址不必真的存在）
INSERT INTO images (storage_key, url, status, owner_id, size_bytes, created_at, updated_at)
SELECT key, 'https://media.kawa.homes/' || key, status, id, 1000, now(), now()
FROM users, (VALUES ('e2e-active.webp', 'active'), ('e2e-unused.webp', 'unused')) AS i (key, status)
WHERE name = 'tester';

-- 會員（fixtures.ts 用 JWT_SECRET 自簽 access_token，sub 指向這筆）
INSERT INTO members (name, created_at, exp) VALUES ('會員甲', now(), 0);
INSERT INTO portfolio (id, member_id, stock_code, buy_date, cost_per_share, shares, created_at, updated_at)
SELECT gen_random_uuid(), id, code, '2025-01-02', cost, shares, now(), now()
FROM members, (VALUES ('2330', 600, 1000), ('0050', 150, 2000)) AS p (code, cost, shares)
WHERE name = '會員甲';
