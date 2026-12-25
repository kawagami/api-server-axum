#!/usr/bin/env bash
# 前端慣例檢查（CI 的 frontend test job 會跑）。ESLint 管不到的部分：Tailwind class、檔案層級規則。
# 每條的理由見 ARCHITECTURE.md 對應章節；要破例就改這裡並寫明原因，不要繞過。
set -euo pipefail
cd "$(dirname "$0")/.."

fail=0
SRC=(app components libs hooks api types runtime i18n)

# 用法: forbid <說明> <grep -E pattern> [允許的檔案 regex]
forbid() {
    local rule="$1" pattern="$2" allow="${3:-^$}"
    local hits
    hits=$(grep -rnE "$pattern" "${SRC[@]}" --include='*.ts' --include='*.tsx' 2>/dev/null | grep -vE "$allow" || true)
    if [ -n "$hits" ]; then
        echo "✗ $rule"
        echo "$hits" | sed 's/^/    /' | cut -c1-200
        fail=1
    fi
}

# --- 資料層 ---
# 登入 token、401 導頁、逾時都在 libs/backend.ts 處理，自己 fetch 就全漏掉
forbid '打後端一律走 libs/backend.ts（publicApi / adminApi / memberApi），不要自己 fetch /api/backend' \
    'fetch\(.*/api/backend' '^libs/backend\.ts:'
# 路徑帶變數一律用 path`` 標籤（自動 encodeURIComponent、拒絕 . / ..）；沒有變數就用一般字串
forbid '後端路徑帶變數要用 path`...`，不要直接傳樣板字串' \
    '(Api\.(get|post|put|patch|delete)(<[^(]*>)?\(|Api\.send\([^,]+,)\s*`'
forbid 'types/ 一律從 barrel `@/types` 引入' "from ['\"]@/types/"

# 元件呼叫的 api/*.ts 寫入（get* / find* / search* 以外）一律回 ActionResult：失敗要當成回傳值處理，漏接就是沒反應的按鈕
# （理由見 libs/api-error.ts）。呼叫端用 callAction。
writes=$(grep -rlE "@/api/" app components hooks libs --include='*.ts' --include='*.tsx' \
    | xargs perl -0777 -ne 'while (/import\s*\{([^}]*)\}\s*from\s*["\x27]\@\/api\/([^"\x27]+)["\x27]/g) { my $m=$2;
        for my $n (split /,/, $1) { $n =~ s/^\s+|\s+$//g; next if $n =~ /^type\s/; $n =~ s/\s+as\s+.*//s;
            print "$ARGV $m $n\n" if $n =~ /^[a-z]/ && $n !~ /^(get|find|search)[A-Z]/ } }' | sort -u)
not_result=$(echo "$writes" | sed '/^$/d' | while read -r file mod name; do
    case "$file" in */actions.ts) continue ;; esac   # 頁面自己的 actions.ts 就是包裝層
    perl -0777 -ne "exit(!(/export\s+async\s+function\s+$name\b.*?\)\s*:\s*Promise<(\w+)/s && \$1 eq 'ActionResult'))" "api/$mod.ts" \
        || echo "$file → api/$mod.ts $name"
done)
if [ -n "$not_result" ]; then
    echo "✗ 元件呼叫的 api 寫入要回 Promise<ActionResult>（放 api/<資源>.actions.ts 用 runAction 包、呼叫端用 callAction 接）"
    echo "$not_result" | sed 's/^/    /'
    fail=1
fi

# --- 樣式 ---
forbid '色名只用 primary-* / neutral-*（語意色另有列管）' '\b(bg|text|border|ring|from|to|via|fill|stroke)-(gray|slate|zinc|indigo)-[0-9]'
forbid '焦點樣式走 globals.css 的全域 :focus-visible，元件不要自寫' '\bfocus:(ring|outline|border)'
forbid '`admin-sticky-head` 只能出現在 AdminTableContainer（用 stickyHead / fill prop）' \
    'admin-sticky-head' '^components/admin/admin-table-container\.tsx:'

# --- 沒人用的 api 包裝 ---
# *.actions.ts 的每個 export 都要有人 import，用不到就刪
for f in api/*.actions.ts; do
    mod=$(basename "$f" .ts)
    for fn in $(grep -oP 'export async function \K\w+' "$f"); do
        # -z：整檔當一行比對，多行的 import { … } 也抓得到
        if ! grep -rqzP "import\s*\{[^}]*\b$fn\b[^}]*\}\s*from\s*[\"']@/api/$mod[\"']" app components hooks libs --include='*.ts' --include='*.tsx'; then
            echo "✗ $f 的 $fn 沒有任何地方 import（用不到的 action 就刪掉）"
            fail=1
        fi
    done
done

if [ "$fail" -ne 0 ]; then
    exit 1
fi
echo "✓ conventions OK"
