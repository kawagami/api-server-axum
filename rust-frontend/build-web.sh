#!/usr/bin/env bash
# 打包前後台 React 並預先產生前台 HTML → static/web/（cargo build 會嵌進執行檔）。套件用 frontend 已安裝的
set -euo pipefail
cd "$(dirname "$0")"
bin=../frontend/node_modules/.bin
# Tailwind 從 style.css 所在目錄找外掛，本目錄沒有 node_modules
export NODE_PATH="$PWD/../frontend/node_modules"
"$bin/tsc" -p web/tsconfig.json &
types=$!
# 兩次打包要依序：Vite 不准同一個專案同時打包
"$bin/vite" build --config web/vite.config.mjs --logLevel warn
"$bin/vite" build --config web/vite.config.mjs --logLevel warn --ssr
wait "$types"
# 接在打包之後：打包會先清空 static/web
NODE_ENV=production node target/prerender/prerender.mjs static/web
