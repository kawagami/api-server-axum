-- 公開列表卡片要顯示相簿文的照片張數（摘要規則同時改了：標題行與整行連結不再進摘要），
-- image_count 與 excerpt / cover_url 一樣在存檔時算好（services/blogs.rs::list_summary）。
-- excerpt 設回 NULL：下次啟動 services::blogs::backfill_summaries 會用新規則整批重算三欄。
ALTER TABLE blogs ADD COLUMN image_count integer NOT NULL DEFAULT 0;
UPDATE blogs SET excerpt = NULL;
