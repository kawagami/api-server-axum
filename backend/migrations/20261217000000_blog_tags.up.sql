-- 標籤從 blogs.tags 字串陣列拆成三張表：標籤多語系、有自己的代號（網址用），改名 / 合併只動標籤本身。
--   tags        一個標籤一列，slug = 網址 ?tag= 用的代號
--   tag_labels  各語系的顯示名稱。zh-TW 那列一定存在（service 保證），沒有翻譯的語系退回它
--   blog_tags   文章用了哪些標籤，position 保留作者排的順序
CREATE TABLE tags (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug text NOT NULL UNIQUE,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE tag_labels (
    tag_id bigint NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
    locale text NOT NULL,
    label text NOT NULL,
    PRIMARY KEY (tag_id, locale)
);
-- 同一語系不能有兩個同名標籤（不分大小寫）
CREATE UNIQUE INDEX idx_tag_labels_locale_label ON tag_labels (locale, lower(label));

CREATE TABLE blog_tags (
    blog_id uuid NOT NULL REFERENCES blogs (id) ON DELETE CASCADE,
    tag_id bigint NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
    position integer NOT NULL,
    PRIMARY KEY (blog_id, tag_id)
);
CREATE INDEX idx_blog_tags_tag ON blog_tags (tag_id);

-- 既有標籤的代號與翻譯。不在表裡的標籤（含各語系同名的 FGO / CDN 等）代號從名稱產生、沒有翻譯
CREATE TEMP TABLE known_tags (old text PRIMARY KEY, slug text, zh text, en text, ja text) ON COMMIT DROP;
INSERT INTO known_tags VALUES
    ('食記', 'food', '食記', 'Food', 'グルメ'),
    ('電影紀錄', 'movies', '電影紀錄', 'Movies', '映画'),
    ('經濟', 'economy', '經濟', 'Economy', '経済'),
    ('印尼', 'indonesia', '印尼', 'Indonesia', 'インドネシア'),
    ('旅遊', 'travel', '旅遊', 'Travel', '旅行'),
    ('遊戲', 'games', '遊戲', 'Games', 'ゲーム'),
    ('單字闖關', 'vocab-challenge', '單字闖關', 'Vocab Challenge', '単語チャレンジ'),
    ('網站回顧', 'site-recap', '網站回顧', 'Site Recap', 'サイト振り返り'),
    ('三國志戰略版', 'three-kingdoms-tactics', '三國志戰略版', 'Three Kingdoms Tactics', '三國志 真戦'),
    ('code', 'dev', '開發筆記', 'Dev Notes', '開発メモ');

-- 每篇文章的每個標籤一列；大小寫不同視為同一個，顯示名取最早出現的寫法
CREATE TEMP TABLE used_tags ON COMMIT DROP AS
SELECT b.id AS blog_id, b.created_at, u.position, k.slug AS known_slug, k.en, k.ja,
       COALESCE(k.zh, TRIM(u.tag)) AS label
FROM blogs b
CROSS JOIN LATERAL unnest(b.tags) WITH ORDINALITY AS u (tag, position)
LEFT JOIN known_tags k ON k.old = TRIM(u.tag)
WHERE TRIM(u.tag) <> '';

CREATE TEMP TABLE new_tags ON COMMIT DROP AS
WITH grouped AS (
    SELECT DISTINCT ON (lower(label)) label, known_slug, en, ja
    FROM used_tags
    ORDER BY lower(label), known_slug NULLS LAST, created_at, position
), slugged AS (
    -- 沒有指定代號的：非文字數字換成 -，全是符號就叫 tag（規則同 services/blog_tags.rs::slugify）
    SELECT *, COALESCE(
        known_slug,
        NULLIF(TRIM(BOTH '-' FROM regexp_replace(lower(label), '[^[:alnum:]]+', '-', 'g')), ''),
        'tag'
    ) AS base
    FROM grouped
)
SELECT label, en, ja,
       base || CASE WHEN n = 1 THEN '' ELSE '-' || n END AS slug
FROM (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY base ORDER BY known_slug NULLS LAST, label) AS n
    FROM slugged
) numbered;

INSERT INTO tags (slug) SELECT slug FROM new_tags ORDER BY slug;
INSERT INTO tag_labels (tag_id, locale, label)
SELECT t.id, l.locale, l.label
FROM new_tags n
JOIN tags t USING (slug)
CROSS JOIN LATERAL (VALUES ('zh-TW', n.label), ('en', n.en), ('ja', n.ja)) AS l (locale, label)
WHERE l.label IS NOT NULL;

INSERT INTO blog_tags (blog_id, tag_id, position)
SELECT u.blog_id, l.tag_id, MIN(u.position)
FROM used_tags u
JOIN tag_labels l ON l.locale = 'zh-TW' AND lower(l.label) = lower(u.label)
GROUP BY u.blog_id, l.tag_id;

-- idx_blogs_tags 跟著欄位一起消失，由 idx_blog_tags_tag 取代
ALTER TABLE blogs DROP COLUMN tags;
