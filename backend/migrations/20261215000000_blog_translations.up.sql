-- 文章翻譯。原文（zh-TW）留在 blogs，這裡只放其他語系；沒有翻譯的語系由 API fallback 回原文。
-- title / excerpt / cover_url / image_count 與 blogs 的同名衍生值一樣在存檔時從 markdown 算好
-- （services/blogs.rs）。excerpt IS NULL = 要重算，啟動時 backfill_summaries 會補 ——
-- 之後改摘要演算法時，把 blogs 與這張表的 excerpt 一起設回 NULL。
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
