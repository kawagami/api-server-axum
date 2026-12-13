#!/usr/bin/env bash
# 前端慣例檢查（CI 的 frontend test job 會跑）。ESLint 管不到的部分：Tailwind class、檔案層級規則。
# 每條的理由見 ARCHITECTURE.md 對應章節；要破例就改這裡並寫明原因，不要繞過。
set -euo pipefail
cd "$(dirname "$0")/.."

fail=0
SRC=(app components libs hooks api types actions)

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

# --- 安全 ---
# `"use server"` 會把每個 export 登記成可從外部呼叫的 Server Action。helper（尤其收完整 URL 並自動
# 帶 token 的 libs/backend.ts）若帶這個 directive，被 client 誤 import 一次就是帶著 session 的代理。
forbid 'libs/ components/ hooks/ 不得標 "use server"（helper 改用 import "server-only"）' \
    "^[\"']use server[\"']" '^(app|api|actions)/'

# --- 資料層 ---
# base URL 只在 libs/backend.ts 拼：其餘一律傳 `/` 開頭的路徑給 publicApi / adminApi / memberApi / backendFetch。
# 例外：api/torrents.ts 拿 API_URL 當 API_PUBLIC_URL 的 fallback 組「給瀏覽器的」下載連結，不是拿來打後端
forbid '打後端一律走 libs/backend.ts（publicApi / adminApi / memberApi / backendFetch），不要自己拼 API_URL' \
    'process\.env\.API_URL\b' '^(libs/backend\.ts|api/torrents\.ts):'
# 路徑帶變數一律用 path`` 標籤（自動 encodeURIComponent、拒絕 . / ..）；沒有變數就用一般字串
forbid '後端路徑帶變數要用 path`...`，不要直接傳樣板字串' \
    '(Api\.(get|post|put|patch|delete)(<[^(]*>)?\(|Api\.send\([^,]+,|backendFetch\([^,]+,)\s*`'
forbid 'types/ 一律從 barrel `@/types` 引入' "from ['\"]@/types/"

# client 元件直接呼叫 api/*.ts 的讀取（get*）＝讀取走 Server Action：client 端一次只送一個，
# 會和其他讀取、寫入互相排隊（`Promise.all` 也是逐筆送）。新的讀取改走 Route Handler + client 端 fetch
# （後台範本：app/api/admin/** + libs/admin-queries.ts），或由 Server Component 讀好當 props 傳下去。
# 下列是 2026-12-08 盤點時既有的「單次手動觸發、排隊影響小」用法；搬走就從清單刪掉（過期項目同樣會擋）。
CLIENT_READ_ALLOW="
app/[locale]/(public)/food-log/food-log-client.tsx getFoodLogDays
app/[locale]/(public)/food-log/stats/stats-client.tsx getFoodLogStats
app/[locale]/(public)/portfolio/stock-history-table.tsx getPortfolioHistory
app/[locale]/(public)/vocab/vocab-client.tsx getVocabLeaderboard
app/[locale]/(public)/vocab/vocab-client.tsx getVocabMe
app/[locale]/(public)/vocab/vocab-client.tsx getVocabMistakes
app/admin/(main)/blog-comments/blog-comments-client.tsx getAllBlogComments
app/admin/(main)/blogs/blogs-client.tsx getAdminBlogs
app/admin/(main)/gov_tenders/gov-tenders-client.tsx getGovTenders
app/admin/(main)/gov_tenders/gov-tenders-client.tsx getGovTenderTypes
app/admin/(main)/logs/logs-client.tsx getLogTrace
app/admin/(main)/messages/messages-client.tsx getContactMessages
app/admin/(main)/passkeys/page.tsx getPasskeys
app/admin/(main)/vocab/vocab-admin-client.tsx getAdminVocabWords
app/admin/login/page.tsx getPasskeys
app/[locale]/(public)/blogs/[id]/comment-section.tsx getBlogComments
"
client_reads=$(grep -rlE "^[\"']use client[\"']" app components hooks libs --include='*.ts' --include='*.tsx' | sort \
    | xargs perl -0777 -ne 'while (/import\s*\{([^}]*)\}\s*from\s*["\x27]\@\/api\/[^"\x27]+["\x27]/g) {
        for my $n (split /,/, $1) { $n =~ s/^\s+|\s+$//g; $n =~ s/\s+as\s+.*//s; print "$ARGV $n\n" if $n =~ /^get[A-Z]/ } }')
allowed=$(echo "$CLIENT_READ_ALLOW" | sed '/^$/d' | sort)
new_reads=$(comm -23 <(echo "$client_reads" | sed '/^$/d' | sort) <(echo "$allowed"))
stale=$(comm -13 <(echo "$client_reads" | sed '/^$/d' | sort) <(echo "$allowed"))
if [ -n "$new_reads" ]; then
    echo "✗ client 元件不要直接呼叫 api/*.ts 的讀取（Server Action 會排隊），改走 Route Handler（理由見本腳本 CLIENT_READ_ALLOW 上方）"
    echo "$new_reads" | sed 's/^/    /'
    fail=1
fi
if [ -n "$stale" ]; then
    echo "✗ CLIENT_READ_ALLOW 有過期項目（已不再這樣用），從清單刪掉"
    echo "$stale" | sed 's/^/    /'
    fail=1
fi

# client 端呼叫的 api/*.ts 寫入（非 get*）一律回 ActionResult：Server Action 丟出的錯誤在 production
# 會被 Next 剝掉 status / errorData，client 只剩通用訊息（理由見 libs/api-error.ts）。呼叫端用 callAction。
# 掃描範圍：標 "use client" 的檔案＋hooks/（hooks 多半沒有 directive，但只在 client 用）
client_writes=$( { grep -rlE "^[\"']use client[\"']" app components hooks libs --include='*.ts' --include='*.tsx'; ls hooks/*.ts; } | sort -u \
    | xargs perl -0777 -ne 'while (/import\s*\{([^}]*)\}\s*from\s*["\x27]\@\/api\/([^"\x27]+)["\x27]/g) { my $m=$2;
        for my $n (split /,/, $1) { $n =~ s/^\s+|\s+$//g; next if $n =~ /^type\s/; $n =~ s/\s+as\s+.*//s;
            print "$m $n\n" if $n =~ /^[a-z]/ && $n !~ /^get[A-Z]/ } }' | sort -u)
not_result=$(echo "$client_writes" | sed '/^$/d' | while read -r mod name; do
    perl -0777 -ne "exit(!(/export\s+async\s+function\s+$name\b.*?\)\s*:\s*Promise<(\w+)/s && \$1 eq 'ActionResult'))" "api/$mod.ts" \
        || echo "api/$mod.ts $name"
done)
if [ -n "$not_result" ]; then
    echo "✗ client 端呼叫的 api 寫入要回 Promise<ActionResult>（server 端用 runAction 包、client 端用 callAction 接）"
    echo "$not_result" | sed 's/^/    /'
    fail=1
fi

# --- 樣式 ---
forbid '色名只用 primary-* / neutral-*（語意色另有列管）' '\b(bg|text|border|ring|from|to|via|fill|stroke)-(gray|slate|zinc|indigo)-[0-9]'
forbid '焦點樣式走 globals.css 的全域 :focus-visible，元件不要自寫' '\bfocus:(ring|outline|border)'
forbid '`admin-sticky-head` 只能出現在 AdminTableContainer（用 stickyHead / fill prop）' \
    'admin-sticky-head' '^components/admin/admin-table-container\.tsx:'

# --- api/ 分兩層（理由見 ARCHITECTURE.md「API 請求分層」）---
# api/<資源>.ts         資料存取層：import "server-only"，Server Component / Route Handler / action 共用
# api/<資源>.actions.ts  "use server"：只放 client 會呼叫的函式 —— 這份清單就是對外開放的 Server Action 範圍
for f in api/*.ts; do
    case "$f" in
        *.actions.ts)
            if ! head -1 "$f" | grep -qE "^[\"']use server[\"'];?$"; then
                echo "✗ $f 第一行必須是 \"use server\""
                fail=1
            fi ;;
        *)
            if ! head -1 "$f" | grep -qE "^import [\"']server-only[\"'];?$"; then
                echo "✗ $f 第一行必須是 import \"server-only\"（client 要呼叫的放 ${f%.ts}.actions.ts）"
                fail=1
            fi ;;
    esac
done

# client 端只能從 *.actions 引入值（型別可以 import type 自資料存取層）。server-only 會讓 build 失敗，這裡先給清楚的訊息
client_files=$( { grep -rlE "^[\"']use client[\"']" app components hooks libs --include='*.ts' --include='*.tsx'; ls hooks/*.ts; } | sort -u)
bad_client=$(echo "$client_files" | xargs perl -0777 -ne 'while (/import\s*(type\s*)?\{[^}]*\}\s*from\s*["\x27](\@\/api\/[\w-]+)["\x27]/g) { print "$ARGV $2\n" unless $1 }')
if [ -n "$bad_client" ]; then
    echo "✗ client 端不要從資料存取層 api/<資源>.ts 引入函式，改從 api/<資源>.actions.ts（型別用 import type）"
    echo "$bad_client" | sed 's/^/    /'
    fail=1
fi

# *.actions.ts 的每個 export 都要有人用：沒人呼叫的 action 仍是可被外部呼叫的入口，用不到就刪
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
