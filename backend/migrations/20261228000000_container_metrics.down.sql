ALTER TABLE public.system_metrics
    DROP COLUMN IF EXISTS swap_used_mb,
    DROP COLUMN IF EXISTS swap_total_mb;
DROP TABLE IF EXISTS public.container_metrics;
