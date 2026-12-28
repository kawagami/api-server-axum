#!/usr/bin/env bash
#
# 每日異地備份：DB（pg_dump -Fc）＋ uploads（tar）→ Backblaze B2 的 daily/<台北日期>/
#
# 觸發：systemd timer（deploy/systemd/kawa-backup.*）；手動：bash ~/kawa-deploy/scripts/backup.sh
# 設定：/srv/kawa/env/backup.env（範例 deploy/env.example/backup.env）。
#
# 這支腳本只上傳、從不刪除。保留期與防刪靠 bucket 設定（deploy/README.md「異地備份」）：
# Object Lock 預設 30 天 + 生命週期 31 天隱藏、隱藏後 1 天刪。key 外流或主機被入侵也刪不掉鎖住的版本。
#
# tar 與 rclone 都在容器裡跑：uploads 是 backend（root）寫的，主機上的 kawa 不保證讀得到；
# 也省得在主機裝套件。
set -euo pipefail

ENV_FILE="${ENV_FILE:-/srv/kawa/env/backup.env}"
RCLONE_IMAGE=rclone/rclone:1.76.1
DB_CONTAINER="${DB_CONTAINER:-database}"
UPLOADS_DIR="${UPLOADS_DIR:-/srv/kawa/uploads}"
# 上次成功的時間（看 mtime）。patrol.py 靠它發現備份停了，路徑要一致
STAMP="${STAMP:-/srv/kawa/last-backup}"

# shellcheck source=/dev/null
. "$ENV_FILE"
# BACKUP_REMOTE 只給測試覆寫（例如 :memory:）；正式一律 B2
REMOTE="${BACKUP_REMOTE:-:b2:${B2_BUCKET:?backup.env 缺 B2_BUCKET}}"
DAY="$(TZ=Asia/Taipei date +%F)"
WORK="$(mktemp -d /var/tmp/kawa-backup.XXXXXX)"

ping_hc() {
  [ -n "${BACKUP_PING_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null "${BACKUP_PING_URL}$1" || true
}

on_exit() {
  local rc=$?
  rm -rf "$WORK"
  if [ "$rc" -ne 0 ]; then
    echo "backup FAILED (exit $rc)" >&2
    ping_hc /fail
  fi
}
trap on_exit EXIT

ping_hc /start

# 1. DB：pg_dump 是單一交易快照，不必停站；-Fc 已壓縮
docker exec "$DB_CONTAINER" pg_dump -Fc -d kawa > "$WORK/db.dump"
# 上傳前確認 dump 讀得回來。壞檔照樣上傳的話，要到還原那天才發現。
# 要整份讀完：`--list` 只讀開頭的目錄，檔案被截斷也會過
docker exec -i "$DB_CONTAINER" pg_restore -f /dev/null < "$WORK/db.dump"

# 2. uploads：圖片本身已壓縮，不再 gzip
docker run --rm --network none \
  -v "$UPLOADS_DIR:/backup/uploads:ro" \
  --entrypoint tar "$RCLONE_IMAGE" -C /backup -cf - uploads > "$WORK/uploads.tar"

ls -l "$WORK"

# 3. 上傳。rclone 的 b2 backend 上傳後會比對 SHA1，不吻合就重傳
docker run --rm --memory 128m \
  --env-file "$ENV_FILE" \
  -e RCLONE_CONFIG=/dev/null \
  -v "$WORK:/data:ro" \
  "$RCLONE_IMAGE" copy /data "$REMOTE/daily/$DAY" \
  --transfers 2 --retries 5 --stats-one-line -v

# 已經上傳成功，寫不了時間戳不算備份失敗（巡檢過 26 小時會自己發現）
touch "$STAMP" || echo "寫不了 $STAMP" >&2

echo "backup OK: daily/$DAY"
ping_hc ""
