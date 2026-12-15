-- tocs 只還原得了第一個標題（其餘已丟棄，也沒有人讀）；原文不是中文的文章，原文語系資訊會遺失
CREATE TABLE blog_translations (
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

ALTER TABLE blogs
    ADD COLUMN markdown text,
    ADD COLUMN tocs text[] DEFAULT '{}'::text[],
    ADD COLUMN excerpt text,
    ADD COLUMN cover_url text,
    ADD COLUMN image_count integer NOT NULL DEFAULT 0;

UPDATE blogs b
SET markdown = c.markdown,
    tocs = CASE WHEN c.title IS NULL THEN '{}'::text[] ELSE ARRAY[c.title] END,
    excerpt = c.excerpt,
    cover_url = c.cover_url,
    image_count = c.image_count
FROM blog_contents c
WHERE c.blog_id = b.id AND c.locale = b.original_locale;

INSERT INTO blog_translations
    (blog_id, locale, markdown, title, excerpt, cover_url, image_count, created_at, updated_at)
SELECT c.blog_id, c.locale, c.markdown, c.title, c.excerpt, c.cover_url, c.image_count, c.created_at, c.updated_at
FROM blog_contents c
JOIN blogs b ON b.id = c.blog_id
WHERE c.locale <> b.original_locale;

DROP TABLE blog_contents;
ALTER TABLE blogs ALTER COLUMN markdown SET NOT NULL;
ALTER TABLE blogs DROP COLUMN original_locale;
CREATE INDEX idx_blogs_markdown_trgm ON blogs USING GIN (markdown gin_trgm_ops);
