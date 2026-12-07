-- 公開列表的摘要與封面改在存檔時算好（services/blogs.rs::upsert_blog_inner），列表查詢不再撈整篇 markdown、
-- 也不再每次請求對每篇跑一輪 regex 純文字化。
-- excerpt IS NULL = 尚未算過：啟動時 services::blogs::backfill_summaries 會補算（既有列靠它回填）。
-- 之後改了摘要演算法、或用 SQL 直接改寫 markdown（例如換圖片網域），都要另寫一支 migration
-- 把 excerpt 設回 NULL，讓下次啟動重算。
ALTER TABLE blogs
    ADD COLUMN excerpt text,
    ADD COLUMN cover_url text;
