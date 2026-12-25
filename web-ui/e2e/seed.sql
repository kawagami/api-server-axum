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
WITH posts (id, markdown, title, excerpt) AS (VALUES
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, E'# 測試文章\n\nhello', '測試文章', 'hello'),
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid, E'# 要刪的文章\n\nbye', '要刪的文章', 'bye')
), ins AS (
    INSERT INTO blogs (id, original_locale, created_at, updated_at, author_id)
    SELECT p.id, 'zh-TW', now(), now(), u.id FROM posts p, users u WHERE u.name = 'tester'
    RETURNING id
)
INSERT INTO blog_contents (blog_id, locale, markdown, title, excerpt)
SELECT p.id, 'zh-TW', p.markdown, p.title, p.excerpt FROM posts p JOIN ins USING (id);

INSERT INTO tags (slug) VALUES ('test'), ('cpp');
INSERT INTO tag_labels (tag_id, locale, label)
SELECT id, 'zh-TW', CASE slug WHEN 'cpp' THEN 'C++' ELSE slug END FROM tags;
INSERT INTO blog_tags (blog_id, tag_id, position)
SELECT v.blog_id::uuid, t.id, v.position FROM (VALUES
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'test', 1),
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'cpp', 2),
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'test', 1)
) AS v (blog_id, slug, position) JOIN tags t USING (slug);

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
INSERT INTO food_log_entries (member_id, eaten_on, meal, store, item, amount)
SELECT id, (now() AT TIME ZONE 'Asia/Taipei')::date, f.meal, f.store, f.item, f.amount
FROM members, (VALUES ('lunch', '麵店', '牛肉麵', 180), ('breakfast', '早餐店', '豆漿', 25)) AS f (meal, store, item, amount)
WHERE name = '會員甲';
