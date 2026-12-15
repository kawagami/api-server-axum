-- 文章拆成兩張表：blogs 只留各語系共用的資料（作者、標籤、時間），
-- 內容一律在 blog_contents（一個語系一列，原文也是其中一列）。
-- 之前原文在 blogs、其他語系在 blog_translations，衍生欄位兩邊各一份，而且原文只能是中文。
--
-- title 取代 tocs：整串標題只有第一個（＝文章標題）有人讀。
-- title / excerpt / cover_url / image_count 在存檔時從 markdown 算好（services/blogs.rs）。
-- excerpt IS NULL = 要重算，啟動時 backfill_summaries 會補；改摘要演算法時把它設回 NULL。
CREATE TABLE blog_contents (
    blog_id uuid NOT NULL REFERENCES blogs (id) ON DELETE CASCADE,
    locale text NOT NULL,
    markdown text NOT NULL,
    title text,
    excerpt text,
    cover_url text,
    image_count integer NOT NULL DEFAULT 0,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (blog_id, locale)
);

-- 既有文章的原文都是中文。之後由寫入端明確給值，所以不留 DEFAULT
ALTER TABLE blogs ADD COLUMN original_locale text NOT NULL DEFAULT 'zh-TW';
ALTER TABLE blogs ALTER COLUMN original_locale DROP DEFAULT;

INSERT INTO blog_contents
    (blog_id, locale, markdown, title, excerpt, cover_url, image_count, created_at, updated_at)
SELECT id, original_locale, markdown, NULLIF(TRIM(tocs[1]), ''), excerpt, cover_url, image_count,
       COALESCE(created_at, now()), COALESCE(updated_at, now())
FROM blogs
UNION ALL
SELECT blog_id, locale, markdown, title, excerpt, cover_url, image_count, created_at, updated_at
FROM blog_translations;

DROP TABLE blog_translations;
-- idx_blogs_markdown_trgm 跟著 markdown 欄位一起消失，在新表重建（關鍵字搜尋用，見 20260827000000）
ALTER TABLE blogs
    DROP COLUMN markdown,
    DROP COLUMN tocs,
    DROP COLUMN excerpt,
    DROP COLUMN cover_url,
    DROP COLUMN image_count;
CREATE INDEX idx_blog_contents_markdown_trgm ON blog_contents USING GIN (markdown gin_trgm_ops);
