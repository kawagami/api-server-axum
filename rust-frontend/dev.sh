#!/usr/bin/env bash
# 本機開發：http://localhost:3000（換埠：./dev.sh --port 3001），改 frontend/、web/ 即時更新，改 src/、messages/ 自動重編重啟。
# backend 網址讀 frontend/.env.local（API_URL、API_PUBLIC_URL、WS_URL、GITHUB_REPO）
set -euo pipefail
cd "$(dirname "$0")"
env=../frontend/.env.local
for name in API_URL API_PUBLIC_URL WS_URL GITHUB_REPO; do
    # 已經設好的環境變數優先
    if [ -z "${!name:-}" ] && line=$(grep -m1 "^$name=" "$env" 2>/dev/null); then export "$name=${line#*=}"; fi
done
[ -n "${API_URL:-}" ] || { echo "✗ 沒有 API_URL：在 frontend/.env.local 設定（範例見 frontend/.env.example）" >&2; exit 1; }
echo "backend：$API_URL"
# Rust 要嵌入打包產物才編得過；之後開發用不到，不必每次重跑
[ -f static/web/manifest.json ] || ./build-web.sh
export NODE_PATH="$PWD/../frontend/node_modules"
# native：不在 web/ 留下暫存的設定檔
exec ../frontend/node_modules/.bin/vite --config web/vite.config.mjs --configLoader native "$@"
