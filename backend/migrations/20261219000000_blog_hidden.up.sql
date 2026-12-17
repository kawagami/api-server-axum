-- 文章可以隱藏：公開端點一律當它不存在，後台照常編輯，隨時能再打開。
-- 內容、留言、標籤、圖片都不動
ALTER TABLE blogs ADD COLUMN hidden boolean NOT NULL DEFAULT false;
