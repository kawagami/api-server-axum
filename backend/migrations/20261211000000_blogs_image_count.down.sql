-- 摘要不還原：舊規則的值已被蓋掉，down 後 excerpt 照新規則的值留著（只是多剝了標題行與整行連結）
ALTER TABLE blogs DROP COLUMN IF EXISTS image_count;
