#!/usr/bin/env bash
# 部落格教學文的截圖：跑 e2e/shots/<名稱>.shots.ts，輸出到 ../docs/blog-drafts/<名稱>/<語系>/（docs 不進版控）。
# 用法（在 frontend/）：
#   pnpm shots roster-guide                                    本機起整套環境（同 pnpm e2e）再拍
#   E2E_SKIP_BUILD=1 pnpm shots roster-guide                   沿用現有 .next
#   SHOTS_BASE_URL=https://kawa.homes pnpm shots roster-guide  直接拍正式站（備用：本機環境起不來時；預設拍本機）
#   pnpm shots                                                 全部拍
# 其餘參數原樣交給 `playwright test`（例如 --grep en）。說明見 ARCHITECTURE.md「E2E」的截圖一段。
set -euo pipefail
cd "$(dirname "$0")/.."
FRONTEND=$PWD

args=()
if [ $# -gt 0 ] && [[ "$1" != -* ]]; then
    if [ ! -f "e2e/shots/$1.shots.ts" ]; then
        echo "✗ 沒有 e2e/shots/$1.shots.ts，現有：" >&2
        ls e2e/shots/*.shots.ts 2>/dev/null | sed -E 's|.*/(.*)\.shots\.ts|  \1|' >&2
        exit 1
    fi
    args+=("shots/$1.shots.ts")
    shift
fi
args+=("$@")

# WSL 沒有中日文字型：截圖會是方框、寬度也不準。借 Windows 的字型（已自己設 FONTCONFIG_FILE 就不動）
if [ -z "${FONTCONFIG_FILE:-}" ] && [ -d /mnt/c/Windows/Fonts ]; then
    mkdir -p e2e/.deps
    cat >e2e/.deps/fonts.conf <<'XML'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <dir>/mnt/c/Windows/Fonts</dir>
</fontconfig>
XML
    export FONTCONFIG_FILE=$FRONTEND/e2e/.deps/fonts.conf
fi

SHOTS_OUT=$(cd .. && pwd)/docs/blog-drafts
export SHOTS_OUT
export E2E_CONFIG=e2e/shots.config.ts

if [ -n "${SHOTS_BASE_URL:-}" ]; then
    # 拍正式站：不起本機環境
    export E2E_BASE_URL=$SHOTS_BASE_URL
    LIBROOT=$FRONTEND/e2e/.deps/libroot/usr/lib/x86_64-linux-gnu
    [ -d "$LIBROOT" ] && export LD_LIBRARY_PATH="$LIBROOT${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
    exec pnpm exec playwright test -c "$E2E_CONFIG" "${args[@]}"
fi
exec e2e/run.sh "${args[@]}"
