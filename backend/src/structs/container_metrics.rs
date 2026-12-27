use chrono::{DateTime, Utc};
use serde::Serialize;

/// 一個容器在一個時間桶內的用量，`GET /admin/metrics/containers` 的回應型別。
/// 資料由主機上的 `deploy/scripts/patrol.py` 每 5 分鐘寫入，backend 只讀。
#[derive(Serialize, sqlx::FromRow, Clone)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ContainerMetric {
    pub name: String,
    /// 採樣間隔的平均，一顆核心 = 100
    pub cpu_pct: f32,
    /// 不含可回收的檔案快取（同 `docker stats`）
    pub mem_mb: i32,
    pub mem_limit_mb: i32,
    pub swap_mb: i32,
    /// 採樣間隔內的磁碟讀取量
    pub io_read_mb: f32,
    pub io_write_mb: f32,
    /// 累計值，容器重建後歸零
    pub restart_count: i32,
    pub created_at: DateTime<Utc>,
}
