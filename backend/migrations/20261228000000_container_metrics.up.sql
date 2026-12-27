-- 各容器用量（每 5 分鐘每個容器一筆）。寫入者是主機上的 deploy/scripts/patrol.py，不是 backend：
-- backend 拿不到其他容器的 cgroup，也刻意不給它 docker socket。
-- cpu_pct / io_* 是距上次巡檢的量；restart_count 是累計值，容器重建後歸零。
CREATE TABLE public.container_metrics (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL,
    cpu_pct real NOT NULL,
    mem_mb integer NOT NULL,
    mem_limit_mb integer NOT NULL,
    swap_mb integer NOT NULL,
    io_read_mb real NOT NULL,
    io_write_mb real NOT NULL,
    restart_count integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX idx_container_metrics_created_at ON public.container_metrics (created_at);

-- 整機 swap。既有 row 無此量測，補 0（前端視 total = 0 為缺值）
ALTER TABLE public.system_metrics
    ADD COLUMN swap_used_mb integer NOT NULL DEFAULT 0,
    ADD COLUMN swap_total_mb integer NOT NULL DEFAULT 0;
