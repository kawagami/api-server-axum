#!/usr/bin/env bash
# E2E 一次性準備：下載 Playwright 的 chromium headless shell；缺系統 lib 又沒有 sudo 時，把 lib 解到 e2e/.deps（不動系統）。
# 有 sudo 的機器可以改用 `sudo pnpm exec playwright install-deps chromium`，這支照樣可以先跑看看缺什麼。
# 升 @playwright/test 之後要重跑（瀏覽器版本跟著套件走）。
set -euo pipefail
cd "$(dirname "$0")/.."
DEPS=$PWD/e2e/.deps

# Playwright 1.5x 起不認 Ubuntu 20.04，但 chromium 的 Linux 執行檔各版 Ubuntu 是同一份，借 22.04 的名義下載即可
# （2026-12-13 在 WSL Ubuntu 20.04 實測 1.66 / chromium 160 能跑；只有下載時要覆寫，執行時不用）
. /etc/os-release
if [ "${ID:-}" = ubuntu ] && [ "${VERSION_ID:-}" = 20.04 ]; then
    export PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu22.04-x64
fi
pnpm exec playwright install --only-shell chromium

BIN=$(ls -d "${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell | sort -V | tail -1)
missing() { LD_LIBRARY_PATH="$DEPS/libroot/usr/lib/x86_64-linux-gnu" ldd "$BIN" | awk '/not found/ { print $1 }'; }

if [ -z "$(missing)" ]; then
    echo "✓ 系統 lib 齊全：$BIN"
    exit 0
fi

echo "▸ 缺 lib：$(missing | tr '\n' ' ')→ apt-get download 解到 e2e/.deps"
# Ubuntu 20.04 的套件名（22.04 以後部分要加 t64 後綴）；清單是實測缺的那幾個
PKGS=(libatk1.0-0 libatk-bridge2.0-0 libatspi2.0-0 libxdamage1 libgbm1 libxkbcommon0 libwayland-server0)
mkdir -p "$DEPS/debs" "$DEPS/libroot"
(cd "$DEPS/debs" && apt-get download "${PKGS[@]}")
for deb in "$DEPS"/debs/*.deb; do
    dpkg -x "$deb" "$DEPS/libroot"
done

if [ -n "$(missing)" ]; then
    echo "✗ 還缺：$(missing | tr '\n' ' ')（補進上面的 PKGS，或用 sudo playwright install-deps）" >&2
    exit 1
fi
echo "✓ lib 已解到 e2e/.deps，run.sh 會自動帶上"
