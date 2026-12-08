#!/usr/bin/env bash
# 對一個跑起來的 frontend（production image 或 dev server）做冒煙測試。
# CI 的 build job 在 push image 之前用它擋下「build 會過、但起不來 / 靜默壞掉」的 image。
#
#   scripts/smoke-test.sh [BASE_URL]     # 預設 http://127.0.0.1:3000
#
# 檢查項目（都是實際踩過、`next build` 抓不到的坑，見 next.config.mjs 的 outputFileTracingIncludes 註解）：
# 1. server 起得來、首頁回 200 —— 2026-08-16 standalone 缺 @swc/helpers/esm，
#    一啟動就 MODULE_NOT_FOUND 崩潰迴圈，全站 521/522
# 2. /_next/image 真的有在縮圖 —— 2026-07-25 standalone 缺 libvips，image-optimizer
#    靜默 fallback 回原圖（不報錯、不改狀態碼），只能靠「不同 w 回傳大小不同」判斷
#    測試圖用 app/opengraph-image.tsx（1200×630 PNG，app 自己產生，不依賴後端或外部網路）
#
# 不需要後端：API_URL 指向打不通的位址時，頁面的 fetch 都有 fallback。
set -euo pipefail

BASE="${1:-http://127.0.0.1:3000}"
WAIT_SEC="${SMOKE_WAIT_SEC:-60}"

fail() { echo "✗ $*" >&2; exit 1; }

for i in $(seq 1 "$WAIT_SEC"); do
    curl -s -o /dev/null "$BASE/zh-TW" && break
    [ "$i" = "$WAIT_SEC" ] && fail "server 在 ${WAIT_SEC} 秒內沒有回應（崩潰迴圈？看 container log）"
    sleep 1
done

code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/zh-TW")
[ "$code" = 200 ] || fail "首頁 /zh-TW 回 $code，預期 200"
echo "✓ 首頁 200"

image_bytes() {
    local out code
    out=$(mktemp)
    code=$(curl -s -o "$out" -w '%{http_code}' "$BASE/_next/image?url=%2Fopengraph-image&w=$1&q=75")
    [ "$code" = 200 ] || { rm -f "$out"; fail "/_next/image w=$1 回 $code，預期 200"; }
    wc -c < "$out" | tr -d ' '
    rm -f "$out"
}

small=$(image_bytes 64)
large=$(image_bytes 640)
[ "$small" -gt 0 ] || fail "/_next/image w=64 回應是空的"
[ "$small" -lt "$large" ] || fail "/_next/image 沒有縮圖：w=64 ${small}B、w=640 ${large}B（libvips 缺件？）"
echo "✓ /_next/image 有縮圖（w=64 ${small}B < w=640 ${large}B）"
