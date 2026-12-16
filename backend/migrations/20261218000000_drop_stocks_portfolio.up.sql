-- 移除股票追蹤（每日行情 / 庫藏股 / 股價變動）與投資組合：資料表、權限與設定值
DROP TABLE IF EXISTS public.portfolio;
DROP TABLE IF EXISTS public.stock_buyback_periods;
DROP TABLE IF EXISTS public.stock_changes;
DROP TABLE IF EXISTS public.stock_closing_prices;
DROP TABLE IF EXISTS public.stock_day_all;
DROP TABLE IF EXISTS public.stock_ex_rights;
DROP TABLE IF EXISTS public.stock_ex_rights_checked;

-- 對 permissions 的外鍵是 ON DELETE CASCADE，角色上已勾的關聯一併清掉
DELETE FROM public.permissions WHERE (resource, action) IN (('stock', 'read'), ('stock', 'update'));

-- 從 instance 功能開關與首頁卡片清單移除兩個 key（值為 'all' 時不是陣列，跳過）
UPDATE public.app_settings
SET value = (
    SELECT COALESCE(jsonb_agg(k)::text, '[]')
    FROM jsonb_array_elements_text(value::jsonb) AS k
    WHERE k NOT IN ('stocks', 'portfolio')
)
WHERE key IN ('enabled_features', 'home_features')
  AND value ~ '^\s*\[';
