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
# 帶 token 的 adminRequest / memberRequest）若帶這個 directive，被 client 誤 import 一次就是 SSRF。
forbid 'libs/ components/ hooks/ 不得標 "use server"（helper 改用 import "server-only"）' \
    "^[\"']use server[\"']" '^(app|api|actions)/'

# --- 資料層 ---
# 例外：fetch 封裝本身，以及要自己讀回應寫 cookie 的認證 Route Handler（app/api/auth、app/auth/callback）
forbid '打後端一律走 api/*.ts（fetchApi / adminRequest / memberRequest），不要直接 fetch(API_URL)' \
    '\bfetch\(`?\$\{?(process\.env\.)?API_URL' '^(libs/(fetchApi|createAuthRequest)\.ts|app/(api/auth|auth)/.*route\.ts):'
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
components/blogs/comments/comment-section.tsx getBlogComments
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

# --- 樣式 ---
forbid '色名只用 primary-* / neutral-*（語意色另有列管）' '\b(bg|text|border|ring|from|to|via|fill|stroke)-(gray|slate|zinc|indigo)-[0-9]'
forbid '焦點樣式走 globals.css 的全域 :focus-visible，元件不要自寫' '\bfocus:(ring|outline|border)'
forbid '`admin-sticky-head` 只能出現在 AdminTableContainer（用 stickyHead / fill prop）' \
    'admin-sticky-head' '^components/admin/admin-table-container\.tsx:'

# --- 每個 api/*.ts 都必須是 "use server" ---
for f in api/*.ts; do
    if ! head -1 "$f" | grep -qE "^[\"']use server[\"'];?$"; then
        echo "✗ $f 第一行必須是 \"use server\"（api/ 一律是 Server Action 檔）"
        fail=1
    fi
done

if [ "$fail" -ne 0 ]; then
    exit 1
fi
echo "✓ conventions OK"
