# kawa-web frontend — 架構與慣例

> 功能清單、本地開發與部署流程見同目錄 `README.md`；本檔只寫**現行規則與理由**、踩過的坑與已知技術債。事件經過與日期在 git 歷史，不寫在這裡。
> 對戰遊戲的 WS 協定在 monorepo 根 `protocol/games-wire.md`、檔案直傳在 `protocol/transfer-wire.md`（前後端唯一契約）。
> 引用 `docs/**` 的連結指向**不進版控**的本機文件，只當備查；要長期成立的結論一律寫在本檔本文。

> ⚠️ **2026-12-25 起 production 不跑 Next.js，改由 `rust-frontend/` 送出**（同一份 React 原始碼）。讀本檔時要分兩種：
> - **元件、樣式、互動、遊戲與工具的規則**：兩邊都適用。
> - **Next.js 伺服器的行為**（`proxy.ts`、Server Component / Server Action、Data Cache 與 `updateTag`、`next/image`、Route Handler、standalone）：只適用 `pnpm dev:next` 與退回 Next.js 版時；production 的對應做法見 `rust-frontend/README.md`。
>
> 改完要用 `E2E_RUST=1 pnpm e2e` 測 production 那一版。

---

## 專案概述

個人部落格 + 工具整合平台。原始碼照 Next.js 16 App Router 的結構寫，後端為 Rust Axum（`https://api.kawa.homes`）。

---

## 架構慣例

### Server / Client 邊界

- **Server Component**：預設，不需任何指令。頁面（`page.tsx`）、layouts、`components/` 皆預設 server-side
- **Client Component**：需互動狀態時標 `"use client"`（hooks、事件處理、context 消費）
- **`"use server"`**：只用在 Server Action 檔（`api/*.actions.ts`、colocate 的 `actions.ts`），絕對不加在 component、page 或 `api/<資源>.ts` 頂部
- 不要在 Server Component 裡用 `useState` / `useEffect`

### API 請求分層

```
api/<資源>.ts         ← 資料存取層，一個資源一檔，named exports。import "server-only"
api/<資源>.actions.ts ← 該資源給 client 呼叫的 Server Action（"use server"）。沒有 client 呼叫就沒有這支
libs/backend.ts       ← 打後端的唯一入口：publicApi / adminApi / memberApi + backendFetch（server-only，不是 "use server"）
libs/backend-path.ts  ← path`` 標籤（encode 路徑參數）、withQuery（純函式，有測試）
libs/api-error.ts     ← ApiError 型別 + createApiError / apiErrorStatus / apiErrorMessage / runAction / callAction
libs/admin-route.ts   ← 後台讀取 Route Handler 的共用殼 adminJson()（server-only）
libs/admin-queries.ts ← 後台讀取的 client 端版本（打 app/api/admin/**，client-only）
types/index.ts        ← 後端 API 共用型別（barrel）
types/generated/      ← 由後端 struct 自動產生（ts-rs），不要手改
```

- **API 型別的權威是後端 struct**：`types/generated/` 由後端 `cargo test export_bindings` 產生（進版控，後端 CI 比對），`types/{resource}.ts` 只取前端慣用的別名（`ImageRecord` → `Image`），或放後端沒有對應 struct 的型別。欄位要改、說明要補都改後端，規則見 `backend/ARCHITECTURE.md`「前端型別由 ts-rs 產生」
- **一個資源一檔**：同資源的 CRUD 全放同檔 named exports（例：`api/food-log.ts`）
- **`libs/backend.ts` 三個 client**：`publicApi`（不帶 token、10s、可用 `next: { revalidate, tags }`；**非 GET 自動轉發訪客 IP**，GET 不轉以免快取按 IP 分裂）、`adminApi`（`session` cookie、30s、no-store、轉發 IP，401 → `/admin/login?redirect=<referer 路徑>`）、`memberApi`（`access_token`，401 → `/{locale}/login`）。403 不導頁，照一般錯誤丟出
  - **只收 `/` 開頭的路徑**（`ApiPath`），base URL 在 `backendFetch` 內拼；**路徑帶變數一律 `` path`/blogs/${id}` ``**（`encodeURIComponent`，`.` / `..` / 空字串直接丟錯）。query 用 `{ query: { page, tag } }`：`null` / `undefined` / 空字串略過、`0` / `false` 照送（「false 就不送」在呼叫端寫 `x || undefined`）。JSON body 用 `{ json }`，FormData 用 `{ body }`
  - **`get / post / put / patch / delete<T>()` 回應必須是 JSON**：2xx 沒 body 或 parse 不了就丟 ApiError（不帶 status），**不會回 null 冒充 T**，所以呼叫端不要補 `?? { data: [], total: 0 }`。後端回 204 的寫入用 **`send(method, path, opts)`**（不讀 body）。後端慣例：有資料的回 JSON、純寫入回 204
  - 認證 Route Handler（`app/api/auth/**`、OAuth callback）要自己讀狀態碼、寫 cookie，用 `backendFetch(method, path, { json, token, forwardIp })` 拿原始 Response（同樣有逾時，預設 10s）。**OAuth callback 要傳 `timeoutMs: AUTH_TIMEOUT_MS` 並 try/catch 導回 `/login?error=oauth_failed`**：exchange 後端還要打 provider 的 API，10s 斷線時後端 handler 被 drop、不留 log，使用者只看到空白 500（2026-12-22 事故）
  - conventions 腳本擋：`process.env.API_URL` 只准出現在 `libs/backend.ts`（與 `api/torrents.ts` 組給瀏覽器的下載連結）、呼叫 client 時直接傳樣板字串（要用 `path`）。`proxy.ts` 不在掃描範圍，它自己打後端（逾時與快取需求不同）
- **資料存取層與 Server Action 分檔**：`"use server"` 會把每個 export 登記成可從外部呼叫的 action，所以只有 client 真的會呼叫的才放進 action 檔，這份清單就是對外開放的範圍
  - `api/<資源>.ts`：`import "server-only"`，讀寫都在這、失敗丟 ApiError、**不碰快取失效**。Server Component、Route Handler、action 都呼叫它
  - `api/<資源>.actions.ts`：`"use server"`，**只放 client 會呼叫的**。以 `import * as blogs from "@/api/blogs"` 引入同名函式；寫入用 `runAction` 包成 `ActionResult`，`updateTag` / `revalidatePath` 也在這層；client 會呼叫的讀取（`CLIENT_READ_ALLOW` 那些）寫成一行轉呼叫
  - client 端從 `@/api/<資源>.actions` 引入函式、型別用 `import type` 自 `@/api/<資源>`（type-only import 編譯後消失，不會把 server-only 帶進 client）
  - server 端要「失敗也照樣渲染」的頁面自己 `runAction(() => getX())`（例：`food-log/stats/page.tsx`）
  - conventions 腳本擋：兩種檔的第一行、client 端從資料存取層引入值、`*.actions.ts` 有 export 沒人 import（用不到的 action 仍是對外入口，刪掉）
  - colocate 在頁面旁的 `actions.ts`（users / roles / settings / ws、contact、convert-text）維持原樣：只有該頁用，或是 `useActionState` 表單
- ⚠️ **`libs/backend.ts` 是 `import "server-only"`，絕對不要改成 `"use server"`**：`"use server"` 會把 export 登記成 Server Action（server 會受理呼叫），而它自動帶 session token —— 等於一支「帶著別人 session 的代理」。`server-only` 讓誤 import 直接 build 失敗；conventions 腳本也擋 `libs/` / `components/` / `hooks/` 出現 `"use server"`
- **後台 client 端的讀取走 Route Handler，不走 Server Action**：Next 在 client 端**一次只送一個 Server Action**（Next 文件 server-actions「Sequential dispatch」），輪詢、載入更多、切篩選會和寫入互相排隊，`Promise.all` 也是逐筆送。`app/api/admin/**/route.ts` 各包一支 `api/*.ts` 的讀取（`libs/admin-route.ts` 的 `adminJson`：`unstable_rethrow` 讓 adminApi 的 401 redirect 照常變成 307、其餘錯誤沿用後端狀態碼 + `errorData`；參數白名單、列舉值不合法就當沒給），client 端 `libs/admin-queries.ts` 提供**同名同簽名**的函式（`fetch(..., { redirect: "manual" })`，307 時自己導去 `/admin/login?redirect=`，不白抓登入頁 HTML），元件只換 import 來源
  - **不做通用代理**（那等於把 adminApi 開成 endpoint）；寫入照舊走 Server Action
  - 仍走 Server Action 的既有讀取列在 `check-conventions.sh` 的 `CLIENT_READ_ALLOW`（沒有輪詢、排隊影響小，碰到再搬）。**新的不准再加**，搬走就從清單刪（過期項目同樣會擋）
  - 前台的 client 讀取同理走 Route Handler（例：`app/api/vocab/daily/route.ts`）
- **`api/github.ts` 是唯一手寫 `fetch(` 的 api 檔**：它打 GitHub 公開 API 而非自家後端，套不上 `publicApi`。同樣 `server-only`；失敗一律回空陣列（`/changelog` 顯示空狀態），不讓 GitHub 掛掉變成整頁 500
- **分頁端點的 api 函式一律回整包 `PaginatedResponse<T>`，不在 api 層解包成陣列**：解包等於替所有呼叫端丟掉 `total`。消費端直接把函式當 fetcher 餵給 `usePagedList`

### 環境變數

- `process.env.API_URL`：後端 base URL（server-side only；production 是 docker 內網 `http://backend:3000`，見 `deploy/docker-compose.yml`）
- `process.env.API_PUBLIC_URL`：後端**公開** base URL（`https://api.kawa.homes`），拼給瀏覽器直接打的連結用（如 torrent 下載連結）；沒設 fallback `API_URL`（本地開發兩者相同）
- `process.env.WS_URL`：WebSocket URL（server-side 讀，經 WsProvider 的 `wsUrl` prop 傳給 client；**不用 `NEXT_PUBLIC_`**，避免 build 時烤進 bundle）
- `process.env.JWT_SECRET`：JWT 驗證用，不暴露前端
- `process.env.GITHUB_REPO`：`/changelog` 的資料來源 repo（`owner/name`）。**沒設時 fallback `kawagami/api-server-axum`**；設成**空字串 = 關閉這頁**（`/changelog` 404、`/about` 不顯示入口、sitemap 不收錄）—— 商家 instance 共用同一份 image，不該顯示 kawa 的 commit 紀錄
- 以上全部 runtime 注入（docker-compose `env_file`），image 內不烤 .env

### 認證

- **身份中文命名**：`user`（後台 RBAC 帳號）面向使用者一律稱 **「管理員」**；`member`（OAuth 前台使用者）一律稱 **「會員」**；`role` 稱「角色」。程式碼變數、API 路徑、cookie 名稱維持英文，命名共識只套用在中文文案
- Admin JWT 存在 `session` cookie；member OAuth token 存在 `access_token`（1 小時）+ `refresh_token`（30 天），效期與旗標的唯一設定來源是 `libs/member-session.ts`（admin 的是 `libs/admin-session.ts`）
- **會員 token 自動續期在 `proxy.ts`**：`access_token` 沒了或離過期 < 60 秒、且有未過期的 `refresh_token` 時，proxy 先打後端 `POST /oauth/refresh` 換新的一組，寫回 Set-Cookie，**並讓同一次 render 就讀到新 token**（否則這次以未登入身分跑，會員頁被 `memberApi` 的 401 導去登入頁）。router prefetch 不續期；續期失敗不刪 `refresh_token`（後端每次輪換 jti、舊的只留 60 秒寬限，更晚到的請求會失敗，刪了會蓋掉先到者剛寫的新 token），理由寫在 `refreshMemberTokens` 註解
  - **「同一次 render 讀到新 token」靠 `req.cookies.set` 必須在 `intlMiddleware(req)` 之前**：改 `req` 的 cookie 會同時改到 `req.headers`，next-intl 的 middleware（與 `rewriteToMissing`）都用官方 API `NextResponse.next/rewrite({ request: { headers } })` 把整份 request header 往下帶，新 token 就進到這次 render。以前另有 `forwardRequestCookies` 直接寫 Next 內部 header（`x-middleware-override-headers` / `x-middleware-request-cookie`）再轉發一次，2026-12-15 E2E 實驗證實多餘（拿掉它續期照樣成功；拿掉 `req.cookies.set` 才被導去登入頁）而刪除，不再依賴非公開 API。**升 Next / next-intl 後跑 `pnpm e2e --grep refresh_token`**（`auth.e2e.ts`）；失敗 = 會員續期後被踢去登入頁，先查 next-intl 是否還轉發 request header
- **Admin passkey 登入（WebAuthn）**：密碼登入的可選升級（密碼永遠保留）。登入頁（`app/admin/login/page.tsx`）三入口 —— Conditional UI（name 欄 `autoComplete="username webauthn"`，掛載即發起 discoverable 挑戰，autofill 選 passkey 即登入）、「使用 Passkey 登入」按鈕（modal 模式）、密碼登入成功後的升級提示卡（無 passkey 且未略過時顯示；略過寫 `localStorage.passkey_prompt_dismissed_at`，30 天內不再問）。登入前挑戰走同源代理 `app/api/auth/passkey/login/{begin,finish}/route.ts`（finish 成功寫 session cookie，比照 login）；登入後的註冊/列表/刪除走 `api/auth.ts`。管理頁 `/admin/passkeys`
  - ceremony 用 `@simplewebauthn/browser`，`optionsJSON` 一律傳後端回傳物件的 **`.publicKey` 內層**；`AbortError` / `NotAllowedError` 是取消不是錯誤（StrictMode double-effect 也會觸發）要吞掉
  - **login/finish 失敗分兩種狀態碼**：410 = 挑戰過期（5 分鐘）或已用過，Conditional UI 靜默重掛一輪、按鈕路徑顯示「驗證逾時，請再試一次」；401 = 簽章不過 / passkey 已在後台刪除，一律顯示錯誤（當成過期重試的話，裝置上還留著已刪 passkey 的人選了之後畫面毫無反應）。`libs/admin-session.ts` 的 `loginFailure` 要原樣透傳 410。401 文案要提示「已刪除就改用密碼」，不能叫人「再試一次」
  - begin 失敗（多半是限流）時使用者還沒動作，autofill 不跳錯；begin 的錯誤物件也要帶 status，否則限流只會顯示籠統的「登入失敗」
  - 本機用 CDP `WebAuthn.addVirtualAuthenticator`（`automaticPresenceSimulation`）可跑完整流程，但虛擬驗證器會**自動完成 Conditional UI**（真瀏覽器要使用者點選），測按鈕路徑前要先拔掉驗證器、頁面掛好再插回（`getCredentials` → `addCredential`）。已寫成 `e2e/admin-passkey.e2e.ts`（建立、按鈕登入、自動填入登入），改登入頁或升 `@simplewebauthn/browser` / `webauthn-rs` 後跑 `pnpm e2e admin-passkey`；系統視窗與 autofill 選單仍要真裝置看
- `proxy.ts` 保護 `/admin/*` 與 `/{locale}/` 下的 `dashboard`、`profile`、`food-log`（`memberPaths`；功能的設定子頁由所屬 prefix 涵蓋，不另列）；admin 未登入 → `/admin/login`，member 未登入 → `/{locale}/login`
- 401 回應由 `adminApi` / `memberApi` 統一處理並 redirect 到對應 login
- **已登入管理員打開 `/admin/login` 由 proxy 導走**（`?redirect=` 或 `/admin`）。⚠️ 判斷「已登入」**不能只驗 JWT 簽章**：後端撤銷的 session（別處登出、改密碼、帳號被刪）JWT 仍有效，導去 `/admin` 後 401 又導回登入頁，兩頁無限互跳 —— 所以 `hasLiveAdminSession` 簽章過了還打一次 `/admin/auth/me`（1.5s 逾時，失敗一律顯示登入頁）；`?redirect=/admin/login` 也要改成 `/admin`，否則導回自己
- **已登入會員打開 `/{locale}/login` 也由 proxy 導走**（`?redirect=` 或 `/{locale}/dashboard`）。這裡**只驗 JWT 就夠**：`isMemberToken` 的條件與後端 `authorize_member` 一致（簽章 + 未過期 + role=member + 數字 sub，後端不查 DB），判定有效的後端不會回 401。放在會員 token 續期之後。登出（`actions/auth.ts`）導去 `/{locale}/login` 要帶語系前綴（導去裸 `/login` 網址列會停在 `/login`）
- **proxy 的轉址一律走 `proxy.ts` 的 `redirect()`（帶 `Cache-Control: private, no-store`），不要直接 `NextResponse.redirect`**：Chromium 上一頁 / 下一頁直接用 HTTP 快取、過期也不驗證，沒帶 Cache-Control 的 307 被存起來後，未登入時留下的「會員頁 → 登入頁」會在登入後被拿出來用，登入頁再導回會員頁又吃到同一筆 → `ERR_TOO_MANY_REDIRECTS`（2026-12-19 Brave 線上事故）。⚠️ Playwright 只要 `page.route` 攔請求就會關掉 HTTP 快取，fixtures 的 `page` 重現不了，該測試自己開沒攔截的 context。next-intl 自己發的補語系前綴 307（`/food-log` → `/zh-TW/food-log`）同樣沒帶 Cache-Control，但歷史紀錄存的是轉址後的網址、上一頁不會去要無前綴網址，所以刻意不補；**改 `localePrefix` 讓無前綴網址會留在歷史紀錄時要補**
- member 登入保留目標頁：proxy 導向時帶 `?redirect=<原路徑>`，login 頁轉給 `/api/auth/{provider}` 寫入短效 httpOnly cookie `post_login_redirect`，OAuth callback 讀取後回跳。open-redirect 防護：admin 登入頁、`/api/auth/{provider}`、OAuth callback 與 proxy 共用 `libs/safe-redirect.ts` 的 `safeRedirectPath`。**不要自己寫 `startsWith('/') && !startsWith('//')`**：`/\evil.com`（瀏覽器把 `\` 當 `/`）與 `/<tab>/evil.com`（URL 解析先剝掉 tab／換行）都會跳到外站。**新增 OAuth provider 按鈕時，onClick 須比照 google 傳 `redirectTo`**

### i18n（next-intl v4）

- 支援語言：`zh-TW`（預設）、`ja`、`en`
  - 舊網址 `/zh-CN/*` 由 `next.config.mjs` 301 到同路徑的 `/zh-TW/*`（已被搜尋引擎收錄，別拿掉）；殘留的 `NEXT_LOCALE=zh-CN` cookie 不是合法 locale，next-intl 會忽略並改看 Accept-Language
  - `ja.json` 的標點慣例：括號、冒號用全形（`（）`、`：`）。語音相關的 `speechLang` 是 `ja-JP`（`Farm` / `HourlyChime` / `Sedentary` 三處）
- 前台路由加 locale prefix（`/{locale}/blogs/[id]`）；Admin（`/admin/*`）、API（`/api/*`）、OAuth（`/auth/*`）**不加**
- 翻譯字串放 `messages/*.json`，namespace 對應元件。Server Component 用 `getTranslations('Namespace')`；Client Component 用 `useTranslations('Namespace')`
- 新增翻譯：`messages/zh-TW.json`、`ja.json`、`en.json` 同步加 key（縮排 2 空白）
- **client 端 messages 按 segment 分送**：`app/[locale]/layout.tsx` 只把**全站共用**的 namespace 交給 `NextIntlClientProvider`（`libs/i18n-scopes.ts` 的 `globalMessages`），功能專屬的（`Colony` / `Farm` / `FgoPlanner` / `Vocab` …）由該 segment 的 `layout.tsx` 以 `<ScopedMessages segment="…">`（`components/i18n/`）補回。整份字典每頁都送會讓 HTML 多出約一半
  - 巢狀 `NextIntlClientProvider` 的 `messages` 是**整份取代**不是合併，所以由 client 端的 `MergeMessages` 用 `useMessages()` 與父層合併 —— server 只送該 segment 那幾個 namespace
  - 新增 namespace：全站共用的什麼都不用做；只有某功能用的加進 `SCOPED_MESSAGES` 對應 segment，該 segment 沒有 layout 就新建一支掛 `<ScopedMessages>`
  - 漏補是**靜默失敗**（client 畫面顯示 `Namespace.key` 原文，build 照過）。`libs/i18n-scopes.test.ts` 檢查：每個 segment 都有掛 `<ScopedMessages>` 的 layout、scoped namespace 只在提供它的 segment（或 `SHARED_DIRS` 列明的共用目錄）裡被 `useTranslations`、跨 segment 相對 import 時引用方涵蓋被引用方的 namespace
  - Server Component 讀的是 `i18n/request.ts` 的完整字典，不受這層影響
- 公開頁的 `Link` / `redirect` / `useRouter` 從 `@/i18n/navigation` 引入（自動帶 locale），不用 `next/link`；Admin 元件用 `next/link`
- **前台不留寫死的中文**。**server action 不要回傳中文訊息**（那裡拿不到使用者語系），回 `messageKey` 讓 client 翻（見 `tools/convert-text/actions.ts`）。語音內容與 `SpeechSynthesisUtterance.lang` 也跟著語系走
- **不要把後端錯誤訊息印給前台使用者**：後端訊息全是寫死繁中。一律用 `libs/api-error.ts` 的 `apiErrorStatus(e)` 依 status 分流到自己 namespace 的 key（409=已存在、422=`errorInvalid`、其餘 `errorSave`）。後端回應的 `code` 只是 HTTP 狀態碼、不是機器可讀原因，別拿來做更細的分支
- **後端回的資料標籤同理**：中文常數標籤不要直接渲染，一律用 value 當 i18n key、後端 label 只當未知 key 的 fallback
- `app/layout.tsx` 的 metadata 走 `generateMetadata` + `getTranslations('Home')`：**不要寫死 description**（沒自帶 description 的頁面會繼承它）。`WsProvider` 掛在 `NextIntlClientProvider` 之外拿不到 `useTranslations`，斷線橫幅文案由 root layout 以 `lostLabel` prop 餵進去（同 `ThemeButton` 的 `labels`）
- `<html lang>` 用 `getLocale()`，**不要寫死 `zh-TW`**。`(public)/not-found.tsx`（有 Header/Footer）只接頁面裡呼叫的 `notFound()`（HTTP 200，見下方「`notFound()` 在 (public) 下回 200」）；**打錯的網址與 proxy 判定不存在的頁面都落到 `app/not-found.tsx`**（真 404、沒有 Header/Footer，是最常被看到的那一頁）。它走 `getTranslations('NotFound')`，語系靠 intl middleware 的 header；只有根層 not-found 能 export metadata
- **前台日期顯示**：一律用 `libs/public-datetime.ts`（`formatSiteDate(value, locale, options)` 時區釘死台北、輸出已過 `plainSpaces`；`taipeiDate()` 給台北日 `YYYY-MM-DD`，與後端 `taipei_today()` 對齊，判斷同一天也用它）。locale 跟隨語系，**不要**寫死 `toLocaleString('zh-TW')`，也不要自己 `new Intl.DateTimeFormat(…, { timeZone })`
  - ⚠️ **SSR 過、client 又重算的時間字串要過 `plainSpaces`**（`formatSiteDate` 已內含）：Node 與瀏覽器的 ICU 版本不同，同一組參數吐出的空白字元不一樣（U+2009 / U+202F / 一般空格），差一個字元 React 就報 #418，時區與 locale 釘死也擋不住
  - **日期＋星期不能一起格式化**：Node 與舊 Chromium 差在有沒有空白，`plainSpaces` 救不了，用 `dateWithWeekday` 分開格式化再組成「12月3日（週四）」
  - **client component 的 state 初始值不要 `new Date()`**（server 在 UTC、瀏覽器在當地，算出的時刻不同就 #418）；要用 `useSyncExternalStore` + server snapshot 回 null（例：`hooks/useAlarm.ts`）
  - blog 卡片共用 `components/blogs/show-client-time.tsx`
- **前台數字（金額、數量）**：用 `libs/format-number.ts` 的 `formatInt`，locale 一律傳 `useLocale()` 的值。**不要寫不帶 locale 的 `n.toLocaleString()`**：server 與瀏覽器的預設語系不同，千分位符號不一樣就是 #418

### 全域狀態

- 深色模式走 `globals.css` 的 `@custom-variant dark (&:where(.dark, .dark *))`，`.dark` 掛在 `<html>` 上。優先序：使用者 `theme` cookie ＞ admin 設定 `default_color_mode`（light/dark/system）＞ 系統 `prefers-color-scheme`；`libs/color-mode.ts` 管 resolve/套用，ThemeButton 三態循環（亮→暗→跟隨預設=清 cookie）。瀏覽器原生元件（捲軸、下拉、日期欄、勾選框）靠同檔 `.dark { color-scheme: dark }` 變深，元件不必自己處理

---

## 樣式慣例

> 樣式全部集中在 `app/globals.css`（Tailwind v4，沒有 `tailwind.config.js`）。

### 色彩與對比

- **主題系統：runtime 切換、全站設定**。色階走 CSS variables（`:root`=forest 與 `[data-theme="ocean|sky|sunset|sakura|grape|mono"]` 共 7 套），`@theme` 的 `--color-primary-*` / `--color-neutral-*` 以 `rgb(var(--primary-500))` 引用（**不要**把色值直接寫進 `@theme`，那會讓 runtime 換主題失效）。主題值存後端 settings（`site_theme`），root layout 經 `getPublicSettings()` 設 `<html data-theme>`；`libs/site-theme.ts` 管常數/resolve
- 元件用色一律 `primary-*` 與 `neutral-*`，**不用** `gray` / `stone` / `blue` / `indigo` 等具體色名（conventions 腳本擋 `gray`/`slate`/`zinc`/`indigo`）
- **語意色保留**：紅=錯誤、`libs/badge-styles.ts` 的 HTTP method / log level 色、**橘／琥珀 = 警示或未知值**、**遊戲資產色**（棋盤木紋與棋子、阿瓦隆圓桌與任務卡、farm 作物與座位色）。這些不算違規，換成 `primary-*` 會失去語意
- **主色實心底（白字）一律 `bg-primary-700`、hover `bg-primary-800`**：`500` 上的白字 7 個主題有 5 個不到 4.5:1，`600` 仍有 3 個不及格，`700` 全部 ≥ 5.18。適用按鈕、選中的 chip／分頁、toast 等**有白字的實心底**；同字串的 `border-primary-*` 跟著 700。不另外加 `dark:bg-primary-500`。700 上的副標用 `text-primary-100`。沒有文字的主色塊（進度條、圓點）維持 500
- **淺色模式的彩色文字一律 `-700`（紅色 `-600`），深色模式 `-400`**：寫法固定 `text-primary-700 dark:text-primary-400`、`text-red-600 dark:text-red-400`；**沒寫 `dark:` 的話深色模式會直接用到 700，比原本更暗**。hover 同理。狀態色（green/amber/yellow/orange）也用 `-700`。例外：單字闖關的連擊／愛心特效（`COMBO_TIER`）刻意保留高彩度
  - 對比驗證法：無頭瀏覽器用 TreeWalker 走每個文字節點，前景色乘上祖先 opacity、底色往上找第一個不透明背景並疊加半透明層；腳本沒進版控，要重做照這個算法寫
  - **數字徽章別用 `opacity-70` 做次要感**：疊在主色底上會掉到 3～4，改 `font-normal` 區分
- **次要文字一律 `text-neutral-500 dark:text-neutral-400`**。**不要寫 `text-neutral-400 dark:text-neutral-500`**（方向反了，兩邊都不及格）；只寫 `text-neutral-500` 不帶 `dark:` 在深色只有 3.1:1。同一段 class 有 `hover:text-*` 時**也要補 `dark:hover:text-*`**，否則深色下 dark 的顏色會蓋掉 hover

### 通用

- **Tailwind 能用刻度就不用任意值**：v4 間距刻度是連續的（1 = 0.25rem，可帶 .5），`top-[50px]` 寫 `top-12.5`、`z-[70]` 寫 `z-70`。判斷以 Tailwind 的 `canonicalizeCandidates` 為準（VS Code IntelliSense 同一支）；有兩種等值寫法時它不提示，維持原樣即可
- **className 組合**：用 `libs/cn.ts` 的 `cn()`（3 行、無依賴），刻意**不裝** clsx / tailwind-merge。⚠️ `cn` **不處理 Tailwind 衝突覆寫**（`px-2` 與 `px-4` 同時出現時贏的是 CSS 產生順序），要覆寫就把該屬性從基礎樣式拿掉
- **輸入欄位樣式**：`libs/input-styles.ts` 是單一來源 —— `ADMIN_INPUT`（後台表單，不含 `w-full`）、`ADMIN_FILTER_INPUT`（後台篩選列）、`PUBLIC_INPUT`（前台**卡片內**）。尺寸差異用 `cn()` 疊，不開新常數。唯一例外 `contact/contact-form.tsx`（不在卡片上，底色跟頁面漸層走）
  - **觸控裝置的輸入框一律 16px**：`globals.css` 的 `@media (pointer: coarse)` 統一處理（iOS Safari 聚焦小於 16px 的欄位會放大整個畫面），元件照寫 `text-sm` 即可。要用更大的字就直接在元素上寫 `text-lg` 以上，規則會跳過
- 圖示庫 `lucide-react`；Logo `components/kawa-logo.tsx`（inline SVG 吃 var 跟主題變色）；favicon `app/icon.svg` 固定 forest 色
- Transition：**禁止全域 `* { transition: all }`**，互動元素個別掛 `transition-colors` / `transition-shadow`
- Hover scale 只用在塊級卡片/按鈕（上限 `hover:scale-105`），文字連結用變色 + underline
- RWD 斷點：`sm:` 開始展開，行動優先
- **日文換行**：`globals.css` 對 `:lang(ja)` 設 `word-break: auto-phrase`，否則片假名會斷在字中間
- **會折行的內容不要用 `inline-flex`**（表格 cell 尤其容易中）：`inline-flex` 只以**第一行**的基線參與外層行框，折到第二行就疊到下面的元素上。圖示 + 可能折行的文字要嘛走純 inline 流（圖示 `inline-block` + `align-[-2px]`），要嘛整個改 `flex`
- **焦點樣式（全站）**：`globals.css` 有一條全域 `:is(a,button,input,select,textarea,summary,[tabindex]):focus-visible` 的 outline。**元件不要自己寫 `focus:ring-*` / `focus:outline-*` / `focus:border-*`**（逐一補一定會漏，且會疊成雙層框；conventions 腳本擋 `focus:outline`）。SVG 由 `svg [tabindex]:focus:not(:focus-visible) { outline: none }` 統一處理（滑鼠點也會畫預設框）。有 `tabIndex` 的非原生元素自動吃到這條
- **點擊回饋（慢網路）**分三層，新功能照這個順序挑：
  1. **換頁**：`components/navigation-progress.tsx`（root layout）攔站內 `<a>` 點擊跑頂部進度條；150ms 內完成不顯示、20 秒保底收掉、跳過 `defaultPrevented` 的點擊。**`router.push` / `router.replace` 一律包 `navigateWithProgress(() => router.push(…))`**（同檔匯出）才有進度條；原生 GET 表單（整頁重載、不經 JS）沒有進度條，要用就自己補。例外：按鈕自己撐到換頁完成的（登入、登出、新增文章）。目標頁有 `loading.tsx` 且已預抓時骨架屏立刻出現，進度條不顯示是正常的。`useLinkStatus` 只能用在單一 `<Link>` 底下，做不到全域
  2. **按下**：`globals.css` 的 `:where(a, button, …):active { opacity: .7 }`（特異度 0，`disabled` / `aria-disabled` 不套）。這是全域互動樣式中唯一的一條（另一條是焦點框），不要再加
  3. **主動作按鈕**（送出／儲存／刪除確認／載入更多）用 `components/pending-button.tsx`：後台 `PendingButton`、前台 `PublicPendingButton`（走 `Common.slow`）。pending 時轉圈 + `pendingLabel`，**超過 8 秒換成「網路較慢，仍在處理…」**；用 `aria-disabled` + `aria-busy` 而不是 `disabled`（停用會丟焦點），重複點擊與 Enter 送出在 onClick 擋掉。**動作完成後要換頁的，`router.push` 用 `useTransition` 包住、pending 撐到新頁面出現**（例：後台登入），否則 API 一回來按鈕就恢復，看起來像沒按到。登出（後台側欄、前台 header）共用 `hooks/useLogout.ts`：同樣撐到登入頁出現，沒送達時顯示失敗（session 是 httpOnly cookie，client 刪不掉，人還在登入狀態）；不要寫回 `<form action={logout}>`，斷線時會整頁變 error boundary。版面 class 由呼叫端給。只給「被點的那一顆」：一組按鈕共用 `busy` 停用時，另存「按的是哪一顆」（例：單字闖關 `starting` / `sending` / `ending`），全部一起變淡等於沒回饋。**存完要 `router.refresh()` 再收表單／確認框的，兩者放進同一個 `startTransition`**（例：刪管理員），先收的話清單還是舊的，看起來像沒存進去。另一個 `disabled` 條件寫成 `disabled={!pending && !dirty}`，否則 pending 期間轉圈卻灰掉。**能樂觀更新的動作優先樂觀更新**（例：飲食紀錄快速新增）。刻意沒換的：自動存檔的 toggle（同一個 `isPending` 不知道點的是哪顆）、後台清單的搜尋（表格已有 `isPending` 淡化）、對戰遊戲（有自己的逾時）
- **一次性提示**：`components/toast.tsx` 的 `useToast()` + `<Toast toast={toast} />`，**前後台通用**（只吃字串、不碰 i18n）。**不要用 `alert()`**（lint 擋）。分工：行內動作回饋與成功訊息走 Toast，頁面層級的「載入／操作失敗」走 `ErrorBanner`
- **對話框**：置中彈窗一律用 `components/modal.tsx` 的 `<Modal label onClose dismissible size surface backdrop className />`，它包掉遮罩、`role="dialog"` / `aria-modal`、以及 `hooks/useDialog.ts` 的 Esc 關閉／焦點鎖／背景捲動鎖／關閉還原焦點。`dismissible={false}` 用在請求進行中。`className` 只放內距／捲動／排版，**底色圓角陰影寬度由元件給**。`surface` 分 `admin`（`dark:bg-neutral-900`）與 `public`（`dark:bg-neutral-800`）。**不收非置中的浮層**（抽屜、header 手機選單、命令面板、遊戲結局遮罩；文章圖片燈箱 `components/blogs/image-lightbox.tsx` 是全螢幕黑底、要左右滑換張，同樣自建並直接用 `useDialog`）
  - **開啟時的焦點用 `data-autofocus`，不要用 React 的 `autoFocus`**：`autoFocus` 在掛載時就先把焦點移進來，`useDialog` 記下的「關閉後要還的元素」會變成那個欄位，而且隨後又被「聚焦第一個」蓋掉
  - **`useDialog` 的 effect 只看 `open`，`onClose` 存在 ref 裡**：放進依賴陣列的話，呼叫端傳 inline 函式時父層一重繪就 cleanup 再重跑，正在打字的欄位焦點會被拉回第一格。**新寫類似 hook 時，回呼不要放進「掛載／卸載型」effect 的依賴陣列**
  - 常駐 DOM 靠 transform 滑出的 drawer，關閉時要加 `inert`，否則鍵盤仍可 Tab 進看不見的內容
- **破壞性操作的確認**：
  - **前台用「按兩次」**：第一次只上膛（字樣換成紅底「再按一次刪除／結束」），3 秒沒再按自動取消。不用 `window.confirm`：瀏覽器停用原生對話框時 `confirm()` 直接回 false、按了完全沒反應；刪除鈕常常本來就在對話框裡，再疊一層會一起被 Esc 關掉
  - **後台用 `components/confirm-dialog.tsx` 的 `<ConfirmDialog>`**。前台**沒有按鈕可以按兩次**的情境（FGO 開分享連結時問要不要取代）也用它：傳 `surface="public"`、`cancelLabel`（翻譯）、非刪除類用 `tone="primary"`
- **表單失敗時不能清空欄位 → 不要用 `<form action={fn}>`**：React 19 的 form action 送完（不論成功失敗）會自動 reset 非受控欄位。改 `onSubmit` + `e.preventDefault()`：搭 `useActionState` 就 `startTransition(() => formAction(new FormData(e.currentTarget)))`，成功時自己 `form.reset()`
- Loading：統一 `Loader2` spin + `animate-pulse` skeleton。共用骨架在 `components/loading/`（`PublicPageSkeleton`、`table-skeleton` 的 `BorderedTableSkeleton` / `ListTableSkeleton`、`form-skeleton`、`chart-page-skeleton`）
- **文章編輯器預覽是延後的**（`useDeferredValue` + `useMemo`）：整份重新解析的時間隨長度變長，同步重畫時 2.6 萬字打字最慢約 0.5 秒（CPU 降速 4 倍）、延後後約 56ms。元素要 memo，只延後值沒有用
- **Markdown 編輯器行為**（Tab/Shift+Tab 縮排、Enter list 接續、貼 URL 包成連結、貼圖即時上傳）：`hooks/useMarkdownTextarea.ts`（回傳 `{ ref, handlers, insert }`），邏輯是 `libs/markdown-edit.ts` 的純函式（零 DOM、可測）
- **編輯器離開確認**：`hooks/useLeaveGuard.ts`（window capture 階段攔站內連結，只 `preventDefault` —— Next `<Link>` 看到 `defaultPrevented` 就不導頁）＋ `libs/leave-guard.ts`（不經連結的 `router.push` 要先問 `shouldBlockLeave`）。`beforeunload` 只管重新整理／關分頁；瀏覽器上一頁攔不到（popstate 不能取消）
- **localStorage 還原用 `useState` 的 `restored` 旗標，不要用 `useRef`**：ref 版本在讀檔那一輪 commit 就變 true，存檔 effect 會先把預設值寫回去；StrictMode（dev）重跑 effect 時第二次讀檔就讀到空白（範例：`tools/fgo/fgo-planner.tsx`）

### 前台版面

- body 背景 `bg-gradient-to-b from-primary-50 to-neutral-100`（dark: `from-primary-950 to-neutral-900`），`min-h-svh`（內容比視窗矮時漸層才不會在底部重新開始）。背景粒子在 `components/theme-background.tsx`（每個主題一種，`prefers-reduced-motion` 關閉）。粒子容器 `position: fixed; z-index: -1`：**不要改回 0**，有定位的 z-index 0 會蓋在沒定位的內容上
- **捲動模型（單一來源）**：捲動一律由 **body** 負責，header 是 `sticky top-0`。頁面**不要**自己開 `h-[calc(100svh-…)] overflow-auto` 的內捲區（header 會捲走、子層 `sticky` 失效）；`(public)/layout.tsx` 的 `<main>` **不能**有 `overflow-hidden`。例外只有遊戲：大廳與房間是固定高度；farm 對局畫面走 body 捲動；阿瓦隆對局畫面只在 `md` 以上鎖高度（手機鎖高時投票鈕要在小框裡捲）
  - 錨點偏移由 `html { scroll-padding-top }` 統一處理，側欄 sticky 用 `top-16.5`
  - **header 相關尺寸一律走 `--spacing` 刻度（rem），不要混 px**：header `min-h-12.5`、手機選單 `top-12.5`、側欄 `top-16.5`、`<main>` 的 `min-h-[calc(100svh-(--spacing(25)))]`。使用者調大瀏覽器字級時才會一起縮放、不錯開
- **header 斷點是 lg（1024）不是 md**：md 就展開桌面導覽時，日文、英文版在 768～1024 整排超出畫面。lg～xl 連結 `px-2.5`、xl 起 `px-4`。改導覽項目或文案後要用三語系量 1024 寬的 `scrollWidth`
  - **桌面三個下拉（工具／遊戲／會員）走 `header.tsx` 的 `useHoverMenu`**：只認 `pointerType === 'mouse'` 的移入移出，滑鼠移入剛打開時的第一下 click 保持開啟。`onMouseEnter` 開 + `onClick` toggle 的寫法在平板上會先模擬 mouseenter 再 click，選單永遠打不開
  - header 的「工具」「遊戲」文字是連到 index 頁的 Link，chevron 才是展開下拉
- **寬度與 padding（單一來源）**：一律用 `components/page-shell.tsx` 的 `<PageShell width>`：`form`（`max-w-2xl`）、`content`（`max-w-4xl`，預設）、`wide`（`max-w-5xl`，卡片網格 hub）、`table`（`max-w-[96rem]`，一欄一天的整月表格，目前只有排班：31 欄在 wide 裡 1366 寬還得橫捲；7xl 在加了「假」統計欄後也超出約 40px）。**頁面不要自己寫 `max-w-*` / `px-4` / `py-8`**。頁內間距用 `PageShell className="flex flex-col gap-6"`，子元件不要自帶 `mb-6`。`loading.tsx` 的容器規格要跟 `page.tsx` 一致，否則載入完會跳版
- **前台資料頁一律要有自己的 `loading.tsx`**，用 `<PublicPageSkeleton width nav variant rows />`（variant：`list` / `cards` / `form`），參數對齊該頁的 `PageShell`
- **頁面標題**：一頁一個 `components/page-title.tsx` 的 `<PageTitle title description actions variant />`。只有兩種字級：`default`（靠左 `text-2xl`）與 `hero`（置中，首頁與 tools / games / about hub）
- 換頁淡入由 `components/page-transition.tsx` 統一提供（掛在 `(public)/layout.tsx`），**不要只給單一區塊做轉場**
- **「跳至主要內容」前後台都有**：前台 → `#main-content`、後台 → `#admin-main`，樣式共用 `.skip-link`。目標 `<main>` **不加 `tabIndex={-1}`**（錨點跳轉本來就會移動循序焦點起點，加了反而整個內容區被畫一圈框）。前台行動選單有 focus trap（`header.tsx`，關閉時把焦點還給漢堡鈕）
- **`/tools` 各頁同一套外觀**：卡片 `bg-white dark:bg-neutral-800 shadow-lg rounded-lg`、卡片標題 `text-lg font-semibold`、欄位 `PUBLIC_INPUT`、每頁 `PageTitle` 帶 `description`。動作鈕只有兩階：主要動作 `primary-700` 實心、其餘中性外框（`tools/timers/timer-card.tsx` 的 `PRIMARY_BTN` / `SECONDARY_BTN`）—— 紅色實心會被讀成「錯誤／危險」。開／關型設定用 `role="switch"` 的開關。寬表格放進 `components/scroll-fade.tsx`（右側還有內容時疊漸層提示可橫捲）
- **前台導航單一來源**：`libs/site-nav.ts` 的 `TOOLS` / `GAMES` / `MEMBER_LINKS`。header 下拉與 `/tools`、`/games` index 頁共用前兩者（兩個 index 頁都是 `components/nav-hub-page.tsx` 的 `NavHubPage` + `navHubMetadata`）；會員下拉與 `/dashboard` 共用 `MEMBER_LINKS`。新增項目＝site-nav 加一行 + `Header` labelKey + 對應 hub namespace（`ToolsHub` / `GamesHub` / `Dashboard`）的 `items.{key}`（三語系同步）
- **instance 功能開關**：後端 `enabled_features`（`"all"` 或字串陣列，`GET /settings/public` 下發），`libs/enabled-features.ts` 的 `resolveEnabledFeatures`（null = 全開）+ `isFeatureEnabled`；key 權威在後端 `Feature` enum，`BACKEND_FEATURES` 只給後台 picker 列選項（兩邊同步加）。過濾點：Header/tools/games/dashboard 走 `filterNavByFeatures`（item 的 `feature` 欄，省略 = 核心不受控）、首頁卡片 = `home_features` ∩ `enabled_features`、後台側欄走 `filterNavByPermissions` 第三參數、頁面本身在 proxy（見「`notFound()` 在 (public) 下回 200」）
  - 管理 UI 是專頁 `/admin/platform`（`enabled-features-picker.tsx`；`webauthn-settings.tsx` 管 `webauthn_rp_id` / `webauthn_rp_origin` —— 配對規則的**權威在後端**，兩個 key 走 `PATCH /admin/settings` 批次端點一次寫入，前端同一份檢查只是即時回饋）。nav 標 `permission: "platform:read"`，商家管理員看不到
  - 與 `home_features` 職責不同：前者 = 站有沒有這功能（影響 API 404），後者 = 首頁展示與排序（純展示）
- **首頁**（`project-intro.tsx` / `latest-posts.tsx`）：卡片清單走 `libs/home-features.ts` 的 `HOME_FEATURES` registry（icon/href/後台中文 label 單一來源），顯示與排序由後端 `home_features` 控制（`resolveHomeFeatures`：未知 key 忽略、缺值/壞值 fallback 全顯示、空陣列＝全隱藏），admin settings 頁 `home-features-picker.tsx` 管理。新增首頁卡片＝registry 加一行 + `Home.features.{key}` 三語系
  - 卡片共用 `components/feature-card.tsx`；手機排兩欄只留 icon＋標題（`compactOnMobile`）。欄數由 `gridClass(count)` 決定（1 張置中、2 張兩欄、4 張桌機一列／窄螢幕 2×2、其餘三欄），避免關功能後出現孤兒列
  - 「最新文章」抓 4 篇（只有平板兩欄顯示第 4 篇），受 `blog` 功能開關控制、包在 `<Suspense>` 內讓 hero 先出來、後端掛掉 catch 成空陣列後整段不渲染；有封面的放 72px 方形縮圖
- **前台 metadata / SEO**：`app/layout.tsx` 設 `title: { template: '%s｜Kawa's Homes', default: … }`，各頁 `metadata.title` 只填自己的短名（首頁例外用 `title: { absolute }`）。canonical + hreflang 一律用 `libs/seo.ts` 的 `localeAlternates(locale, path)`，**不要手寫 `alternates: { canonical }`**（少了 `languages` 三語系會被當重複內容）。文章頁另傳第三個參數 `blog.locales`：只有真的有翻譯的語系才宣告 hreflang，其餘語系顯示的是原文、canonical 指回原文那一頁（`locales` 的第一個；sitemap 同規則）。`app/sitemap.ts`（依 `enabled_features` 過濾、文章清單抓不到時靜默略過；**用 `await connection()` 強制請求時產生**，預渲染的話 CI build 連不到後端，每次部署後會有一段時間沒有文章）、`app/robots.ts`、`app/opengraph-image.tsx`（**只能用拉丁字母**，ImageResponse 預設字型沒有中日韓字）。`proxy.ts` 的 matcher 要排除 `opengraph-image`（沒副檔名會被加 locale prefix 而 404）
  - **頁面自己寫 `openGraph` 一定要帶 `images: DEFAULT_OG_IMAGES`**：metadata 是淺合併，子頁定義 `openGraph` 會把預設圖整個蓋掉。文章頁 `title` 只放文章標題，站名交給 template
- **`/changelog` 直接讀 GitHub commits**（`api/github.ts` → `revalidate: 3600`、tag `changelog`），刻意不經後端。要搬到後端的時機是「instance 變多」、「repo 轉私有需要 token」或「想在後台人工編修」。顯示規則在 `libs/changelog.ts`（`CHANGELOG_TYPES` = feat / fix / perf / refactor / security，`scope === "deps"` 也濾；抓 100 筆濾完上限 40）。commit message 是繁中，三語系都看到繁中 —— 刻意接受。type chip 用 primary + lucide icon 區分，不用語意色

### 文章與 Markdown

- 排版用 `@tailwindcss/typography`（`prose prose-stone dark:prose-invert`）。閱讀頁 `components/blogs/blog-article.tsx`（`ReactMarkdown` + `remark-gfm`）；程式碼高亮 `rehype-highlight` + `highlight.js` 的 `github-dark`；標題錨點 `rehype-slug`；右側 TOC 用 `libs/blog-markdown.ts` 的 `extractHeadings`（github-slugger，slug 與 rehype-slug 一致）。⚠️ `highlight.js` 必須列**直接依賴**，否則 pnpm 嚴格 node_modules 下 css import 解析不到、build 失敗
- **渲染收尾 `rehypeBlogTidy`**（前台文章頁與後台預覽共用）：第一個之後的 h1 降成 h2；alt 是 `image` 之類沒資訊的圖片改成「文章標題 序號」。右側目錄走 `tocHeadings`（拿掉標題本身那個 h1）。行內程式碼的反引號用 `prose-code:before:content-none` 關掉（兩處容器都要加）
- **日期列**：`BlogArticle` 收 `createdAt` / `updatedAt` / `tags`，在 server 算好日期（只到日）；顯示閱讀時間（`readingMinutes`：中日文 400 字／分、英文 200 字／分）或相簿文的照片張數。後台預覽不傳就不顯示
- **導覽**：`< lg` 沒有右側目錄欄，在 h1 後面放收合的 `<details>` 目錄（只有一個小節不放）。底部有前後篇（後端 `prev` / `next`，`rel="prev|next"`）與「回文章列表」
- **點圖放大 `components/blogs/image-lightbox.tsx`**：`MarkdownImage` 給了 `zoomLabel` 就把圖包成 `<button data-zoom-*>`（只有前台文章頁給），外層 `ImageLightbox` 用**事件委派**接點擊、點開當下從 DOM 收集整篇的圖 —— 整篇 markdown 不必變成 client component。大圖走 next/image `sizes="100vw"`、先鋪 blur 預覽。**別加 `quality={85}` 之類的值**：Next 16 預設 `images.qualities` 只有 75，其他值會被拒
- **列表卡片是 stretched link**（`blog-list-card.tsx`）：標題 `Link` 的 `::after` 撐滿整張卡，作者連結 `relative z-10` 疊在上面（anchor 不可巢狀）。卡片不自帶 margin，間距由 `BlogList` 的 `gap-4` 給。摘要空白（相簿文）時顯示「N 張照片」。篩選中（tag / q）列表頂端有「標籤「X」／搜尋「Y」共 N 篇」＋清除
- **文章列表 / 作者頁**（`components/blogs/blog-list.tsx`）：`?page=` 在 BlogList 內正規化（非正整數 → 1，否則後端 400 整頁掉錯誤頁）。側欄標籤計數帶 `author`；「全部」用 `GET /blogs/tags/counts` 回的 `total`（範圍內真正的文章總數），**不要拿各標籤篇數加總**（多標籤重複算、沒標籤漏算）。標籤順序後端已依篇數排好，照用；超過 15 個收在「更多標籤」（`tag-filter-bar.tsx`，選中的一定列出）
  - ⚠️ 作者頁的動態參數解碼狀態不一致：`generateMetadata` 拿到已解碼、頁面元件拿到原始編碼 —— 用 `authorFromParam`（解不開就用原值），不要直接 `decodeURIComponent`（作者名含 `%` 時會丟 URIError）；組 canonical / og 網址時再 `encodeURIComponent`
- **文章編輯器存檔後留在原頁**（`blog-component.tsx`）：Ctrl/⌘+S 掛在 window（一律擋掉瀏覽器另存網頁），右側 `role="status"` 顯示「有未存檔的變更」／「已存檔 HH:MM」。未存檔判斷的基準在 `useBlogDraft` 的 `saved` state，存檔成功用 `markSaved(送出的內容)` 換基準（存檔期間又打的字仍算未存檔）。新文章的 id 是前端產的，離頁確認見上方「編輯器離開確認」

### `notFound()` 在 (public) 下回 200

- ⚠️ **`notFound()` 在 `[locale]/(public)` 下回的是 HTTP 200 + 404 頁面內容**（真正不存在的路徑才是 404）。根因是 `(public)/loading.tsx`：整個前台一開始就以 200 串流，之後的 `notFound()` 只能補 `<meta name="robots" content="noindex">`。同步丟也沒用（`[...missing]` catch-all 不 await 直接 `notFound()`，production 照樣 200，還會把打錯的網址也變 200）
- 所以「存不存在」改在 **`proxy.ts` 的 render 前**判斷，不存在就 rewrite 到 `/{locale}/__missing`（沒有任何路由 → `app/not-found.tsx`，真 404、網址列不變、沒有 Header / Footer）。**rewrite 時要用 `request.headers` 帶 `X-NEXT-INTL-LOCALE`**（這條沒經過 intl middleware），否則落回預設語系
  - **文章頁**（`libs/blog-existence.ts`）：非 UUID 直接判不存在、不打後端；其餘 `HEAD /blogs/:id`，存在的 id 記憶體快取 10 分鐘；後端錯誤 / 逾時 1.5s / 429 一律放行；router prefetch 不查
  - **功能開關**：`libs/feature-routes.ts` 的 `requiredFeatures(path)` 是「前台路徑 → 需要的 instance 功能」對照（與 `site-nav.ts` / `home-features.ts` 的 `feature` 欄有測試對照，**新增受開關控制的頁面要加規則**）。開關在 proxy 記憶體快取 30 秒（取不到 → 當全開、失敗結果記 10 秒）。判斷放在會員頁導登入**之前**（關掉的功能回 404，不是導去登入）。sitemap 用同一份規則（`isPathEnabled`）
  - **作者頁**：該作者一篇文章都沒有就 404（`createAuthorChecker`，`GET /blogs?author=&per_page=1` 的 total，有文章的作者記 10 分鐘，後端錯誤放行）
  - **`/changelog`**：看 `GITHUB_REPO`（`libs/changelog.ts` 的 `changelogRepo`）
  - 頁面裡的 `notFound()`（contact、changelog）保留當後備

### 錯誤頁（error boundary）

- 前台 `(public)/error.tsx`、`(public)/blogs/[id]/error.tsx`；後台兩層 —— `admin/(main)/error.tsx`（頁面錯誤，保留側欄）與 `admin/error.tsx`（`(main)/layout.tsx` 自己打 API，layout 丟的錯同層 error.tsx 包不到，由上一層全螢幕接），內容共用 `components/admin/admin-error-boundary.tsx`（顯示 digest 供對照伺服器日誌）
- **按鈕一律呼叫 `retry()`，不要用 `reset()`**：Next 16.4 起 `retry` 會重新抓資料再重繪，`reset` 只重繪 —— 錯誤幾乎都來自 server component 打 API，用 `reset` 後端恢復了也只會原地再丟同一個錯。`error` prop 型別是 `unknown`
- 沒有 `global-error.tsx`：root layout 的公開設定讀取失敗會 fallback，不會丟
- 後台 404：`admin/(main)/not-found.tsx` + `admin/(main)/[...missing]/page.tsx`（打錯的後台網址也留在後台版面；HTTP 200，後台需登入且 robots 已擋，可接受）。`/admin/blogs/[id]` 的 id 非 UUID 時先 `notFound()`（`isBlogId`）
- **後端 `NaiveDate` / 整數 query 參數格式不對會整頁 400**（axum `Query` 反序列化失敗 → `adminApi` 丟錯 → 錯誤頁）。表單欄位直接進 query 的頁面要在 page.tsx 先正規化：日期用 `<input type="date">`，整數 clamp 掉 `NaN` / 空字串

### 後台

- **版面寬度與 padding（單一來源）**：由 `app/admin/(main)/layout.tsx` 給（外層 padding + `mx-auto w-full max-w-6xl`）。**頁面不要再自己加 padding / `max-w-*` / `mx-auto` / 灰底**（會疊 padding、切頁時卡片左右跳）。只有兩種版型：表格／儀表板／圖表頁＝全寬；表單／詳情頁＝最外層 `max-w-2xl`（靠左）。版面高度用 `h-screen`；**後台登入頁不要沿用前台扣 header/footer 的公式**（用 `min-h-screen` + 置中）
- **內容區是 `<main>`**（`(main)/layout.tsx`），頁面元件不要再自己包 `<main>`
- **側欄底色不透明**（`bg-white dark:bg-neutral-900`）：背景粒子前後台共用，半透明側欄會讓樹葉從選單文字後面飄過
- **頁面標題**：一頁一個 `components/admin/page-header.tsx` 的 `<PageHeader title description actions />`，主體包在 `flex flex-col gap-4` 裡。**統計數字不要用 `h1` 冒充標題**
- **metadata**：`app/admin/layout.tsx` 設 `title: { template: '%s｜後台', default: '後台' }`，各頁只填中文短名。**client component 的 page 不能 export metadata**，放同目錄 `layout.tsx`
- **文案一律繁中**（含 nav、表頭、按鈕、空狀態、登入頁；側欄標題與麵包屑根節點是「後台」），中文句子裡的標點用全形；技術名詞可保留。後端回的英文狀態值用 `libs/badge-styles.ts` 的 `*_STATUS_LABEL` 轉中文，查不到顯示原字串。內建角色顯示中文名用 `libs/role-labels.ts` 的 `roleLabel()`（自訂角色原名）
- **導航單一來源**：側欄、首頁 quick links、快速跳頁、麵包屑都讀 `components/admin/nav.ts` 的 `adminNavGroups`。**沒登記在 nav 的路徑麵包屑會 fallback 顯示原始英文路徑段**，新頁面要嘛登記，要嘛別做成使用者到得了的獨立頁。**當前項目一律走 `activeNavHref`**（最長的整段前綴匹配，巢狀路徑才不會兩項同時亮）
- **側欄底部** `SidebarFooter`：身分（name + 超級管理員/管理員）＋深淺色切換（與前台共用 `ThemeButton` 與 `theme` cookie）＋快速跳頁＋回前台＋登出。身分來自 `GET /admin/auth/me`（`is_super_admin` **只用於顯示**，權限一律看 `permissions`）。sidebar 內建漢堡選單 + drawer，新頁面不必處理導航 RWD
- **快速跳頁（⌘K / Ctrl+K）**：`components/admin/command-palette.tsx`，選單來源是 `AdminSidebar` 傳入**已依權限與功能開關過濾**的 groups，新增頁面不必動它。快捷鍵監聽在 `AdminSidebar`（palette 關閉時不掛載）
- **沒權限的頁面**：`requirePermission` 導回 `/admin?denied=<權限>`，儀表板依 `adminNavGroups` 把權限翻成頁名顯示提示。`/api/auth/ws-ticket` 遇後端 403 回 200 `{ ticket: null }`，client 照舊匿名連線
- **角色頁的內建角色**看 API 回的 `role.built_in`（清單只在後端 `structs/roles.rs::is_built_in_role`）：不顯示刪除鈕、權限晶片唯讀；`super_admin` 不靠 `role_permissions`，展開只寫「自動擁有全部權限」
- **儀表板統計卡**（`app/admin/(main)/page.tsx`）：每張卡帶 `load` thunk，**先依權限＋功能開關過濾、再取值**（沒權限的端點不打）；每卡各包 `<Suspense>` 串流。取值失敗顯示「—」＋「載入失敗」（與 0 分得出來），catch 內 `unstable_rethrow` 讓 401 redirect 照常生效。數值列 `h-9`／提示列 `h-4` 由骨架、成功、失敗三態與 `loading.tsx` 共用，改高度要四處一起改
- **時間顯示**：一律用 `libs/admin-datetime.ts`（`formatDateTime` / `formatDateTimeSeconds` / `formatDate` / `formatTimeOfDay` / `formatDuration` / `formatElapsed`，釘死 `zh-TW` + `Asia/Taipei`）。**禁止 `new Date(x).toLocaleString()`**（lint 擋）：server component 跑在 UTC 容器裡會少 8 小時。特殊格式用該檔匯出的 `ADMIN_LOCALE` / `ADMIN_TIME_ZONE` 自建
- **錯誤呈現**：頁面層級用 `components/admin/error-banner.tsx` 的 `<ErrorBanner>`（`LOAD_FAILED` / `DELETE_FAILED`，`role="alert"`）；欄位驗證訊息留在欄位旁
- **骨架屏**：每個 route 都要有 `loading.tsx`，形狀對齊實際頁面
- **清單篩選一律進 URL**：`hooks/useFilterUrl.ts`（`{ initial, write }`）—— 初始值從 query 讀、變更用 `history.replaceState` 寫回。**不要用 `router.replace`**（清單已在 client 抓好，再跑一次 server render 是白工，還會動捲軸）；replace 而非 push 避免每改一個下拉就堆一筆「上一頁」。讀 `useSearchParams` 的 client 元件，page 要用 `<Suspense>` 包住。**首屏由 server 抓的頁面**（圖片的 `?status=`、指標的 `?hours=`）：page.tsx 讀 `searchParams` 決定首屏、以 prop 傳入初始值，client 只用 `write`；解析函式要放在非 `"use client"` 的模組（`libs/image-filter.ts`、`metrics/hours.ts`），server 呼叫不到 client 模組匯出的函式。指標圖的拖曳選區不進 URL（對應的時間桶每分鐘往前滾），分享用面板的「在操作紀錄開啟」`audit_logs` 的 `from`/`to` 在 URL 上是 ISO（與 `/admin/metrics` 選區產生的連結同格式）
- **多選 / 批次操作**：狀態用 `hooks/useSelection.ts`（選取結果在 render 時與畫面上的 id 取交集，列被刪或重載後自動不算；支援 shift 範圍選取），UI 用 `components/admin/bulk-select.tsx`（`SelectAllCheckbox` / `RowCheckbox` / `BulkActionBar`）。**`BulkActionBar` 放 `PageHeader` 的 `actions`**（勾第一筆時表格才不會被往下推）。「全選」只選已載入的列。單次上限 `MAX_BATCH_IDS`（100，對齊後端 `structs/batch.rs`）。api 函式拼 `?ids=` 前要先過濾成正整數（Server Action 參數不可信）
- **定時輪詢一律用 `hooks/usePolling.ts`**（`usePolling(cb, intervalMs, enabled?)`），**不要自己寫 `setInterval` 打 API**；讀取函式從 `libs/admin-queries.ts` 取。它在 `document.hidden` 時跳過、回到前景且已過一個週期才補一次 —— 瀏覽器只把背景分頁的 timer 節流到 ≥1 分鐘、**不會**停掉 fetch。純顯示用的 tick（連線時長、對局時鐘）不打 API，維持 `setInterval`
- **「載入更多」分頁清單**：`hooks/usePagedList.ts`（`usePagedList<T>()`，或 `usePagedList<T>({ items, total, fetcher })` seed 第 1 頁）。`load(fetcher)` 重設、`loadMore()` 下一頁。沒給 seed 時 `isPending` **從一開始就是 true**（server 首繪要顯示「載入中…」，不是先閃「沒有資料」），所以第一次 `load` 不能用 `if (isPending) return` 擋
  - **fetcher 回整包 `PaginatedResponse<T>`**：`hasMore` 是拿「從 server 拉了幾筆 < total」算的（精確），`total` 也一併回傳
  - 就地增刪要同步 `total` 與「已拉筆數」，不要只 `setItems`：刪除用 `removeItems(pred, count)`；插在**最後**用 `appendItems`（還有下一頁時已拉筆數不動，已拉完時一起加）；插在**最前面**（新到舊的清單）用 `prependItems`（已拉筆數一起加）。後兩者都要傳第二參數 `{ keyOf }`，讓 loadMore 以 server 那筆取代本地插入的那筆
  - 請求序號閘：回應時序號對不上就整包丟棄（Server Action 無法 abort），所以快速改篩選時慢回的舊查詢不會蓋掉新結果；`loadMore` 的頁碼在發請求時就推進、失敗才退回
  - 失敗只回 `failed` 布林、**不回訊息**（Server Action 的 error 在 production 會被抹掉；401 的 `NEXT_REDIRECT` 不算失敗）。後台 `<ErrorBanner message={failed ? LOAD_FAILED : null} />`，前台用各 namespace 的 `loadFailed`
- **`/admin/metrics` 圖表選區查操作紀錄**：`metrics-trend-chart.tsx` 支援橫向拖曳選 `TimeRange`（四張圖共用同一組 range state），選好由 `metrics-audit-panel.tsx` 就地列出該時段的稽核。需 `metric:read` + `audit:read`（沒有就不啟用拖曳）。「在操作紀錄開啟」帶 `?from=&to=`（ISO）

### 後台表格

- 用 `components/admin/table.tsx` 的 `AdminTable` / `AdminHeadRow` / `AdminRow` / `AdminTh` / `AdminTd` / `AdminEmptyRow`，**不要另做一套表格**。整列底色用 `AdminRow` 的 `tone`。文字色掛在 `<table>` 靠繼承。清單空了一律 `AdminEmptyRow`。預設 `text-sm`
- 外框一律走 `components/admin/admin-table-container.tsx`（內含 `overflow-x-auto`，在卡片**內側**）
- **長清單用 `fill`**：把高度上限換成「吃掉版面剩下的高度」，整頁剛好一屏、只有表格會捲（固定 `max-h-[70svh]` 的話內容略高於一屏就會兩條捲軸並排）。**前提是整條高度鏈每一層都要 `flex min-h-0 flex-1 flex-col`**（page root → 表格外層 → `AdminTableContainer fill`），少一層 `min-h-0` 就會被撐開。載入中淡化包在容器**外**一層。`admin-sticky-head` 只准出現在 `globals.css` 與 `admin-table-container.tsx`（conventions 腳本擋）
  - 黏住表頭的兩個前提：sticky 要下在 `<th>` 上（`thead` / `tr` 上不生效），且捲動容器要有高度上限
- **手機（< md）收欄，不靠橫捲**：橫捲只是不裁切，實際上第一屏只看得到時間欄。次要欄 `hidden md:table-cell`，同樣資訊在主欄裡用 `md:hidden` 的一行小字補回；`min-w-*` 改成 `md:min-w-*`。驗收：390px 寬下容器 `scrollWidth === clientWidth`
- **列內刪除鈕**一律紅字＋hover 淡紅底，實心紅底只留給 `ConfirmDialog` 的確認鈕
- **欄寬的坑**（`AdminTable` 預設 auto layout，欄寬由 min-content／max-content 決定）：
  1. **某欄 `break-all`**：min-content 掉到 1 字寬，鄰欄的長 token 吃走全部寬度 → 該欄改 `wrap-break-word`（v4 正名），長 token 欄給 `w-*` + `truncate` + `title`
  2. **只有一兩欄設寬、其餘放給 auto**：視窗一窄就撐過容器 → 整張表 `table-fixed` + 逐欄 `w-*`，只留一個主欄不設寬
  3. **欄數多**：cell `px-4` 一欄 32px，11 欄光 padding 就 352px，捲軸一出現最後一欄就被切 → 加 `admin-table-dense`（padding 減半），**不要**用 `table-fixed`（數字欄被截斷）
  4. **`table-fixed` + `whitespace-nowrap` + 放不下的欄寬 = 文字溢出疊到隔壁欄**。`whitespace-nowrap` 只在 auto layout 下安全，fixed 表裡只留給真的不能斷行的欄
  5. **`table-fixed` 一定要配 `min-w-[…]`**：手機上固定寬欄先分走，主欄只剩 0～40px。`min-w` 取「固定欄寬總和＋主欄約 17rem」
  6. **auto layout 的多欄短中文表在手機上被擠成「一行一字」**（中文每字都是斷點）：數字／代號型資料表整張加 `whitespace-nowrap` 讓它橫捲，或把次要欄 `hidden sm:table-cell`；徽章一律 `whitespace-nowrap`
- **欄寬不要寫死 px**（換字型 / 字級 / 語系就要重算）。不該折行的欄用 globals.css 的 `col-datetime` / `col-date` / `col-id` / `col-badge`（`calc(Nch + 2rem)`，`2rem` 補回 cell padding）、勾選欄 `col-check`；會折行的欄用 `w-[Nem]`。新的就加一條 `col-*`
- **橫跨整列的 cell 用 `components/admin/full-span-cell.tsx`**（`AdminEmptyRow` 已內建），不要直接寫 `<td colSpan>`：收掉的欄仍算在 colSpan 裡，`table-fixed` 會補出空欄、把主欄擠窄
- **結構性保險**：cell 帶 `overflow-hidden`，欄寬估錯最多是裁切，不會疊到隔壁欄

### 遊戲與單字闖關的樣式

- **對戰遊戲的對局畫面（`games/_shared/GameFrame.tsx`）**：容器有 `px-3`（大廳同理）。認輸要按兩次。結局遮罩的按鈕是回大廳，不是同一個對手再下一局。對局結束後不顯示上一步的 `moveError`
- **單字闖關的回饋特效**：動畫 class 都在 `globals.css`（`fx-pop` / `fx-shake` / `fx-float` 答題回饋、`fx-combo` 連對里程碑、`fx-heart-break` / `fx-heart-gain`、`fx-slide-in`、`fx-confetti`），`prefers-reduced-motion` 全關。⚠️ 元件用 Tailwind 的 `-translate-x-1/2` 置中時，keyframes 裡**不要再寫 `translateX`**（v4 用獨立的 `translate` 屬性，會與 `transform` 疊加）
  - 音效全在 `vocab/sound.ts`（合成、無音檔）。自動發音是本機偏好 `prefs.autoSpeak`：選擇題出題時唸；**拼字題、讀音題、反向題只在作答後唸**（先唸等於報答案；讀音題作答前連發音鈕都不給）。三種點選題共用 `ChoiceCard`，只有 `spelling` 走 `SpellingCard`
  - 拼字答錯的逐字對照用 `model.ts` 的 `diffMarks`（LCS 對齊）；字母格只畫英文（日文 `hint_length` 是拍數，對不上格數）
  - **每日挑戰／道具／快答／錯字回頭**：元件在 `vocab/extras.tsx`，規則與純函式在 `model.ts`（`hasExtras` 與後端 `RunMode::has_extras` 同一份模式清單）。⚠️ **`config.ts` 的 `FEEDBACK_MS_CORRECT` / `FEEDBACK_MS_WRONG` 與後端 `engine.rs` 的 `FEEDBACK_SECS_*` 是契約**（後端把回饋停留時間算進出題時間來判快答），`SPEED_WINDOW_MS` 也要對齊後端 `speed_window_secs`。快答計時條在回饋期間是 `invisible` 而不是不渲染（拿掉整張卡會上跳）。分享格 `GridView` 畫色塊 div，只有分享文字用 emoji（部分裝置沒 emoji 字型）。訪客的每日成績只存 localStorage，會員以後端鎖為準
  - **主動結束**：右上「結束」按兩次才 `POST /runs/{id}/finish`，所有模式都能結束。結算卡標題看 `endedByTime`（只有倒數歸零才寫「時間到！」）
  - **中文釋義的標點**：日文單字的中文釋義來自 JMdict → LLM 翻譯，半形 `;` `()` 很多。顯示端過 `libs/cjk-punct.ts` 的 `cjkPunct`（只轉緊鄰中文字的標點），不改資料（改要寫 migration，之後匯入又會帶進來）
  - 觸控裝置只顯示「點一下繼續」（`pointer-coarse:`），不顯示「按 Enter」

---

## 檔案結構

```
app/
  layout.tsx          # root：html/body/WsProvider only，無 Header/Footer
  [locale]/           # i18n route segment（zh-TW / ja / en）
    layout.tsx        # NextIntlClientProvider，驗證 locale 合法性
    (public)/         # 前台 route group（Header + Footer）
      layout.tsx
      [route]/
        page.tsx
        layout.tsx    # 有需要時加
        actions.ts    # Server Actions
  admin/              # 後台，完全獨立，無 locale prefix
    layout.tsx        # admin shell
    login/
    (main)/           # 需登入的後台頁
      layout.tsx      # sidebar layout
  api/                # Route Handlers（無 locale）
  auth/               # OAuth callback（無 locale）
components/
  [feature]/          # 被多個頁面共用的功能性元件放子目錄
  loading/            # 共用 skeleton
  modal.tsx           # 置中對話框外殼
api/
  {resource}.ts         # 資料存取層，一個資源一檔（server-only）
  {resource}.actions.ts # 該資源給 client 呼叫的 Server Action
i18n/
  routing.ts          # locales 定義、defaultLocale
  request.ts          # getRequestConfig，載入對應 messages
  navigation.ts       # locale-aware Link / redirect / useRouter（公開頁用）
messages/             # zh-TW.json / ja.json / en.json
types/
  generated/          # 後端 struct 自動產生，不要手改
  {resource}.ts       # 上面的別名 + 後端沒有對應 struct 的型別，一資源一檔
  index.ts            # barrel，消費端一律 import 自 @/types（conventions 腳本擋子路徑）
hooks/                # React custom hooks
libs/                 # 工具函式庫
```

> `postcss.config.js` 只剩 `@tailwindcss/postcss` 一個 plugin（v4 自帶 prefix，沒有 autoprefixer）。

### 檔名與擺放

- **檔名一律 kebab-case**。例外：hook 檔用 camelCase（`hooks/usePagedList.ts`），以及 **`games/**` 維持 PascalCase**（自成子系統、內部一致，改名會擴散到 `_shared` 全部 import）。元件識別字仍是 PascalCase
- **只被單一 route 用的元件 colocate 在該 route 目錄**，用相對路徑 import。被多頁共用的才放 `components/`
- **metadata 擺放看 page 是不是 client component**：server page 直接 export；client page → 同目錄 `layout.tsx`（`tools/convert-text`、`new-password` 的 pass-through layout 是必要的，別想合併）。`roster` 的 page 是 server，但 metadata 仍留在 layout，與補 i18n namespace 放一起
- **例外：admin-only 元件仍留在 `components/`**（`images/`、`blogs/` 的編輯器）。`components/blogs/` 混著前台用的元件，要拆得先逐支判歸屬
- **Server Actions 擺放**：單一 route 用就 colocate 成 `actions.ts`，跨 route 共用才放頂層 `actions/`（目前只有 `auth.ts`）；純資料存取一律進 `api/{resource}.ts`
- **`components/[feature]/` 子目錄至少要有兩支檔案**才成立

### 工具鏈

- **套件管理用 pnpm**（版本由 `package.json` 的 `packageManager` 釘住，`corepack enable` 自動取用）。pnpm 10 預設擋原生套件 build script（sharp 用 prebuilt binary 不受影響）；日後加需編譯的原生套件要 `pnpm approve-builds` 或設 `pnpm.onlyBuiltDependencies`
- CI 的 test job 跑四項，本機改完也一律跑：`pnpm exec tsc --noEmit`、`pnpm lint`、`scripts/check-conventions.sh`、`pnpm test`
- **Lint**（`eslint.config.mjs`，ESLint 固定 v9，eslint-config-next 內附 plugin 尚不相容 v10；error 擋、warning 不擋）。專案慣例由 lint 守：公開頁（`app/[locale]/**` 與 `components/` 頂層）禁 `next/link` 與 `next/navigation` 的 `useRouter` / `redirect` / `usePathname`（外部連結以 `eslint-disable-next-line` 註明）；`api/**`、`actions/**`、`app/**/actions.ts` 禁 `revalidateTag`（改 `updateTag`）；全站禁 `alert()` 與不帶參數的 `new Date(x).toLocale*String()`。`@next/next/no-location-assign-relative-destination` 有 3 處刻意整頁導回 `/admin/login`（`libs/token-refresh.ts`、`libs/admin-queries.ts`、`change-password/page.tsx`）—— session 已失效，要整頁重載清掉 client 狀態，別改成 `router.push`
- **ESLint 管不到的在 `scripts/check-conventions.sh`**：每條的理由寫在腳本與本檔對應章節；要破例就改腳本並寫明原因，不要繞過
- **單元測試**：`pnpm test`（vitest）。**只測純邏輯模組**，不做元件測試、沒有 jsdom（`libs/i18n-scopes.test.ts` 是例外，掃原始碼守結構不變式）。測試檔 colocate 成 `*.test.ts`。沒有 vitest config —— 被測模組內一律用相對路徑 import，不要用 `@/` alias（vitest 不認 tsconfig paths）
- **E2E**：`pnpm e2e`（Playwright，`e2e/`，2026-12-13 起）。**只在本機跑、不進 CI**（要起 PG / Valkey / 後端，CI 成本不划算）；改到 API 層、Server Action、認證、錯誤處理時跑。
  - `e2e/run.sh` 一手包辦：一次性 PG / Valkey 容器（`kawa-e2e-*`，**映像檔版本從 `deploy/docker-compose.yml` 讀**，與 production 同一份來源，升級自動跟上；valkey 的 `redis-cli` 是 `valkey-cli` 的連結，fixtures 照用）→ `cargo run` 後端（啟動時跑 migration）→ 灌 `e2e/seed.sql` → `next build` + `next start` → `playwright test` → 全部收掉（含 `.next/cache/fetch-cache`，那裡存的是測試資料）。埠 15432 / 16379 / 18057 / 13100 與本機開發不衝突；JWT_SECRET 用測試專用值經 process env 蓋過兩邊的 .env 檔。`E2E_RUST=1` 改測 `rust-frontend/`（不起 Next.js）。其餘參數原樣交給 playwright（`pnpm e2e --grep 權限`）；只改測試時 `E2E_SKIP_BUILD=1` 沿用現有 `.next`。產物（log、trace、HTML 報告）在 `e2e/.artifacts/`
  - **第一次先跑 `e2e/install-browser.sh`**（升 `@playwright/test` 後也要重跑）。Playwright 1.5x 起不認 Ubuntu 20.04，腳本在 20.04 借 `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu22.04-x64` 下載（chromium 執行檔各版同一份，只有下載時要覆寫）；缺的系統 lib 沒有 sudo 就 `apt-get download` 解到 `e2e/.deps`，run.sh 自動帶 `LD_LIBRARY_PATH`
  - **看中日文排版要自己給字型**：WSL 沒有 CJK 字型，截圖是方框、寬度也不準（日文溢出量不出來）。寫一份 include `/etc/fonts/fonts.conf` 再加 `<dir>/mnt/c/Windows/Fonts</dir>` 的 fontconfig，跑之前 `export FONTCONFIG_FILE=…`（`pnpm shots` 會自己產生 `e2e/.deps/fonts.conf`，可直接拿來用）
  - **部落格截圖用 `pnpm shots <名稱>`**（2026-12-21 起）：腳本在 `e2e/shots/<名稱>.shots.ts`，輸出到 `../docs/blog-drafts/<名稱>/<語系>/`。`e2e/shots.sh` 借 `run.sh` 整套環境（`E2E_CONFIG` 換成 `e2e/shots.config.ts`）；`SHOTS_BASE_URL=https://kawa.homes` 直接拍正式站（備用：本機環境起不來時）。**預設拍本機**：上線前就能拍、資料固定可重現、不碰線上。檔名 `*.shots.ts` 讓 `pnpm e2e` 撿不到，但 `next build` 的型別檢查照樣涵蓋，UI 改了腳本會先編譯失敗。共用的坑寫在 `e2e/shots/helpers.ts`：2 倍解析度、fullPage 裁切要加捲動量、拍前移開滑鼠與取消焦點、網址框換成正式站網域、reduced motion 藏掉背景粒子。主題色不用追正式站：正式站 `site_theme` 是 `auto`，依星期輪換（`theme_rotation`），讀者每天看到的顏色本來就不同；本機固定 forest（綠）。以前截圖腳本寫在暫存檔、用完就刪，每次重拍都要重新踩一次這些坑
  - 檔名用 `*.e2e.ts`，**不要用 `*.spec.ts` / `*.test.ts`**（vitest 預設 include 會撿走）。共用的東西在 `e2e/fixtures.ts`：`page` 自動檢查沒有未捕捉例外、`actions.drop()` 攔掉 Server Action 請求模擬沒送達、`sql()` / `redis()` 直接看 DB、`withoutAdminPermission()` 暫時拔權限、`withAdminPermissions()` 暫時補權限（`editor` 是零權限起步的 admin 角色，只有 migration 給的幾項；兩者都會清 Redis 的 `user:identity:*`，不清後端照吃舊權限）、`page` 一律攔下 `/_next/image` 回 1×1（seed 的圖片網址不存在，放行的話 404 會記進 web.log，被 run.sh 判失敗）、`loginAdmin()` 走真登入頁（先清 `rate_limit:auth:*`，後端每 IP 每分鐘 5 次；`submitAdminLogin()` 是已在登入頁時只填表送出，測 `?redirect=` 用）、`loginMember()` 用 JWT_SECRET 自簽 access_token、`giveMemberRefreshTokenOnly()` 自簽 refresh token 並把 jti 寫進 Redis `member:refresh:{id}:{jti}`（模擬 access_token 過期的會員）、`resetRateLimit(scope)` 清限流計數
  - **改設定要走 UI／API 還原，不能直接改 DB**：後端把 app_settings 快取在記憶體。功能開關的測試只動沒有前台路由的 `torrents`（proxy 會快取開關 30 秒，關掉有前台頁的功能會讓後面的 smoke 撞 404）
  - `smoke.e2e.ts` 從 `app/` 掃出所有不帶動態參數的頁面與 `api/admin/**` 的 GET Route Handler，逐頁開、檢查沒落到 error boundary —— **新頁面自動納入**，不用手動登記。前台頁面對 `messages/` 底下**每個語系**各跑一輪（新增語系也自動納入），瀏覽器 console 出現 `MISSING_MESSAGE` 算失敗；server 元件缺翻譯只印在 web.log，由 run.sh 一併判失敗
  - **寫入成功後要到前台確認立刻反映**（`admin-blogs.e2e.ts`）：先開前台把 Data Cache 暖起來再改。漏了 `updateTag` 時 DB 是對的、前台要等 revalidate（文章頁 300 秒、列表 60 秒）才變，什麼錯都不報。2026-12-15 反向驗證過：拿掉 `updateTag` 三個測試都在這一步失敗
  - **點擊回饋在 `click-feedback.e2e.ts`**：用 fixtures 的 `holdRequests()` 把請求扣住，斷言等待期間看得出按了哪一顆。這類問題本機與快網路看不到、功能測試也全綠；新增會等伺服器的按鈕時照這個寫法補
  - **圖片上傳在 `admin-images.e2e.ts`**：改 `libs/client-image.ts` / `upload-limits.ts` / `upload-image.ts` 或後端 `services/images.rs` 後必跑。守的是 2026-11-29 事故的兩段（壓縮失敗要回報而不是默默送原檔、一張斷線不能停掉整批），以及「後端存的就是瀏覽器編碼的那一份」（沒有第二次有損壓縮）、壞圖／超限不重試、存檔後 `unused` ↔ `active`。檔案落在 `e2e/.artifacts/uploads`，可直接比對；上傳後的網址仍是 `media.kawa.homes`，測試要攔掉，別真的打正式站
  - **認證流程在 `auth.e2e.ts`**：未登入導頁帶 `?redirect=`（含 query）、`//evil`／外站／登入頁本身的 redirect 都落回 `/admin`、密碼錯誤、後台 token 50 分鐘續期（`page.clock.install()` 後 `runFor("50:00")`，裝 clock 要在登入前）、會員只剩 refresh_token 時 proxy 續期、上一頁不吃快取裡的舊轉址（無限互跳）。**升 Next / next-intl 後必跑這支**（取代「認證」一節原本的手動驗證步驟）
  - `workers: 1`：各 spec 共用一個 DB 且會拔權限、撤 session。斷言寫「相對變化」（筆數 −1），別依賴其他 spec 的副作用
  - Docker Desktop（WSL）下容器埠別挑 49152 以上：Windows 側常被 Hyper-V 保留，`docker run -p` 會被拒
- `reactStrictMode: true`

---

## 後端 API

base URL：`process.env.API_URL`（`https://api.kawa.homes`，舊名 `axum.kawa.homes` 仍為 alias）。下列只記前端會踩到的形狀與規則，完整端點看 `api/` 實作與後端 `README.md`。

- 分頁參數全站統一 `page`（從 1 起算）/ `per_page`（上限 200），回 `{ data, total }`（後端 `Paginated<T>`，**不回 `page` / `per_page`**）。唯一多欄的是錯題本 `GET /member/vocab/mistakes`（多 `reviewable`）
- 建立類（`POST /admin/roles`、`POST /admin/users`）回 201 + entity；純寫入回 204
- **網址列參數打 API，「不存在」只判 404**：後端對解析不了的 path 參數（非 UUID、非數字 id）同樣回 404，不要再把 400 當成不存在
- **列表該有的關聯資料由後端一起帶，不要逐筆再打**（`GET /admin/users` 的 `roles`、`GET /admin/torrents` 的 `live`）：逐筆查是 N+1，admin GET 還每支都寫一筆稽核。缺欄位就改後端
- **只要數量就打 COUNT 端點**：後台儀表板 `GET /admin/stats/overview`（`getAdminOverview`，各卡以 React `cache` 共用同一個請求），不要借列表端點取 `total` / `.length`
- `GET /blogs/` — 文章列表，`page`（預設 1）/ `per_page`（預設 10）/ `tag` / `author` / `q` / `sort`。**列表項沒有 `markdown`，改帶後端算好的 `excerpt`**（規則在後端 `services/blogs.rs::make_excerpt`；全文走 `GET /blogs/:id`）。另帶 `cover`（內文第一張站內圖 + 寬高 + 模糊預覽，沒有就 null）、`image_count`；`q` 同時比對內文（任一語系）與標籤。卡片只顯示到日、更新日不同天（台北）才另外標；作者只在同一頁出現兩位以上作者時顯示
- `GET /blogs/tags`（`BlogTag[]` = `{ slug, labels: { <locale>: 名稱 } }`，含沒有文章在用的）、`GET /blogs/tags/counts`（`{ total, tags: TagCount[] }`，`tag` 是代號，依篇數多到少，可選 `author`）
- **文章的 `tags` 是代號不是名稱**，顯示前一律過 `libs/blog-tags.ts` 的 `nameTags(slugs, allTags, locale)`（沒翻譯退回中文、查不到顯示代號）。後台固定用中文名稱，編輯器送出的也是名稱（後端用名稱找標籤，沒有的會建立）。`?tag=` 用代號；給名稱的舊網址（`?tag=經濟`）由 `BlogList` 轉到代號的網址
- `GET /blogs/:id` — 全文另帶 `images`：`{ [markdown 圖片 URL]: { width, height, blur_data_url } }`（給模糊預覽；外部圖不在其中），以及 `prev` / `next`：`{ id, title } | null`
- 文章翻譯：上面兩支都收 `locale`，沒有翻譯就回原文（不一定是中文）；單篇回實際的 `locale`，與頁面語系不同時文章頁顯示 `BlogArticle.notTranslated` 提示並在 `<article>` 標 `lang`。兩支都回 `locales`（有哪些版本，原文在最前）。後台編輯器只讀寫原文（`getAdminBlog`），翻譯目前只能由 `scripts/kawa-post` 送
- `GET /admin/auth/me` — `{ id, name, permissions, is_super_admin }`（`getCurrentAdmin` 以 `cache()` 去重）
- `POST /admin/auth` / `POST /admin/auth/refresh` 都回 `{ access_token }`。三支登入類 Route Handler（`app/api/auth/{login,refresh,passkey/login/finish}`）的 cookie 寫法與錯誤對應收在 `libs/admin-session.ts`：**429 原樣透傳**（否則使用者看不出是「試太多次」），passkey 的 410 也透傳
- **Admin passkey**：`POST /admin/auth/passkeys/register/begin|finish`（finish body `{ label, credential }`，201；409=已註冊過、422=label 超長）、`POST /admin/auth/passkeys/login/begin`（公開，回 `{ auth_id, options }`）、`POST /admin/auth/passkeys/login/finish` body `{ auth_id, credential }`（回 `{ access_token }`；挑戰過期 / 已用過 410，其餘失敗 401；挑戰 5 分鐘過期）、`GET /admin/auth/passkeys`、`DELETE /admin/auth/passkeys/:id`（204；非本人 404）
- `DELETE /admin/users/:id`（刪自己 403）、`PUT /admin/users/:id/roles`（改自己 403）
- `POST /admin/ws/ticket` — 換發 WS 一次性連線票，前端經同源 `/api/auth/ws-ticket` 代打
- `GET /admin/logs` — query `level`（逗號分隔多值）/ `q` / `target` / `request_id` / `from` / `to`；`Log` 的 `fields.self` 才是真正的錯誤細節，`message` 只是固定字串。`GET /admin/logs/request/:request_id` 回單一請求的完整軌跡（不分頁）
- `GET /admin/audit_logs` — query `actor` / `method` / `path` / `from` / `to` / `actor_type`（`admin` / `member`；member 只記非 GET，且較早的列只有 admin）
- `GET /settings/public` — 公開設定白名單。**值已是該有的型別**（`theme_rotation` 物件、`home_features` / `enabled_features` 陣列或 `"all"`、`image_client_compress` 布林、數字類是數字）。DB 值壞掉時後端原樣退回字串，所以 `PublicSettings` 欄位型別刻意寫 `unknown`，各 resolver 遇到型別不對一律走預設（**不要再 `JSON.parse` 字串**：後端 parse 不了的，前端也 parse 不了）
- `GET /admin/settings` 的 `value` 與 `PATCH` 的 body 用**同一組型別**（`SettingValue`：整數、布林、物件／陣列，其餘字串），**寫入前不要 `JSON.stringify`**。`PATCH /admin/settings/:key` body `{ value }`，非法值 422；`PATCH /admin/settings` 批次 `{ values: {...} }` 一次原子寫入。從分類清單取單一 key 用 `api/settings.ts` 的 `findSetting`；通用設定表單的欄位型別（`field-config.ts` 的 `number` / `boolean`）決定送出時轉成什麼
- **飲食紀錄** `GET /member/food_log/days?from=&to=`（台北日、兩端皆含、最多 92 天）/ `suggestions` / `summary` / `stats?days=`，寫入 `POST /entries`（201）/ `PUT|DELETE /entries/:id` / `PUT /days/:date`（空白＝刪除）
  - `getFoodLogOverview(from, to)` 在 server 端**併發**打前三支；**寫入 action 都回 `ActionResult<FoodLogOverview>`（寫完順手重抓整份）**，因為 Server Action 一次只送一個，寫入後再分開讀三支會排成四趟
  - **快速新增與刪除是樂觀更新**（`useOptimistic` + `model.ts` 的 `applyOptimistic`）：暫存筆用負 id（`isPendingEntry`）、淡化不可編輯，summary 先在前端近似加減（週從週一起，與後端 `week_start` 對齊），伺服器回應的整份 overview 取代、失敗自動退回並出 toast。同一品項還在送出中再點視為連點而忽略
  - **所有寫入與「載入更早」都走 `enqueue` 依序執行**，重抓範圍在輪到自己時才算；`setOverview` 必須包 `startTransition`，否則暫存筆和伺服器那筆會同時出現一瞬間。表單送出與當天備註**不做**樂觀更新（422 時要留住輸入）
  - 統計頁柱狀圖 `spend-chart.tsx` 是手刻 SVG（不引圖表套件），**沒紀錄的日子畫灰色底線、不畫柱子**，和「有記但 0 元」區分

### Blog 注意事項

- 列表、單篇、前後篇都帶 **`title: string | null`**（第一個標題去頭尾空白，沒有就 null）；沒標題時顯示什麼由呼叫端決定（前台 `untitled`、後台「未命名文章 · id 前 8 碼」）
- **標題由後端從 markdown 解析**（`services/blogs.rs` 的 `extract_title`），`PUT` body 沒有標題欄（編輯器送 `{ markdown, tags }`）—— 讓 client 送等於讓它決定文章標題（會進列表卡片 / WS 廣播 / SEO title）。後端規則對齊 `libs/blog-markdown.ts` 的 `extractHeadings`
- `PUT /admin/blogs/:id` 是 upsert，UUID 不存在時自動新建
- **隱藏文章**（後台清單的眼睛按鈕，`setBlogHidden`）：前台、sitemap、公開 API 都當它不存在，規則在後端 ARCHITECTURE。⚠️ **後台編輯頁一律用 `getAdminBlog`，不能用公開的 `getBlog`**：隱藏的文章在公開端是 404，會被當成新文章開出空白編輯器，一存檔就蓋掉原文。標籤管理的篇數同理用 `getAdminBlogTagCounts`（含隱藏）。隱藏後 10 分鐘內、剛被看過的文章網址可能回 200 + 404 頁面內容（`blog-existence` 的記憶體快取，與刪文相同），內容已經看不到
- **快取**：`getBlogs` / `getBlog` 走 Next Data Cache（`next: { revalidate, tags: ['blogs', \`blog:${id}\`] }`），**不用 `no-store`**（public layout 讀 `cookies()` 強制動態渲染，只能靠 fetch data cache 去重後端請求）。`putBlog` / `deleteBlog` 寫入後 `updateTag('blogs')` + `updateTag(\`blog:${id}\`)`
- **`getBlogTags` / `getBlogTagCounts` 刻意不給 `revalidate`**（每個請求都問後端）：`scripts/kawa-post` 直接打後端、不觸發 `updateTag`，有快取的話新標籤會先以代號顯示給下一位訪客
- ⚠️ **Server Action 的寫入路徑一律用 `updateTag(tag)`，不要用 `revalidateTag(tag, 'max')`**：Next 16 的 `revalidateTag` 帶非 `expire:0` 的 profile 時刻意不設 `pathWasRevalidated`，連帶**不失效瀏覽器 Router Cache**，症狀是存檔後重新進編輯頁看到舊內容、只有 hard reload 才更新。`revalidateTag` 只留給 Route Handler（那裡不能用 `updateTag`）。設定同理：`getPublicSettings` 標 `libs/cache-tags.ts` 的 `SETTINGS_TAG`，設定寫入一律 `updateTag`

### 圖片系統

- `POST /admin/images` — 單檔上傳（multipart 單一 `file`），回 201 + 完整 `Image`（與列表的一筆同形：圖片頁靠它的 `status` / `size_bytes` 就地調整頂端統計、插到列表最前面）
- `GET /admin/images` — 分頁列表（新到舊），`status`（`active` / `unused`，不給 = 全部；其他值 422）/ `page` / `per_page`（預設 60），回 `{ data: Image[], total }`；client 端切篩選 / 載入更多走 `app/api/admin/images` Route Handler（`libs/admin-queries.ts` 的 `getImages`）
- `GET /admin/images/summary` — 整張表的 `{ total, total_bytes, active, unused, unused_bytes }`，頂端張數、容量與篩選頁籤的數字都看它，**不要拿已載入的那頁去算**；上傳 / 刪除後用 `libs/image-summary.ts` 的 `applyImageToSummary` 就地增減
- `Image`：`{ id, storage_key, url, status, width, height, blur_data_url, size_bytes }`。`status` 上傳預設 `unused`、被引用後轉 `active`，後端排程清除 `unused`；寬高上傳時一定有，`blur_data_url` 在小圖編碼失敗時為 null；`size_bytes` 只有檔案已遺失的舊圖為 null
- `DELETE /admin/images/:id` — 204
- 圖片公開網域一律 `media.kawa.homes`（nginx 直出磁碟）；URL base 由後端 `app_settings.upload_base_url` 決定。DB 內已沒有舊網域的 URL
- **圖片顯示一律用 `next/image`**。`remotePatterns` 只有 `media.kawa.homes/**`（`next/image` 只驗初始 URL 的 hostname，殘留舊 URL 會被擋成 400 而不是跟隨 301）。ReactMarkdown 內覆寫 `img`，一律走 `components/blogs/markdown-image.tsx`（前台文章與後台預覽共用）：有版位資料時用真實寬高 + `placeholder="blur"`，並**必帶 `sizes`**（否則依原圖 `width` 出 srcset，寬 4000 的圖 1x 就抓 3840w）；外部圖 / 無資料時退回 800×600。`objectFit` 要寫在 style（模糊底圖看 `style.objectFit`，只寫 class 會被拉伸）。原生 `<img>` 只有三個列明例外：`blob:` 預覽、外部 OAuth avatar（**會員頭像一律用 `components/member-avatar.tsx`**）、FGO 的 Atlas CDN 小圖（刻意不讓 VPS 代抓代縮）
- **上傳行為**：貼上（單張）或選擇（多張）後立即上傳，一張一請求（`libs/client-image.ts` 的 `compressAndUploadEach`：上傳第 i 張時同步壓縮第 i+1 張；單張是 `libs/upload-image.ts` 的 `uploadImageFile`，blog 編輯器與圖庫共用）。後端管圖片生命週期（status + 排程），前端不追蹤 blob URL
  - **一張失敗不中斷整批**：回 `UploadReport`（`failures` 含原檔與原因、`uncompressed` = 壓縮失敗改傳原檔但成功的張數），`summarizeUpload` 轉成紅字錯誤 + 琥珀色提醒。網路類失敗（action 本身丟錯、後端 5xx）自動重試 `RETRY_DELAYS_MS`（1s、3s），4xx 不重試。**逾時是例外**：Server Action 一次只送一個且無法取消，卡住的那個還佔著佇列，後面每張都會各等滿 90 秒，所以剩下的直接記為未送出。重試入口：編輯器是「重試失敗的 N 張」、圖庫是選取區只剩失敗的
  - **錯誤文案分得出來源**（`uploadErrorMessage`）：`unwrapUpload` 轉的失敗標 `source: 'server'`（有回應），沒標的是 action 呼叫本身丟錯 =「連線中斷，沒送到伺服器」
  - **壓縮失敗的對策**（手機上 `createImageBitmap` / canvas 可能中途開始失敗，默默改送數 MB 原檔會在行動網路斷掉）：先用 off-DOM `<img>` 只讀尺寸，`createImageBitmap` 帶 `resizeWidth` / `resizeHeight`（**只給長邊那一軸**）在解碼時就縮；`finally` 裡 `bitmap.close()` 並把 canvas 寬高設 0；失敗以長邊 ×0.75 再試一次；仍失敗才回原檔並標 `compressFailed`
- **上傳前壓縮可設定**：`GET /settings/public` 下發 `image_client_compress` / `image_client_quality` / `image_client_max_edge`，`libs/image-config.ts` 的 `resolveImageCompressConfig` 收斂（壞值 fallback on/q80/2560）。**交付走 server-prop**：admin server page `getPublicSettings()` 後把 `compressConfig` 當 prop 傳給 client 元件（**刻意不走 `getSettings()` admin API**，避免 blog 編輯者需要 `setting:read`）。前端產出的乾淨 WebP 後端原檔保留不重編（見 `backend/ARCHITECTURE.md`「儲存層與圖片上傳」），所以 `image_client_quality` 才是一般上傳的實際品質；後端 `image_webp_quality` 只管需重編的那條路

### 錯誤形狀

- `libs/backend.ts` 的三個 client 失敗時丟 `createApiError` 建的 `Error`（message `API {status}: {statusText}`），附 `.status` 與 `.errorData`（body parse 不了就是 `null`）；`libs/admin-queries.ts` 在 client 端還原成同一形狀。取值用 `libs/api-error.ts` 的 `apiErrorStatus` / `apiErrorMessage`，**不要 inline cast**
- **client 元件直接呼叫的 Server Action 一律回 `ActionResult`，不 throw**：Server Action **丟出**的錯誤在 production 會被剝掉 `status` / `errorData`，`e.status === 409` 這類分流在 dev 正常、上線就只剩「發生錯誤」。後端 4xx 的 `message` 是給人看的原因，要靠回傳值帶過邊界。**寫法一律 `return runAction(async () => { … })`**（它會先 `unstable_rethrow`，401 redirect 照常生效）
- **client 端一律用 `callAction(() => action(...))` 接**：Server Action 沒送達（網路中斷、部署切換中）時 action 本身會 throw，`callAction` 收成 `{ ok: false }`（status 為 undefined）、401 redirect 照常重丟，所以呼叫端只要一個 `if (!res.ok)`。**不要再包 try/catch、不要手寫 `.catch(() => ({ ok: false }))`**（會連 redirect 一起吞掉）
  - **後台**（只有中文）顯示 `res.message ?? 通用文案`；**前台**照 i18n 規則依 `res.status` 分流，不顯示後端訊息
  - 例外：上傳管線（`libs/upload-image.ts` → `unwrapUpload`）刻意靠 throw 分辨「沒送達」來重試與顯示文案
  - `check-conventions.sh` 擋：`"use client"` 檔與 `hooks/` import 的非 `get*` action，在 `.actions.ts` 宣告的回傳型別必須是 `Promise<ActionResult…>`。`useActionState` 表單（contact、ws 送訊息）在 server 端就把錯誤轉好，不在此列

---

## FGO 周回規劃器（`tools/fgo`）

前台工具：台服 Fate/Grand Order 的寶具周回模擬（組隊 → 逐回合排技能與寶具 → 傷害、擊殺機率、NP 回收）。**後端完全不參與**，沿用 `tools` 功能開關。

- **資料：瀏覽器直接打 Atlas Academy API**（`https://api.atlasacademy.io`，`Access-Control-Allow-Origin: *`），以台服為主、日服只補台服沒有的。刻意**不放 `api/*.ts`**（那邊會變成 VPS 代抓）。**兩層快取**：分頁內記憶體（同一個 promise 共用）＋ IndexedDB（`_atlas/cache.ts`，DB `fgo-atlas`；以 Atlas `/info` 各 region 的資料雜湊當版本，遊戲改版自動失效；`/info` 失敗時有快取就用舊的）。整包匯出不給瀏覽器抓（`nice_servant.json` 51MB），只用單筆 `/nice/TW/servant/{id}` 與小型 export
- **分層**：`_atlas/`（原始型別子集、正規化、fetch）→ `_engine/`（純 TS 模擬引擎，不碰 React、不 fetch）→ `planner-model.ts`（畫面狀態、localStorage、串接模擬）→ UI。`_engine` 與 `planner-model` 都有 vitest
- **公式權威是 Atlas 的 `fgo-docs` repo（`deeper/battle/`）**，不是 wiki。兩個不能省的細節：① **全部用 32-bit float 計算**（每一步 `Math.fround`；64-bit 在取整邊界會差 1，docs 的 766 vs 767 案例已寫成測試）；② buff 加總照 `buff.md` 的演算法，**哪些 buff type 算進哪個計算項完全由 `NiceBuffList.ActionList` 資料驅動**，引擎不列舉 buff type，上限取「最後一個符合條件的 buff 自己的 `maxRate`」
- **單位沿用 Atlas**：倍率千分比整數、NP 槽 10000 = 100%、`npGain` 86 = 0.86%、卡色代碼 `"1"`=Arts `"2"`=Buster `"3"`=Quick。附加技能 num 100～104：**101 = 附加 2（魔力裝填）、102 = 附加 3（對職階）、104 = 附加 5（技能再裝填）**（100、103 與周回無關，不開放）。禮裝滿破看 skill 的 `condLimitCount`（0 / 4）。同一技能 / 寶具有強化前後多版時取最高 `priority`
- **關卡匯入（`quest-import-modal.tsx`）**：章節清單與章節內關卡（`afterClear === "repeatLast"` = 可周回）用台服，周回的是最後一個 phase。⚠️ **台服的 free 本在 Atlas 幾乎都沒有敵人資料**（資料來自玩家上傳，台服沒人傳），所以 `fetchQuestEnemies` 台服沒有就**退回日服同一個關卡 ID**（數值通常相同但不保證），畫面標示來源、敵人名稱是日文。一波超過 6 隻只匯入前 6 隻（依 `deckId`）。匯入的敵人保留全部 traits 與頭像
- **日服資料**：台服約晚日服 1 年 9 個月，**從者、禮裝、技能、活動的 ID 兩服共用**，用途是「先用日服資料試台服未來活動能用什麼隊伍」
  - **未來活動**（`_atlas/future.ts`）：錨點 = 台服已開、而且比日服晚 ≥ 180 天開的活動中，日服開始日期最晚的那個；列出日服開始日期晚於錨點、台服還沒開、有 `warIds` 的活動。**一定要排除兩服同步開的全球活動**，否則錨點會被拉到現在、清單變空。整關取自日服，`QuestInfo.future` 標示
  - **台服未實裝的從者 / 禮裝**：picker 勾「包含台服未實裝」才合併日服索引（偏好記在 localStorage `fgo-planner:include-jp`）。完整資料一律 `twOrJp`：**同一個 ID 先抓台服、404 才抓日服**（網路錯誤不退回），結果附 `region` 標「日服」。存檔與分享連結不必記來源
  - **相性表與 buff 表兩服合併**（`mergeTables`，台服優先、日服補缺）：只用台服表時日服獨有職階會算錯
  - **技能版本不是「那個活動當下」**：台服從者用台服目前版本（偏保守），日服獨有從者用日服最新版本（偏樂觀）
- **分享連結（`share.ts`）**：狀態 JSON → `CompressionStream("deflate-raw")` → base64url，放在網址 hash `#p=1.<…>`（`0.` = 未壓縮退路），不經後端、不進 server log。解碼端不信任：解壓 64KB 上限（防壓縮炸彈）、再過 `parsePlanner` 逐欄驗證，**敵人頭像只接受 `https://static.atlasacademy.io/` 開頭**（否則可以塞外部圖片當追蹤像素）。開頁讀到後立刻 `replaceState` 拿掉 hash；本機已有隊伍時跳 `<ConfirmDialog>`，按「取代」才換。**頁面已開著時貼上連結只會觸發 `hashchange`，所以也要聽**
- **禮裝類型與效果篩選（`_atlas/equip-tags.ts`）**：類型籤用 `basic_equip` 的 `flag` / `flags`（有些 `flag` 是 `unknown`、要看 `flags`），可複選、任一符合，選擇記在 localStorage `fgo-planner:ce-kinds`。效果籤可複選、全部都要有；來源是整包 `nice_equip.json`（台服解開 17.7MB，例外允許），**只在第一次點效果籤才下載**，IndexedDB 只存 `{ id: 標籤[] }`。判斷只看禮裝技能直接掛給我方的 buff，觸發型不展開。**改判斷規則要把 `EQUIP_TAGS_VERSION` 加一**，否則舊快取不會失效
- **常用隊伍（`team-presets.ts` / `team-presets-modal.tsx`）**：只存 6 格＋魔術禮裝，localStorage `fgo-planner:teams:v1`，上限 50 組；跨裝置靠每組的分享連結。讀回逐筆過 `parseSlots` / `parseMc`，壞掉、重複 id、空隊伍整筆丟。每次操作都**重讀再寫**（另一分頁可能改過）。套用只換 `slots` / `mc`，回合計畫用 `dropSlotRefs` 拿掉指到空格子的指令。改名欄的 Esc 要 `nativeEvent.stopImmediatePropagation()`：**App Router 的 React root 掛在 document，和 `useDialog` 的 keydown 監聽同一節點，`stopPropagation` 擋不住**
- **隊伍格 index ≠ 引擎 party index**：6 格（0..2 前排、3..5 後排）可以有空格，引擎只收已填的從者。UI 與存檔用格子 index，`runPlanner` 交給引擎前轉換、結果用 `partyToSlot` 轉回
- **等級存 0 = 最高等級**：picker 的索引資料沒有 `lvMax`，用 0 就不必先等完整資料
- **回合卡看「技能放完之後」的狀態（`TurnRun.afterSkills`，引擎 `previewSkills`）**：冷卻、NP、場上成員都以「這回合已排的技能全部放完、開寶具前」為準，所以減冷卻當回合生效
- **我方目標可以預先指定**：點回合卡的從者頭像設為目標（UI 本地狀態，不進存檔），之後的單體技能直接套用
- **引擎不輸出文字**，警告是代碼 + 參數（`BattleWarning`），由 `warning-list.tsx` 翻譯。未支援的 func / buff / 目標一律發警告、不默默算錯；和周回無關的（爆擊、暴擊星、防禦、生存）與**戰鬥外的獎勵加成**（友情點、經驗、QP、掉落、活動點數、羈絆）列在 `_engine/battle.ts` 的 `IGNORED_*` 安靜略過。**新看到的「有效果尚未模擬」先判斷是不是戰鬥外效果，是就加進清單，不必實作**
- **同名從者靠 `#格子號` 區分**（`duplicateTags` / `slotLabels`）：有同名時隊伍卡片、回合卡、選技能對象、施放順序、警告都帶 `#1`…`#6`（格子號）。施放順序的標籤是「施放者頭像＋技能名＋→目標頭像」，完整文字在 title／sr-only
- **版面收合**：從關卡匯入的敵人（有 `name`）預設收成一行。`EnemyRow` 的 key 帶名字，否則匯入後會沿用前一個敵人的展開狀態。從者卡的附加技能收進 `<details>`，**不能把 `open` 直接綁在數值上**（改回「未開」那一下整塊會收起來）
- **擊殺機率**：200 種亂數（900～1099）各跑一次。同回合多發寶具視為同一亂數（近似）。下一回合沿用亂數 0.9（保底）的狀態
- **還是假設、要對遊戲實測的**：每 hit 傷害取整方式、Arts chain +20% 的時機、寶具連鎖 OC、**全體寶具的 `attackAfterFunction` 每個敵人各觸發一次**、**`damageNpIndividualSum` 的倍率公式**、後排在每發寶具之後遞補、附加 5 縮短冷卻的時機與上限、我方在後排時冷卻與 buff 回合數凍結。已確認：擊殺那一 hit 也算 overkill
- **觸發型 buff**：svals `Value` = 被觸發的 skill id、`Value2` = 等級，技能另外抓 `/nice/TW/skill/{id}`（巢狀的也收；抓不到發 `triggerMissing`、不中斷）。有模擬的清單在 `_engine/constants.ts` 的 `TRIGGER_BUFF_TYPES`。**`commandattack*` 是「普通攻擊時」，寶具不會觸發**，和受擊／死亡類一起安靜略過
- **場地／關卡特性（`fieldTraits`）**：`funcquestTvals` = 「只在帶有其中**任一**特性的關卡生效」，不處理的話活動限定加成會在任何關卡都算進去。手動模式用場地晶片選，匯入關卡用台服關卡的 `individuality`（台服沒敵人資料也有這個）
- **場地變化、buffRate、行動限制**：① `addFieldChangeToField`：場地特性加進 `state.fieldChanges`，持續 `Turn` 回合、跨波保留，假設是「加上」不是取代。② buff `script.INDIVIDUALITIE` → `BuffSpec.selfIndiv`，持有者側沒有該 trait 就不生效（其他 script 條件仍未判斷）。③ `buffRate`：`script.UpBuffRateBuffIndiv` → `BuffSpec.rateUp`。④ `donotReplace` 擋換人（`swapBlocked`）；`donotAct` / `donotNoble` 不能開寶具（`npBlocked`），技能照常
- **我方換人（`replaceMember`、目標 `ptselectOneSub`）**：`BattleState.field` 記場上各位置的 party index，`BattleSetup.frontline` = 開場在場上的人數（前排有空格時後排**不會**自動補上）。只有場上的人能放技能／開寶具。後排的被動與禮裝效果在**第一次上場**才套用、`entryFunction` 每次上場都觸發、換下場的人**保留 buff**（使用者依遊戲經驗指定）。舊的 3 格存檔讀進來自動補成 6 格
- **敵方後排**：一波最多 6 隻，前 3 隻上場，死掉的格子在每發寶具後由後排遞補；場上和後排都清空才算清場。遞補會重用格子 index，所以擊殺統計看 `EnemyState.uid`
- **未支援**：普攻卡與爆擊、變身類從者（`svtChange`，畫面會標示）、強化前版本切換、受擊與死亡類觸發、台服未實裝的魔術禮裝
- **picker 的名稱是 `basic_servant` 的 `name`（靈基再臨前）**：再臨後改名的從者用新名字搜不到
- 遊戲資料名稱三語系都顯示台服繁中（頁尾註明）；日服資料是日文；職階名用英文（`CLASS_LABEL`）

---

## 荒原拓荒（`games/colony`）

單人掛機殖民地（玩法類 RimWorld：殖民者依優先度自己接活，名稱、文案全部原創）。**後端完全不參與**，沿用 `games` 功能開關，列在 `site-nav.ts` 的 `GAMES`。

- **分層**：`engine/`（純 TS，不碰 React / DOM / 時鐘；`core.ts` 日誌／亂數／心情／經驗值、`events.ts` 每日事件、`raid.ts` 襲擊、`expedition.ts` 遠征、`goals.ts` 目標、`step.ts` 單一 tick、`advance.ts` 依現實時間推進（`catchUp`）與離線摘要（`summarize`）、`state.ts` 型別與開局、`legacy.ts` 傳承、`actions.ts` 玩家操作、`save.ts` 存檔遷移；各有 vitest）→ `useColony.ts`（外部 store：讀寫存檔、每秒推進、多分頁同步，`useSyncExternalStore`，server snapshot 固定 loading）→ `ui/`。**所有數值只在 `engine/defs.ts`**
- **時間**：1 tick = 現實 5 秒 = 遊戲 10 分鐘，1 遊戲天 = 12 分鐘。`catchUp(state, lastTs, now)` 依現實時間算該跑幾個 tick（餘數留到下次），**線上每秒與開頁補算離線是同一支、底下就是連續呼叫 `step()`**，沒有第二套粗估公式。離線上限 12 小時（8640 tick），超過的丟掉；系統時間倒退當作經過 0
- **不變式**：
  1. **殖民者不會死**（引擎沒有死亡狀態；飽食歸零只會虛弱，**襲擊也不死人**）—— 玩家大多時間不在線上（離線 12 小時＝60 遊戲天），會死的話回來常常只看到全滅
  2. 引擎不輸出文字，日誌是代碼 + 參數（`LogEntry`），`ui/ColonyLog.tsx` 的 `useLogText` 翻譯
  3. `engine/actions.ts` 的玩家操作一律回傳新 state（store 把 state 當不可變資料）
  4. 同一份存檔跑同樣的 tick 數結果一定相同（PRNG mulberry32，狀態存在 `state.rng`）
- **存檔**：localStorage `games:colony` = `{ version, rev, lastTs, state }`。`parseSave` 逐欄驗證，壞掉一律回 null → 顯示「存檔無法讀取」，按兩次重新開始時原始內容先備份到 `games:colony:broken`。**格式改了要把 `SAVE_VERSION` 加一、在 `migrate` 補一段並加測試**（`migrate` 會一路遞迴升到最新版）。只改字串值域、不改形狀的（例如 `activity.kind` 多一種）不必升版。私密模式寫不進去照樣能玩，頂部顯示提示
- **多分頁**：每次寫入 `rev + 1`；寫入前先讀 localStorage，別的分頁的 `rev` 比較大就先採用再套用這次的變更，也聽 `storage` 事件
- **「你不在的時候」**：開頁時離上次超過 5 分鐘、或分頁從背景回來時離開超過 5 分鐘才顯示（後者用 `visibilitychange` 的快照比對 —— 背景分頁的 timer 被節流但仍在跑，單看每次補算的 tick 數到不了門檻）。只列大事、只列「回來時還成立」的事（最後一個季節、還在的天氣與商隊、還在病的人、還沒打的預警）；遠征回來 2 次以上合併成 `expeditions`、擊退襲擊 2 次以上合併成 `raidsWon`、商隊收購合併一行；建築與技能升級只顯示次數；`AwaySummary` 只存在 React state
- **特質與事件**：每人 1–2 個特質（`TRAIT_DEFS`，互斥組合 `TRAIT_CONFLICTS`）。每天 08:00 有機率依權重抽一個事件（流浪者加入、豐收／寒流、生病、商隊、襲擊），離線推算時一樣會發生，**也遵守「不會死」**
- **季節、研究、銀幣**：一季 7 天、28 天一輪，由 `tick` 直接算（`seasonOf`），不存在 state。冬天的壓力來自「田數／人數」，刻意不再調。研究一次一項、各自存進度，可排隊（`research.queue`，做完自動接第一個前置已完成的）。銀幣與貨品**不佔倉庫**（`UNCAPPED`；畫面上限一律用 `capFor`、不要直接用 `capOf`）
- **襲擊**：過了第 10 天才會抽到、兩次至少隔 5 天。08:00 預警、6 小時後抵達，預警期間可選迎戰／躲起來／付銀幣打發；**離線時照存檔裡的選擇結算**，銀幣不夠就改迎戰。勝率 = 防禦² ／（防禦² + 強度²）。戰鬥是唯一不是工作的技能（`SKILLS` = `WORKS` + `combat`）
- **目標**（`GOALS`）：**各自判定、先達成先給獎勵**，畫面依順序顯示第一個沒完成的＋下一個（嚴格依序的話「撐過第一個冬天」那段時間其他目標都看不到）。只改 `GOALS` 順序不用升存檔版本（存檔只存做完的目標）。**規則測試的 `colony()` helper 要把 `goalsDone` 設成全部完成**，否則目標獎勵會改資源與人數
- **遠征與遺物**：出門的人 `away = true`，`step` 直接跳過（需求凍結）、**不算進襲擊防禦**（刻意）。「回來後再出發」回來後留在家等，條件夠就自動再去（有人受傷就停的話每次都會中斷）
- **工作分派**（`workOrder` 每 tick 決定同優先度的順序）：烹飪 → 建造 → 種田 → 佇列第一個建築缺的建材 → 研究 → 其餘伐木／採石 → 工藝；**存糧夠時種田排到伐木採石後面、工藝前面**（工藝永遠有事做，排在工藝後面存糧會一直壓在邊緣）。同優先度內分兩輪：第一輪跳過已有 `crew` 人（能上工人數的一半，無條件進位）在做的工作，所以大家會分頭做事，但**優先度仍照玩家設的**
  - **虛弱的人會勉強種田**（效率 ×0.5，`WEAK_FARM_MULT`）：否則冬天吃光存糧 → 全員虛弱 → 沒人種田 → 永久卡死
  - 沒事做時練武（`TRAIN_XP`），練滿（`MAX_SKILL`）才閒晃；戰鬥還沒練滿的人輪到工藝時改去練武（同時最多 `crew` 人、且只在 `canCraft` 時）
  - 工藝做**貨品**，只用超過倉庫上限一半或佇列建築需要量（`craftReserve`）的部分，不跟建造搶料；商隊抵達與離開時各自動收購一次
- **提醒列（`ui/ColonyAlerts.tsx`）**：最多 2 則，依序：糧食（取最嚴重的一則）→ 床不夠 → 研究台閒置 → 襲擊連輸
- **傳承**：破關後開新一輪，`legacyEarned` 換點數買 `PERKS` 永久加成；**同行的夥伴每多 1 人自帶 1 張床和生食**（只多人不多床的話新一輪開局反而更慢）。**「重新開始」保留傳承**（存檔壞掉時沒得保留）
- **飲食與睡眠**：肚子餓又有東西吃就**先吃再睡**；睡著時飽食 < 10 會醒來吃一頓。沒床睡地上的人約一天累倒一次 —— 刻意的，逼玩家蓋床
- **目標庫存預設「不限」**（`TARGET_UNLIMITED` = 99999，欄位顯示空白）
- **全景插圖（`ui/ColonyScene.tsx`）**：版面在純函式 `ui/scene.ts` 的 `sceneModel`（有測試）。**出遠征看 `c.away` 不看 activity**（activity 要到下一個 tick 才更新）。純裝飾，`role="img"` 的 `aria-label` 寫明內容同下方清單。⚠️ Playwright 截圖要用 `svg[viewBox="0 0 400 160"]` 找（`svg[role=img]` 第一個是網站 logo）
- **測試要關掉每日事件**：`colony.test.ts` 用 `vi.mock('./defs', …)` 把 `EVENT_CHANCE` 設成 0；`events.test.ts` 的 mock 用 getter 讀可切換的值（`vi.hoisted`）。測試的 `colony()` 也把特質清空。raid 測試的「躲起來」情境要給殖民者事做，否則閒著練武會讓戰鬥技能變動
- ⚠️ **本機測離線推算時，不要在遊戲頁上直接改 localStorage 再重新整理**：重新整理前的 `pagehide` 會補算並寫回存檔，蓋掉你的修改。要先離開遊戲頁再改 `lastTs`，然後回到遊戲頁

---

## 排班（`tools/roster`）

醫院三班輪班排班，**是為一位醫院放射師做的**（年紀較長，按鈕與字級放大一階，見 `styles.ts`）。**後端完全不參與**（姓名不上傳、也不需要伺服器算），沿用 `roster` 功能開關。2026-12 以前是後端 `POST /roster` 的兩班制環狀 pattern，換成這版時前後端舊碼一併刪除。檔案：`engine.ts`（純數字求解）→ `model.ts`（存檔、月份、轉換）→ 元件（`roster-client.tsx` 管狀態）。

- **求解是模擬退火，不是構造法**：醫院輪班的起點是個人限制（預假、固定班、只上白班的人），舊版的環狀 pattern 容不下。貪婪初解後做三種交換（同日兩人互換、同人兩日互換、改單格），成本分硬性（每班最少人數、不可接的班、連續上班上限，各 1000）與軟性（應休天數 300、多出的人力依班別順序與平方項分攤、各班與假日休假平均、段內換班、零碎排法）。只保證盡量不違反硬性規則，**不保證最佳解**；20 人 31 天約 0.15 秒、60 人約 0.4 秒，UI 分段跑（每段 15000 次迭代後讓出主執行緒）顯示進度
- **排不出來要講清楚**：`checkRoster` 回機器可讀的問題（哪天哪班缺幾人、誰哪天接了不可接的班、連上幾天、休幾天），文案在 `Roster` namespace。有空格的那天不報人力、有空格的人不報應休（還沒排完的表報這些沒意義）
- **格子編輯用「選筆再點格子」**，不是點格子循環切換：四種值循環要點好幾下，對不常用電腦的使用者容易亂。自己填的格子一律鎖定（粗體底線），自動排班只動其他格子
- **假別**（特休、病假，可自訂最多 8 種，`RosterSave.leaves`）：引擎裡一律是 `LEAVE = -1`，**只會出現在 `fixed`**（`buildProblem` 不看鎖旗標，請假格永遠當鎖定）。不算上班人力、不算應休天數（例休）——請假不會讓人少排休，等於那個月多休；會中斷連續上班、跨過請假不檢查不可接的班。每人一列多一欄「假」（有假別才顯示）。預設假別的代碼與名稱在建立存檔／升級舊存檔時照當下語系寫進去（`defaultLeaves(t)`），之後就是使用者資料，換語系不跟著變。刪班別或假別時 `dropCellValue` 把所有月份填了它的格子清空解鎖（否則留下鎖定的「?」，自動排班也補不進去）
- **跨月接班**：每月各排一張表，但 `buildProblem` 會讀上個月那張的最後一天與月底連上天數（`prevLast` / `prevStreak`），1 日的不可接的班、連續上班都接著算，求解與 `checkRoster` 同一套。上個月沒有表或那格空著就當不知道。**只往前看**：改上個月時不會回頭檢查已排好的這個月（切到這個月時問題清單才會出現），因為正常是照月份順序排
- **鎖住前幾天**（`lockThrough`）：把 1 日～選定日已經有值的格子都標成鎖定，月中有人請假要重排後半月時，前面已經上過的班不會被自動排班改掉。空格不鎖。預設選昨天（排的是本月時）
- **應休天數自動值 = 本月假日天數**（週末＋點日期標的國定假日，比照行事曆紅字），可設全體值或個人值。不可接的班預設 小夜→白、大夜→白、大夜→小夜（輪班間隔 11 小時），以矩陣勾選可改
- **存檔**：localStorage `tools:roster`，每個月份各一張表（換月不洗掉），格子以人員 id 對應（增刪、排序人員不錯位）。讀不出來時另存 `tools:roster:broken` 再開新表。**格式改了要把 `SAVE_VERSION` 加一、在 `parseSave` 補轉換並加測試**（1 → 2 是 2026-12 加假別，舊存檔補預設假別；班別、假別、休的 id 撞在一起不收）。資料只在單一瀏覽器，所以有備份檔匯出／匯入（同一支 `parseSave` 驗證，匯入前 `ConfirmDialog` 確認取代）
- **測試**：演算法與存檔在 `engine.test.ts` / `model.test.ts` / `print.test.ts`；整條操作（加人、預填、自動排、復原、重新整理仍在、列印、人手不足提示、假別保留且不扣休、鎖住前幾天後重排只動後面、1 日接著上個月底檢查、分享連結與編輯中的表一致且換語系仍在）在 `e2e/public-roster.e2e.ts`；分享編解碼在 `share.test.ts`。改 `engine.ts` 權重後兩邊都要跑
- **列印**：`print.ts` 另組一份只有班表的 HTML（A4 橫向、假日欄灰底），丟進隱藏 iframe 列印，不靠 `@media print` 藏網站其他部分（漏藏一個就多一頁，頁面上的橫捲容器也會被切）
- **分享連結**（`share.ts` → `view/`）：當月整份班表壓進網址 `#` 後面（`2.` + base64url(deflate-raw(JSON))，9 人約 470 字元、20 人 < 1500；`2.` 加了假別 `l`，`1.` 照樣解碼、當成沒有假別），`/tools/roster/view` 在 client 解開顯示唯讀表。選 `#` 而不是存伺服器：fragment 不進 request／log／Referer，「資料不上傳」不破，也不用後端表與過期清理；代價是連結是快照，改班要重新複製（面板跟著 `save` 物件，一改就收起來）。**格式要改就換前綴（下一版 `3.`）並保留舊版解碼**：連結已經傳出去了。解碼嚴格驗證（長度、格子值、月份天數）並限制解壓後大小（解壓炸彈）。名稱在分享端解析成字，看的人的語系只影響表頭與星期；列印與檢視都走 `toPrintData`，兩邊必然一致。`LocaleSwitcher` 換語系會帶著 hash（否則切語系就變空白）。檢視頁 noindex；格寬放在格子內層的 div 而不是 td（td 的 width 只是建議值，窄螢幕上表格會把欄位壓到比字還窄，手機上「Off」擠進隔壁格）
- **沒做的**（等使用者回饋）：技能搭配（每班要有資深）、值班／備勤（與白班同一天重疊，一格放不下）、儀器／站別分配、跨月公平、手機操作最佳化（31 欄在手機只求看得到）

## 數獨（`games/sudoku`）

單人數獨，**後端完全不參與**，沿用 `games` 功能開關。分層同荒原拓荒：`engine/`（純 TS，不碰 React / DOM / 時鐘）→ `useSudoku.ts`（外部 store：存檔、計時、多分頁）→ `ui/`。

- **題庫是預先產生的**（`engine/puzzles.ts`，四種難度各 200 題），由 `scripts/generate-sudoku.mjs` 產生，不要手改。遊玩時用 `transform.ts` 換數字／行列／轉置，難度與唯一解不變。不在瀏覽器即時產題：高級以上要試很多盤才有一題，手機會卡
- **難度 = 解題需要的最難技巧**（`engine/techniques.ts`），不是提示數：初級與中級只用唯一數（差在提示數 ≥ 36／≤ 32）、高級用到區塊排除與數組、專家用到 X-Wing／XY-Wing／劍魚。題庫每題都能用這些技巧解完，所以提示一定找得到下一步
- **每日一題只由台北日期決定**（`dailyPuzzle`，週一最簡單、週日最難）。⚠️ `rng.ts`、`transform.ts`、`pick.ts`、題庫**任何一個改了，每天的題目都會變**：部署前後載入的人同一天拿到不同題。`sudoku.test.ts` 用 inline snapshot 釘住，要改就挑台北午夜前後部署
- **存檔**：localStorage `games:sudoku` = `{ version, rev, games: { free, daily }, records }`，兩種模式各留一局。只存題目不存答案，讀檔時重算並確認唯一解；壞掉回 null → 顯示「存檔無法讀取」，重新開始時備份到 `games:sudoku:broken`。**格式改了要把 `SAVE_VERSION` 加一、在 `parseSave` 補轉換並加測試**。多分頁用 `rev` 判斷新舊，同荒原拓荒
- **計時**：每秒累加到 `pendingMs`，有操作、暫停、切分頁、離開時才寫進存檔。只在看得到盤面時計時，兩次累加之間最多算 2 秒（電腦睡眠不會觸發 `visibilitychange`）。「這題重來」不歸零時間與提示次數，否則看完提示重來就能刷最佳時間
- **紀錄**：用過提示算完成、不列入最佳時間；每日一題的成績記在題目那天（昨天沒做完的今天接著做，算昨天的）
- **手機版面**：320×568 也要一屏看完盤面＋按鍵。提示卡在 `md` 以下**取代**按鍵區、高度補成一樣（`min-h-36`，改按鍵高度要跟著改）：接在按鍵下面小螢幕看不到「填入」，插在上面會把按鍵往下推、害人按錯。`public-sudoku.e2e.ts` 三語系守著
- **音效**（`engine/state.ts` 的 `soundOf` 決定、`_shared/sound.ts` 的 `sudoku()` 發聲）：**只能反映畫面上看得到的事**（重複、填滿），不能拿答案比對 —— 對錯聽得出來的話，亂填聽聲音就能解題。在 store 的操作裡播，靜音偏好與全站共用
- **自動筆記**（`fillNotes`）只看盤面、不看答案，所以不算提示；一次寫入、一次復原
- **按完就消失的按鈕**（填入提示、這題重來）要呼叫 `focusBoard()` 把焦點還給盤面，否則焦點掉到 body、鍵盤操作中斷

---

## 部署

**2026-12-25 起 production 改跑 `rust-frontend/`**：本檔講 Next.js 伺服器的部分（proxy、Data Cache、Server Action、圖片最佳化）只適用本地開發，正式站的對應做法見 `rust-frontend/README.md`。下面是退回 Next.js 版時的流程，細節見 `README.md`「部署」一節。動手時要記住：

- **push `master` = 直接上 production**（`build` 與 `test` 並行、閘門在 `deploy: needs: [test, build]` —— **test 不過不會部署，但 image 仍會推上 Docker Hub**）
- `build` job 在 push 前先起 container 跑 `scripts/smoke-test.sh`：首頁 200 + `/_next/image` 不同 `w` 大小必須不同，擋下 `next build` 過、standalone 卻起不來或靜默不縮圖的 image（`next.config.mjs` 的 `outputFileTracingIncludes`）。本機跑法：`.next/standalone` 複製到專案外、`node server.js` 後對它跑腳本；**重跑反向測試前要刪 `.next/cache/images`**，否則讀到快取會誤判通過
- **env 全部 runtime 注入**，image 不含任何設定值；build 階段不需要 env（fetch 失敗有 fallback + 10s timeout）
- 本目錄**沒有** `docker-compose.yml`；部署編排只有 monorepo 根 `deploy/docker-compose.yml`。本地驗證 image 用 `docker run`

---

## WS 架構

- 全站用 `libs/ws-context.tsx` 的 `WsProvider`（layout 注入），建立單一 WS 連線
- **admin 身分連線走一次性 ticket**：root layout 只傳 `hasSession` 布林（token 不進 RSC payload），client 連線前打同源 `POST /api/auth/ws-ticket`（server 端用 session cookie 換 30 秒一次性票），再以 `?ticket=` 連 WS；**每次重連都換新票**，換票失敗退回匿名連線。JWT 不出現在 WS URL / access log
- `user_joined` / `user_left`、`torrent_*` **只推給 admin 連線**；推給所有人的只有 `blog_created`（理由見 backend ARCHITECTURE「WebSocket 推送」）
- 訊息格式 `{ type, data, game? }`（`WsMessage`；`game` 只有對戰遊戲用）。`WsEventType` 由後端 `structs/ws.rs` 的 `WsEvent` enum 自動產生；`WsNotifyEventType` 是會彈 toast / 進通知列表的子集（排除每秒推一次的 `torrent_*`）
- 訂閱用 `useWsContext()` 的 `subscribe(type, fn)` / `unsubscribe(type, fn)`（listener 第二參數拿到整則 `WsMessage`）；上行用 `send(type, data?, game?)`（連線未開時暫存，onopen flush）
- 通知頁 `app/[locale]/(public)/dashboard/notifications/`（`components/ws/notification-feed.tsx`）。要再開 debug 頁記得同時加進 `proxy.ts` 的 `memberPaths`
- 全站 toast 是 `components/ws/ws-toast.tsx`（掛在 `(public)/layout.tsx`，文案走 `Ws` namespace）
- `app/admin/(main)/ws/` — 後台查看線上連線 + 對指定連線送訊息
- **檔案直傳** `app/admin/(main)/transfer/`（同一 admin 帳號的裝置互傳，權限 `ws:read`、功能開關 `file_transfer`）。WebRTC DataChannel 直連、**只用 STUN 不設 TURN**，打不通 15 秒後告知失敗；WS 只走 signaling（`transfer_*`，協定權威 `protocol/transfer-wire.md`）。`useFileTransfer.ts` 是狀態機（一次一個傳輸，WebRTC 回呼一律讀 ref）、`transfer-model.ts` 放常數 / wire 型別 / 純函式、`transfer-panel.tsx` 是 UI。**WS 重連不影響進行中的傳輸**，只在 `onReconnect` 重送 `transfer_join`。接收端整份檔案暫存在記憶體（>1GB 接受前警告）；手機用 `navigator.share({ files })`、PC 用下載連結；傳輸中拿 `navigator.wakeLock`。`transfer_*` 不列入 `WsEventType`（點對點訊息，不該彈 toast）

### 對戰遊戲平台（`app/[locale]/(public)/games/`）

- 象棋 `chess`、西洋棋 `western_chess`、五子棋 `gomoku`、圍棋 `go`、暗棋 `banqi` 複用 /ws 端點。大廳/桌位/配對/計時/斷線全遊戲共用 `_shared/`：`useRoomBase`（WS 訂閱/join_lobby/錯誤映射/重連/unmount 離場，三個 room hook 共用）、`useGameRoom` 房間狀態機、`GameFrame`（`extraControls` / `extraStatus` 槽）、`Lobby`、`Clock`、`useBoardCursor`、`pointer`、`sound`、`wire` 型別、`HowToPlay`、盤面素材 `BoardWood` / `XiangqiPiece`、`useRemovedPieces`、`GameNotice`、`nickname`、`useActionAlert`
- 各遊戲只寫 `XxxBoard`（盤面渲染 + 走步意圖）＋ `XxxGame`（接 useGameRoom）＋ `xxx-logic`（純資料模型）。新增 2 人對戰遊戲＝這三檔 + page + i18n namespace + `site-nav.ts` GAMES 一行（另補 `GamesHub.items`）+ `GameId` union
- 信封 `{ game, type, data }`，`game` 必填、上行帶下行過濾。**server 權威裁判，前端不複刻規則**（合法步提示也是 server 給的資料），收 `move_made` 才更新盤面。**協定看 `protocol/games-wire.md`；象棋棋規以後端引擎為準**
- **盤面大小一律走 `_shared/BoardWood.tsx` 的 `boardStyle`（`GameFrame` 盤位是 size container，盤面用 cqw／cqh 取放得下的最大等比）**，不要用 `width`/`height` 屬性＋`max-w-full max-h-full`：寬高各自被壓、比例跑掉，拖曳會落到別格（`toViewBox` 拿整個 svg 盒子換算），西洋棋還會蓋住自己的時鐘與認輸鈕。`games-board.e2e.ts` 守著
- **農場的黏頂橫幅（`FarmStatus`）在手機上每一列固定高度**：它在行動板上方，文字行數隨別人的動作變，高度跟著變的話要按的格子會跳走。加新的一列也要固定高度
- **盤面質感**：木紋盤面走 `_shared/BoardWood.tsx`（gradient id 由 `useId` 產生）。棋子立體感靠 `radialGradient`，**陰影用漸層圓（`PieceShadow`）不用 `feDropShadow`**（圍棋滿盤 361 顆，每顆跑一次濾鏡太貴）。象棋子造型在 `_shared/XiangqiPiece.tsx`（象棋與暗棋共用）。動畫 class 在 `globals.css`（`piece-drop` / `piece-slide` / `piece-capture` / `piece-flip`），`prefers-reduced-motion` 關閉。被吃殘影由 `useRemovedPieces` 比對前後盤面（render 中調整 state，不用 effect）。只有 `lastMove` 那顆播動畫，所以中途進場／重連不會整盤一起動
- **西洋棋棋子是 SVG（`western-chess/WcPiece.tsx`，Cburnett 棋子組、BSD 授權，版權宣告在檔頭），不要改回 Unicode 字元**：♛ ♟ 在 Windows 會被彩色 emoji 字型接手、`fill` 失效，白子永遠是黑的。Unicode 只剩 `wc-logic.ts` 的 `pieceName` 給 aria-label 用（白方用空心 ♔，否則白王會被念成黑王）。格色／標示沿用 Lichess 慣例
- **鍵盤與螢幕閱讀器**：`_shared/useBoardCursor.ts` 提供 roving tabindex（整個盤面只有一個 tab 停留點，方向鍵移動、Enter/Space 落子），命中層元素帶 `role="button"` + `aria-label`（語言中立，不進 i18n）。方向鍵走**視覺方向**（`flipped` 由我方顏色決定）。⚠️ **命中層必須每格都渲染，包含已有子的格** —— 那同時是游標的落腳處，跳過的話游標與焦點分家、之後的方向鍵全失效。**游標起點**（`initial`）：象棋／西洋棋是自己的帥／王、五子棋／圍棋是天元、暗棋 [0,0]。焦點框是 `svg [tabindex]:focus-visible` 的 3px 近黑框（全站那條落在木紋上看不見）。五子棋／圍棋的格子名稱與盤邊刻度共用 `_shared/GridCoords.tsx`（欄字母跳過 I、列數字由下往上）
- **合法步提示**：`room.hints`（server 推的 `hints`）。象棋／西洋棋／暗棋畫選中子的合法目標，圍棋畫禁著點紅叉並在前端先擋（**判定仍在 server**），五子棋沒有
- **拖曳落子**：滑鼠／觸控筆按下己方子進拖曳（`_shared/pointer.ts` 的 `toViewBox`），放開處落子。**觸控不進拖曳**（會與頁面捲動打架），觸控維持點選→點目標
- **觸控二次確認**：圍棋／五子棋落子與暗棋翻子在觸控裝置上先畫半透明預覽 + 琥珀色提示環，再點同一點才送出（`isTouchPointer` 看 `pointerType`）—— 手指命中面積比格子大，而這幾個動作不可撤回
- **時鐘**：`_shared/Clock.tsx` 吃 `baseMs` + `baseAt`，每 tick 用 `Date.now()` **重算**而非累減（背景分頁 timer 被節流，累減會把少扣的時間永久留在畫面上）。⚠️ 計算放在 effect 裡：render 期呼叫 `Date.now()` 會被 `react-hooks/purity` 判為不純（`useGameRoom` 的 WS handler 包了一層模組層 `nowMs()`）
- **走步被拒有話說**：`room.moveError`（i18n key）顯示在狀態列（`aria-live="polite"`），4 秒後消失。reason → key 走 `useGameRoom` 的 `ILLEGAL_KEYS` 白名單（引擎新增 reason code 不該變成缺 key 訊息）
- **pending 有逾時**：送出 move 後 6 秒沒有任何回覆就解鎖盤面並提示 `moveTimeout`（否則封包掉了就永久鎖死）
- **結束畫面**：勝負／原因之外有手數、耗時與最後 6 手記譜（`useGameRoom` 收各遊戲 `formatMove` 的短記譜）。記譜：象棋＝傳統記法（`chess-logic.ts` 的 `xiangqiNotation`，有測試）、暗棋＝`車↑`／`炮×馬`／`翻帥`、五子棋／圍棋＝`H8`、西洋棋＝`e2→e4`。`formatMove` 在 `onMoveMade` **之前**呼叫，讀 `boardRef` 拿走子前的局面 —— ⚠️ `boardRef` 必須在 `onMoveMade` 裡**同步**更新，不能用 effect（兩手在 render 前連續到達時第二手會拿到舊局面）
- **暱稱記住**：`_shared/nickname.ts` 存 `localStorage['games:nickname']`；大廳在 SSR 與 hydration 時都是「連線中」畫面、輸入框要等 `room_list` 才渲染，所以在 `useState` lazy initializer 讀不會 hydration mismatch
- **notice**：大廳、房間與對局畫面都用 `_shared/GameNotice` 顯示 error，否則任何錯誤都變成按了沒反應
- **斷線重連**（阿瓦隆、農場同）：協定不支援對局重連（任一人斷線即中止），WS 自動重連後 `onReconnectReset` 回大廳，原本在房內 / 對局中就先設 notice `closed_disconnected` 講明原因。client 先察覺斷線時，server 要等 pong 逾時（最長約 90 秒）才清房
- `useActionAlert`（`_shared/`，阿瓦隆與農場共用）：輪到自己時響一聲 + 震動，分頁在背景時標題閃爍。事件音效在 handler 裡播，**不要放進 setState updater**（StrictMode 會呼叫兩次）

### 阿瓦隆（`games/avalon/`）

- 5–10 人社交推理，**不走 `_shared` 2 人框架**（無大廳/桌位/Fischer），但底層共用 `useRoomBase`。`useAvalonRoom`（N 人房狀態機 + 私有角色 + 階段機）、`AvalonLobby` / `AvalonRoom` / `AvalonPlay` / `AvalonChat`。**N 人房共用層**（阿瓦隆、農場）在 `_shared/`：`n-room-wire.ts`（大廳／房 wire 型別，各遊戲的 `RoomUpdateData` extends `NRoomUpdate`）、`NRoomLobby`（建房選項用 `createOptions` slot）、`NRoomWaiting`（開局前等待畫面，標籤／聊天用 `badges` / `footer` slot）；`AvalonLobby` 等只剩遊戲特有的部分。協定看 `protocol/games-wire.md`「三、阿瓦隆」
- **對局畫面**：`AvalonTable` 圓桌（自己固定在正下方；隊長挑隊員、刺客挑目標都直接點座位；桌面中央是任務軌 + 否決軌，各輪失敗票門檻吃 `role_assigned.fails_required`，**規則以後端為準、前端只顯示**）、`AvalonRoleCard`（開局翻牌揭示；對局中按住才看，避免面對面玩被瞄到）、`AvalonQuestReveal`（server 只給失敗張數，卡片順序用輪次做確定性打散，純演出）
- 身分提示（`knownHint`）在開了莫德雷時對梅林、開了奧伯倫時對其他壞人註明「X 不在名單內」—— 名單少一人是規則，不講會以為是 bug。連續否決 4 次時行動區明講「再否決壞人直接獲勝」
- **特殊角色有人數門檻**：房內一律看後端 `room_update.can_start` / `min_players`（已把角色門檻算進去）。`avalon-types.ts` 的 `minPlayersFor()` 只剩建房表單的提示用（房還沒建、沒有 room_update），鏡射後端 `roles.rs`、有單元測試對照 —— **改 `roles.rs` 的 `good_evil` / `build_roles` 要一起改這支**
- ⚠️ **私有角色（`role_assigned`）只存本地、絕不外送/不渲染給他人**；切頁送 `leave_room`
- 手機版角色卡與行動區一律並排（疊起來時行動鈕被擠出畫面）

### 農場經營（`games/farm/`）

- 2–4 人 worker-placement、完全資訊。同阿瓦隆的 N 人房模型（`useFarmRoom` / `FarmLobby` / `FarmRoom` / `FarmPlay`）；**每動作後 server 廣播完整 `state`，前端整盤重繪**。`state` / `room_update` 逐人帶 `your_seat`。協定看 `protocol/games-wire.md`「四、農場經營」
- **檔案分工**：`FarmPlay`（組裝 + 語音/提醒）、`FarmStatus`（sticky 現況橫幅 `top-12.5`：輪到誰、輪次進度、收穫糧食預估、語音字幕、error notice）、`FarmActionBoard`（行動格分組，顯示被誰佔 / 未開放 / 我做不了的原因；複合動作 `sow` / `build_rooms` / `fences` 走 `Modal` + 步進器）、`FarmBoard`（`PlayerPanel` + 5×3 抽象格：依「房→田→牧場→散畜舍→空地」順序填，**不是真座標**）、`FarmLog`、`farm-ui.ts`（圖示/分組/座位色）
- **`farm-rules.ts` 是前端鏡射的規則數字**（花費、收穫餵食估算、「確定做不了」的判斷），只用來預覽與提早擋按鈕；**改後端 `engine.rs` 的花費 / 煮食 / 收穫規則要一起改這支**
- **結算 `FarmGameOver`**：名次＝「分數比我高的人數 + 1」（同分同名次，與語音同算法）；計分明細表資料來自 `game_over.breakdown`（後端 `score_breakdown`，前端不複刻計分規則），項目 key 當 i18n key `Farm.score_{item}`，後端改名或增減項目要同步
- **行動紀錄與語音事件由前端推得**：`useFarmRoom` 比對前後兩則 state 產生 `FarmEvent`。每則 state 有序號 `stateSeq`，語音只念 `seq === stateSeq` 那批
- **語音導覽**：`narration.ts` 組台詞（純函式；**只講狀態不給策略建議**；自己剛做的不念）。`useFarmVoice` 走 `libs/speech.ts`；自動念可關（`localStorage.farm_voice_off`）；第一次點擊呼叫 `unlockSpeech()` 解 iOS 的自動念限制
- **拿資源飛行動畫**（`useFlyingResources`）：純 DOM（Web Animations API、元素掛 `document.body`），不經 React state。起終點靠 `data-farm-action` / `data-farm-res="<seat>:<res>"` / `data-farm-grid` / `data-farm-workers` 找 —— **改 `PlayerPanel` / `ActionCard` 結構時別把這些屬性弄掉**，動畫會靜默消失。對照在 `farm-ui.ts` 的 `ACTION_GAIN`；`prefers-reduced-motion` 或起終點不在畫面內 → 只彈數字

---

## 已知的技術債（刻意未做）

只列**還沒處理**的項目，做完就刪掉（過程寫在 commit message）。下列都已確認存在、有具體落點，不必重新調查。

### 擺放
- `vocab-ja` 跨目錄 import `../vocab/{vocab-client,load}`：徹底解掉得做成 `vocab/[lang]/page.tsx`，但兩頁路徑已對外（含 sitemap / site-nav）
- 最大的元件檔是 `vocab/vocab-client.tsx`（約 720 行，拆過一次後隨改版又長回來）、`tools/fgo/fgo-planner.tsx`（約 470）、`components/header.tsx`（約 400）、`admin/(main)/vocab/vocab-admin-client.tsx`（約 370）；純邏輯／資料檔（FGO `_engine/battle.ts`、數獨 `engine/puzzles.ts`）不算。目前都未動，要拆時再判斷關注點

### UI 一致性
- admin 有 7 個 `loading.tsx` 沒用 `components/loading/*`。**刻意不再收**：後台只有管理員在用，各自對齊自家版型；其中 `games` / `ws` / `members/[id]` 手抄了 `table-skeleton` 的形狀
- `fixed inset-0` 除 `modal.tsx` 本身外還剩 7 個檔案（抽屜、選單、命令面板、遊戲結局遮罩、文章圖片燈箱，`Modal` 刻意不收）

### 未採用 Cache Components / Partial Prefetching（刻意延後）
Next 16.3 的 Partial Prefetching、16.4 的 `navigation()` / `'use cache: private'` / `instant()` 都**要先開 `cacheComponents: true` + `partialPrefetching: true`**；官方主推這條路，遲早要遷。不做的理由是流量小、單機自架、1G RAM，skeleton 也不是痛點。遷移要先解：
1. **root layout 讀 `cookies()`**（`<html>` 的 `dark` class、`hasSession`）：cacheComponents 下在 `<Suspense>` 外讀未快取資料會 build 失敗，而 `<html>` 包不進 Suspense —— 深淺色得改成 client 端讀 cookie（head inline script 已有 `followSystem` 的先例），`hasSession` 下放到 Suspense 內的 client 元件
2. **`(public)/layout.tsx` 也讀 `cookies()`**（member JWT 驗證 + 深淺色），同樣要拆進 Suspense
3. **next-intl 的 `getLocale()`** 讀 request，要改走 `params.locale` + `setRequestLocale`，牽動全部頁面
4. **自架的 `'use cache: remote'` 預設存 Node 記憶體**，VPS 有 OOM 前科，要先決定上限或改接 Redis
5. `instant()` 防退化測試要從零建（2026-12-13 起已有本機 Playwright E2E，見「工具鏈」，可直接加在 `e2e/`；`instant()` 要另裝 `@next/playwright`）

遷完後的落點：先試 `blogs`（`next: { tags }` + `updateTag` 換成 `'use cache'` + `cacheTag` 幾乎一對一），清單 → 文章頁用「hover / focus / touch 才把 `prefetch` 切成 `true`」避免整片預抓；member 頁用 `'use cache: private'` 讓上一頁不重抓。

### 已查證「不是問題」，別再動
- **`(public)/loading.tsx` 用裸 `Loader2` spinner 而不是 `PublicPageSkeleton` 是對的**：會落到它的頁面多半是 games / tools 與 login —— 純 client 互動、沒有要等的資料、通常已被 prefetch，很少真的看到
- **avalon 的 `iAmHost` 用本地 `useState` 是正確的**：後端依 `K::SEAT_IN_ROOM_UPDATE` 決定要不要逐人注入 `your_seat`，avalon 吃預設 `false`，seat 從私有 `role_assigned` 拿，開局前只需要 host 旗標；而且 host 離開＝解散房間
- i18n 三語系 key 完全同步；`types/` 的 barrel 100% 遵守；`api/` 資料存取檔全部 `server-only`、`.actions.ts` 全部 `"use server"`
- `usePagedList` 的消費點用法一致，沒有頁面自己手刻「載入更多」
- `next/image` 慣例乾淨：原生 `<img>` 只剩 3 支列明例外（見「圖片系統」）
- **`useAlarm` 與 `useTimer` 的倒數狀態機早就抽好了**（`hooks/useCountdownCore.ts`），別再提案抽 `useCountdownTo`
- **`components/loading/*` 的 4 支骨架都有多個消費點**，不是為抽而抽
- **全庫沒有孤兒模組**（`components` / `libs` / `hooks` / `api` / `types` 逐檔掃過 import）
