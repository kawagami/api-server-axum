-- 標籤併回 blogs.tags（中文名）。代號與英日文名稱沒有地方放，會遺失
ALTER TABLE blogs ADD COLUMN tags text[] DEFAULT '{}'::text[];
UPDATE blogs b
SET tags = ARRAY(
    -- up 把 code 改名成開發筆記，這裡改回去
    SELECT CASE WHEN t.slug = 'dev' AND l.label = '開發筆記' THEN 'code' ELSE l.label END
    FROM blog_tags bt
    JOIN tags t ON t.id = bt.tag_id
    JOIN tag_labels l ON l.tag_id = t.id AND l.locale = 'zh-TW'
    WHERE bt.blog_id = b.id
    ORDER BY bt.position
);
CREATE INDEX idx_blogs_tags ON blogs USING GIN (tags);

DROP TABLE blog_tags;
DROP TABLE tag_labels;
DROP TABLE tags;
