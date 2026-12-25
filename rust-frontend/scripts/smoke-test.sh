#!/usr/bin/env bash
# 對跑起來的 rust-frontend 做冒煙測試；CI 推 image 前用它擋下「編得過、但起不來或缺檔」的 image。不需要 backend。
#   scripts/smoke-test.sh [BASE_URL]     # 預設 http://127.0.0.1:3000
set -euo pipefail
BASE="${1:-http://127.0.0.1:3000}"
fail() { echo "✗ $*" >&2; exit 1; }
status() { curl -s -o /dev/null -m 10 -w '%{http_code}' "$BASE$1"; }
expect() {
    local got
    got=$(status "$2") || true
    [ "$got" = "$1" ] || fail "$2 回 $got，預期 $1"
    echo "✓ $2 $1"
}

for i in $(seq 30); do
    curl -sf -o /dev/null -m 2 "$BASE/health" && break
    [ "$i" = 30 ] && fail "30 秒內沒有起來（看 container log）"
    sleep 1
done

for page in /zh-TW /ja/contact /en/tools/timers /admin/login /theme.js /icon.svg /opengraph-image /robots.txt; do
    expect 200 "$page"
done
expect 404 /zh-TW/no-such-page
# backend 不通要回明確的錯誤，不是整支掛掉
expect 502 /api/backend/settings/public

# 頁面寫到的程式與樣式都要拿得到
files=$(curl -s -m 10 "$BASE/zh-TW/contact" | grep -oE '/assets/[^"]+' | sort -u)
[ "$(wc -l <<<"$files")" -gt 5 ] || fail "聯絡頁沒有引用打包檔"
for f in $files; do
    [ "$(status "$f")" = 200 ] || fail "$f 拿不到"
done
echo "✓ 聯絡頁的 $(wc -l <<<"$files") 個檔案都在"

# Rust 寫的 HTML 用到的樣式要在 CSS 裡；打包時沒掃到 rust-frontend/src 不會報錯，只會缺樣式
css=$(curl -s -m 10 "$BASE$(grep -m1 '\.css$' <<<"$files")")
classes=$(curl -s -m 10 "$BASE/zh-TW/contact" | grep -oE '<body[^>]*>' | grep -oE ' class="[^"]+"' | cut -d'"' -f2)
[ -n "$classes" ] || fail "找不到 body 的 class"
for c in $classes; do
    grep -qF ".${c//:/\\:}" <<<"$css" || fail "CSS 缺少 $c"
done
echo "✓ body 的樣式都在 CSS 裡"
