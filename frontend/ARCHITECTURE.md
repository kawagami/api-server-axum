# kawa-web frontend — 架構與慣例

> 功能清單、本地開發與部署流程見同目錄 `README.md`；本檔是內部架構、慣例、踩過的坑與已知技術債。
> 對戰遊戲的 WS 協定在 monorepo 根 `protocol/games-wire.md`（前後端唯一契約）。
> 引用 `docs/**` 的連結指向**不進版控**的本機文件，只當備查；要長期成立的結論一律寫在本檔本文。

---

## 專案概述

個人部落格 + 工具整合平台。Next.js 16 App Router，後端為 Rust Axum（`https://api.kawa.homes`）。

---

## 架構慣例

### Server / Client 邊界

- **Server Component**：預設，不需任何指令。頁面（`page.tsx`）、layouts、`components/` 皆預設 server-side
- **Client Component**：需互動狀態時標 `"use client"`（hooks、事件處理、context 消費）
- **`"use server"`**：只用在 async function（Server Actions / `api/` 檔案），絕對不加在 component 或 page 檔案頂部
- 不要在 Server Component 裡用 `useState` / `useEffect`

### API 請求分層

```
api/                  ← fetch 封裝，一個資源一個檔案（blogs.ts / portfolio.ts / images.ts …），named exports
libs/adminRequest.ts  ← admin 操作（session cookie），401 → /admin/login。**server-only，不是 "use server"**（見下）
libs/memberRequest.ts ← member 操作（access_token cookie），401 → /{locale}/login（getLocale 取當前 locale）
libs/fetchApi.ts      ← 無認證 fetch 封裝（!res.ok 時丟 ApiError）
libs/api-error.ts     ← ApiError 型別 + apiErrorStatus / apiErrorMessage
libs/admin-route.ts   ← 後台讀取 Route Handler 的共用殼 adminJson()（server-only）
libs/admin-queries.ts ← 後台輪詢讀取的 client 端版本（打 app/api/admin/**，client-only）
types/index.ts        ← 後端 API 共用型別（Blog、User、Stock 等）
```

- **一個資源一檔**：同資源的 CRUD 全放同檔 named exports（如 `api/portfolio.ts` 匯出 `getPortfolioSummary` / `postPortfolio` / `putPortfolio` / `deletePortfolio`），不再一函式一檔
- 公開資料用 `fetchApi<T>()`（自帶錯誤處理），不手寫 raw fetch
- 需認證的操作（admin CRUD）用 `adminRequest<T>()`（泛型，回傳型別安全）
- member 自身資料（如 `getCurrentMember`）用 `memberRequest<T>()`
- 所有 api/ 檔案都是 `"use server"`（`scripts/check-conventions.sh` 逐檔檢查第一行）
- ⚠️ **`libs/adminRequest.ts` / `libs/memberRequest.ts` 是 `import "server-only"`，絕對不要改回 `"use server"`**（2026-09-25 修）。`"use server"` 會把 export 登記成 Server Action（有 action ID、server 會受理呼叫），而這兩支收的是**完整 URL** 並自動帶上 session token —— 當時 build 產物的 action manifest 裡確實有它們，只是 ID 沒進 client bundle 才打不到；哪天被 client 元件 import，就是免登入也能用的 SSRF 代理（打得到內網 `backend:3000` / database 並把回應帶回去）。`server-only` 讓誤 import 直接 build 失敗；conventions 腳本也擋 `libs/` / `components/` / `hooks/` 出現 `"use server"`
- **後台「會被輪詢或連續觸發」的讀取走 Route Handler，不走 Server Action**（2026-09-25）。Next 在 client 端**一次只送一個 Server Action**（後一個等前一個跑完，Next 文件 server-actions「Sequential dispatch」），輪詢與使用者操作（載入更多、展開軌跡、刪除…）因此互相排隊。現在 `app/api/admin/{games,ws/connections,metrics,stats/visitors,logs,audit-logs}/route.ts` 各包一支 `api/*.ts` 的讀取函式（`libs/admin-route.ts` 的 `adminJson`：`unstable_rethrow` 讓 adminRequest 的 401 redirect 照常變成 307、其餘錯誤沿用後端狀態碼 + `errorData`；參數白名單、列舉值不合法就當沒給），client 端 `libs/admin-queries.ts` 提供**同名同簽名**的函式（`fetch(..., { redirect: "manual" })`，307 時自己導去 `/admin/login?redirect=`，不白抓登入頁 HTML），6 個輪詢元件只換 import 來源。**不做通用代理**（那等於把 adminRequest 開成 endpoint）；寫入照舊走 Server Action。仍走 Server Action 的讀取：其他 `usePagedList` 消費點、前台 vocab / 持股歷史 / 文章留言 —— 沒有輪詢，排隊的影響小，碰到再搬。2026-09-25 本機實測：6 支 route 帶 session 皆 200、未登入 307、session 被後端撤銷 307 並保留 redirect 路徑、後端稽核確實以 admin 身分記到 route 發出的呼叫
- **`api/github.ts` 是唯一手寫 `fetch(` 的 api 檔**：它打的是 GitHub 公開 API 而非自家後端，套不上 `fetchApi`（那支拼 `API_URL`、丟 `ApiError`）。仍守 `"use server"` + named exports；失敗一律回空陣列（`/changelog` 顯示空狀態），不讓 GitHub 掛掉變成整頁 500
- **分頁端點的 api 函式一律回整包 `PaginatedResponse<T>`，不在 api 層解包成陣列**（2026-08-03 統一，2026-08-07 隨後端補齊 total 擴到全部端點）。解包等於替所有呼叫端丟掉 `total`。消費端直接把函式當 fetcher 餵給 `usePagedList`（`load(page => getXxx({ page, per_page: LIMIT }))`），`total` 由 hook 回傳。`adminRequest` / `memberRequest` 可能回 null，故一律 `return res ?? { data: [], total: 0 }`（範本 `api/admin-vocab.ts`）

### 環境變數

- `process.env.API_URL`：後端 base URL（server-side only；production 是 docker 內網位址 `http://backend:3000`，compose service 名，見 `deploy/docker-compose.yml`）
- `process.env.API_PUBLIC_URL`：後端**公開** base URL（`https://api.kawa.homes`），拼給瀏覽器直接打的連結用（如 torrent 下載連結）；沒設 fallback `API_URL`（本地開發兩者相同）
- `process.env.WS_URL`：WebSocket URL（server-side 讀，經 WsProvider 的 `wsUrl` prop 傳給 client；**不用 NEXT_PUBLIC_**，避免 build 時烤進 bundle）
- `process.env.JWT_SECRET`：JWT 驗證用，不暴露前端
- `process.env.GITHUB_REPO`：`/changelog` 的資料來源 repo（`owner/name`）。**沒設時 fallback `kawagami/api-server-axum`**（本站自己的 repo，本地與 production 零設定就能用）；設成**空字串 = 關閉這頁**（`/changelog` 404、`/about` 不顯示入口、sitemap 不收錄）—— 商家 instance 共用同一份 image，不該顯示 kawa 的 commit 紀錄
- 以上全部 runtime 注入（docker-compose `env_file`），image 內不烤 .env

### 認證

- **身份中文命名**：`user`（後台 RBAC 帳號，有 roles/permissions）面向使用者一律稱 **「管理員」**；`member`（OAuth 前台使用者）一律稱 **「會員」**；`role` 稱「角色」。程式碼變數、API 路徑、cookie 名稱維持英文不動，命名共識只套用在中文文案
- Admin JWT 存在 `session` cookie；member OAuth token 存在 `access_token`（1 小時）+ `refresh_token`（30 天）兩個 cookie，效期與旗標的唯一設定來源是 `libs/member-session.ts`（admin 的是 `libs/admin-session.ts`）
- **會員 token 自動續期在 `proxy.ts`**（2026-09-29）：`access_token` 沒了或離過期 < 60 秒、且有未過期的 `refresh_token` 時，proxy 先打後端 `POST /oauth/refresh` 換新的一組，寫回 Set-Cookie，**並讓同一次 render 就讀到新 token**（否則這次會以未登入身分跑，會員頁被 `memberRequest` 的 401 導去登入頁）。router prefetch 不續期、續期失敗不刪 `refresh_token`（後端每次輪換 jti，平行請求的後到者必敗，刪了會蓋掉先到者剛寫的新 token），理由都寫在 `refreshMemberTokens` 註解。
  - ⚠️ **「同一次 render 讀到新 token」靠的是 Next 內部 header**：response 由 next-intl 產生，無法走官方的 `NextResponse.next({ request: { headers } })`，所以 `forwardRequestCookies` 直接寫 `x-middleware-override-headers` / `x-middleware-request-cookie`（官方 API 底層就是這兩個，見 `node_modules/next/dist/server/web/spec-extension/response.js`）。**這不是公開 API，每次升 Next 都要驗**：會員登入後刪掉 `access_token` cookie（或等 1 小時），直接開 `/{locale}/portfolio` —— 應該正常顯示、且 response 帶新的 Set-Cookie；被導去登入頁 = 內部 header 改名了
- **Admin passkey 登入（WebAuthn）**：密碼登入的可選升級（密碼永遠保留）。登入頁（`app/admin/login/page.tsx`）三入口——Conditional UI（name 欄 `autoComplete="username webauthn"`，掛載即發起 discoverable 挑戰，autofill 選 passkey 即登入）、「使用 Passkey 登入」按鈕（modal 模式）、密碼登入成功後的升級提示卡（無 passkey 且未略過時顯示；略過寫 `localStorage.passkey_prompt_dismissed_at`，30 天內不再問）。登入前挑戰走同源代理 `app/api/auth/passkey/login/{begin,finish}/route.ts`（finish 成功寫 session cookie，比照 login）；登入後的註冊/列表/刪除走 `api/auth.ts` server actions（`beginPasskeyRegistration`/`finishPasskeyRegistration`/`getPasskeys`/`deletePasskey`）。管理頁 `/admin/passkeys`（nav「設定」群）。ceremony 用 `@simplewebauthn/browser`，`optionsJSON` 一律傳後端回傳物件的 **`.publicKey` 內層**；`AbortError`/`NotAllowedError` 是取消不是錯誤（StrictMode double-effect 也會觸發）要吞掉。**login/finish 的 401 不分原因**（挑戰過期、簽章不過、passkey 已在後台刪除都一樣），前端靠「挑戰發出多久」分辨：Conditional UI 只有超過 5 分鐘效期的 401 才靜默重掛一輪，效期內的 401 要顯示錯誤 —— 2026-12-06 巡檢前一律當過期重試，裝置上還留著已刪 passkey 的人選了之後畫面毫無反應；401 文案要提示「已刪除就改用密碼」，不能叫人「再試一次」。begin 失敗（多半是限流）時使用者還沒動作，autofill 不跳錯；begin 的錯誤物件也要帶 status，否則限流只會顯示籠統的「登入失敗」。本機用 CDP `WebAuthn.addVirtualAuthenticator`（`automaticPresenceSimulation`）可跑完整流程，但虛擬驗證器會**自動完成 Conditional UI**（真瀏覽器要使用者點選），測按鈕路徑前要先拔掉驗證器、頁面掛好再插回（`getCredentials` → `addCredential`）
- `proxy.ts` 保護 `/admin/*` 與 `/{locale}/` 下的 `dashboard`、`profile`、`portfolio`、`food-log`（`memberPaths` 共 4 條。**沒有獨立的 `/settings`** —— 功能的設定子頁由所屬 prefix 涵蓋，不另列）；admin 未登入 → `/admin/login`，member 未登入 → `/{locale}/login`
- 401 回應由 `adminRequest` / `memberRequest` 統一處理並 redirect 到對應 login
- **已登入管理員打開 `/admin/login` 由 proxy 導走**（`?redirect=` 或 `/admin`，2026-12-06）。⚠️ 判斷「已登入」**不能只驗 JWT 簽章**：後端撤銷的 session（別處登出、改密碼、帳號被刪）JWT 仍有效，導去 `/admin` 後 `adminRequest` 的 401 又導回 `/admin/login`，兩頁無限互跳 —— 所以 `hasLiveAdminSession` 簽章過了還打一次 `/admin/auth/me`（1.5s 逾時，失敗一律顯示登入頁）；`?redirect=/admin/login` 也要改成 `/admin`，否則導回自己
- **已登入會員打開 `/{locale}/login` 也由 proxy 導走**（`?redirect=` 或 `/{locale}/dashboard`，2026-12-06；以前照樣顯示 Google 登入鈕）。這裡**只驗 JWT 就夠**：`isMemberToken` 的條件與後端 `authorize_member` 一致（簽章 + 未過期 + role=member + 數字 sub，後端不查 DB），判定有效的後端不會回 401，不會有後台那種互跳；放在會員 token 續期之後，快過期的人這次已換到新 token。`?redirect=` 指回登入頁本身一樣改成 dashboard。登出（`actions/auth.ts`）導去 `/{locale}/login` 帶語系前綴 —— 導去裸 `/login` 時畫面語系雖對，網址列卻停在 `/login`
- member 登入會保留目標頁：proxy 導向時帶 `?redirect=<原路徑>`，login 頁轉給 `/api/auth/{provider}` 寫入短效 httpOnly cookie `post_login_redirect`，OAuth callback 讀取後回跳（含 open-redirect 防護：只收站內相對路徑，三處（admin 登入頁、`/api/auth/{provider}`、OAuth callback）與 proxy 共用 `libs/safe-redirect.ts` 的 `safeRedirectPath`。**不要自己寫 `startsWith('/') && !startsWith('//')`**：`/\evil.com`（瀏覽器把 `\` 當 `/`）與 `/<tab>/evil.com`（URL 解析先剝掉 tab／換行）都會跳到外站，2026-12-06 前三處都是這樣寫）。**新增 OAuth provider 按鈕時，onClick 須比照 google 傳 `redirectTo`**

### i18n（next-intl v4）

- 支援語言：`zh-TW`（預設）、`ja`、`en`
  - 2026-11-10 拿掉簡體中文 `zh-CN`、改加日文 `ja`。舊網址 `/zh-CN/*` 由 `next.config.mjs` 301 到同路徑的 `/zh-TW/*`（已被搜尋引擎收錄，別拿掉）；殘留的 `NEXT_LOCALE=zh-CN` cookie 不是合法 locale，next-intl 會忽略並改看 Accept-Language，不用處理
  - `ja.json` 的標點慣例：括號、冒號用全形（`（）`、`：`）。語音相關的 `speechLang` 是 `ja-JP`（`Farm` / `HourlyChime` / `Sedentary` 三處）
- 前台路由加 locale prefix：`/{locale}/blogs/[id]`、`/{locale}/login` 等
- Admin 路由（`/admin/*`）、API（`/api/*`）、OAuth（`/auth/*`）**不加** locale prefix
- 翻譯字串放 `messages/*.json`，namespace 對應元件（`Header`、`Login` 等）
- Server Component 用 `getTranslations('Namespace')`；Client Component 用 `useTranslations('Namespace')`
- 公開頁的 `Link` / `redirect` / `useRouter` 從 `@/i18n/navigation` 引入（自動帶 locale），不用 `next/link`
- Admin 元件繼續用 `next/link`（不需要 locale 感知）
- 新增翻譯：在 `messages/zh-TW.json`、`messages/ja.json`、`messages/en.json` 同步加 key（縮排 2 空白）
- **前台不留寫死的中文**：`/tools` 四頁（`Timers` 一頁四張卡＝`Alarm` / `Countdown` / `HourlyChime` / `Sedentary` 四個 namespace、`ConvertText`、`NewPassword`、`Roster`）與錯誤頁（`Error` / `NotFound`）都已有 namespace。**server action 不要回傳中文訊息**（那裡拿不到使用者語系），回 `messageKey` 讓 client 翻（見 `tools/convert-text/actions.ts`）。整點報時的語音內容與 `SpeechSynthesisUtterance.lang` 也跟著語系走（`HourlyChime.speech` / `speechLang`）
- **不要把後端錯誤訊息印給使用者**：後端 `errors.rs` / `services/*.rs` 的訊息全是寫死繁中，`setError(e.errorData?.message || t('errorSave'))` 這種寫法等於 en / ja 使用者看到中文。一律用 `libs/api-error.ts` 的 `apiErrorStatus(e)` 依 status 分流到自己 namespace 的 key（409=已存在、422=`errorInvalid`、其餘 `errorSave`）。後端回應的 `code` 只是 HTTP 狀態碼、不是機器可讀原因，別拿來做更細的分支
- **後端回的資料標籤同理**：後端回的中文常數標籤不要直接渲染（en / ja 使用者會看到中文），一律用 value 當 i18n key、後端 label 只當未知 key 的 fallback
- `app/layout.tsx` 的 metadata 走 `generateMetadata` + `getTranslations('Home')`：**不要寫死 description**（沒自帶 description 的頁面會繼承它，寫死等於三語系都吃到中文）。`WsProvider` 掛在 `NextIntlClientProvider` 之外拿不到 `useTranslations`，斷線橫幅文案由 root layout 以 `lostLabel` prop 餵進去（同 `ThemeButton` 的 `labels`）
- `app/layout.tsx` 的 `<html lang>` 用 `getLocale()`，**不要寫死 `zh-TW`**；`(public)/not-found.tsx`（有 Header/Footer）只接頁面裡呼叫的 `notFound()`（HTTP 200，見下方 soft 404），**打錯的網址（含 `/zh-TW/nope`）與 proxy 判定不存在的文章都落到 `app/not-found.tsx`**（真 404、沒有 Header/Footer，2026-12-06 實測；是最常被看到的那一頁）。它仍走 `getTranslations('NotFound')`，語系靠 intl middleware 的 header，取不到才落在 defaultLocale；也只有根層 not-found 能 export metadata，分頁標題在這裡給（巢狀的 not-found 給了也不生效）
- 前台日期顯示：用 `Intl.DateTimeFormat(locale, { …, timeZone: 'Asia/Taipei' })`，locale 跟隨當前語系、時區固定台北，**不要**寫死 `toLocaleString('zh-TW')`（server/client 格式一致、免 `suppressHydrationWarning`）。⚠️ **SSR 過、client 又重算的時間字串還要過 `libs/intl-spaces.ts` 的 `plainSpaces`**：Node 與瀏覽器的 ICU 版本不同，同一組參數吐出的空白字元不一樣（server Node ICU 78 在 zh-TW 日期與時間之間放 U+2009，舊 Chromium 放一般空格；en-US 的 PM 前新版是 U+202F），差一個字元 React 就報 #418（2026-11-30 在 `/blogs` 實測到，時區與 locale 釘死也擋不住）。`show-client-time.tsx`、`libs/admin-datetime.ts` 與系統指標頁自建的四個格式器已套用（後者 2026-12-06 巡檢才補，卡片的「最新採樣」時間 SSR 時就 #418）；只在 server component 算的（例如文章頁日期）不受影響。**日期＋星期也不能一起格式化**：同一組 `{ month, day, weekday }`，Node 輸出「12月3日週四」、舊 Chromium 是「12月3日 週四」（差的是有沒有空白，`plainSpaces` 救不了），用 `libs/intl-spaces.ts` 的 `dateWithWeekday` 分開格式化再組成「12月3日（週四）」（飲食紀錄日期標題、統計頁長條說明已改；2026-12-03 在 `/food-log` 有資料時實測 #418）。另一類同源問題：**client component 的 state 初始值不要 `new Date()`**（server 在 UTC、瀏覽器在當地，算出的時刻不同就 #418；`hooks/useAlarm.ts` 的預設鬧鐘時刻曾經這樣，2026-12-01 改成 `useSyncExternalStore` + server snapshot 回 null，第一次 hydration 先顯示空白）。blog 卡片共用 `components/blogs/show-client-time.tsx`

### 全域狀態

- 深色模式走 `globals.css` 的 `@custom-variant dark (&:where(.dark, .dark *))`（Tailwind v4 的寫法，等同 v3 的 `darkMode: 'selector'`），`.dark` 掛在 `<html>` 上。優先序：使用者 `theme` cookie ＞ admin 設定 `default_color_mode`（light/dark/system）＞ 系統 `prefers-color-scheme`；`libs/color-mode.ts` 管 resolve/套用，ThemeButton 三態循環（亮→暗→跟隨預設=清 cookie）

---

## 樣式慣例

> 樣式全部集中在 `app/globals.css`（Tailwind v4 起沒有 `tailwind.config.js`）。

- **主題系統：runtime 切換、全站設定**。色階走 CSS variables（`app/globals.css` 定義 `:root`=forest 與 `[data-theme="ocean|sky|sunset|sakura|grape|mono"]` 共 7 套），同檔 `@theme` 的 `--color-primary-*` / `--color-neutral-*` 各 11 階以 `rgb(var(--primary-500))` 引用那些 var（**不要**把色值直接寫進 `@theme`，那會讓 runtime 換主題失效）。opacity modifier（`bg-primary-900/30`）由 v4 用 `color-mix(in oklab, …)` 產生，不再需要 v3 的 `<alpha-value>` 佔位。主題值存後端 settings（key `site_theme`），root layout 經 `getPublicSettings()`（`api/settings.ts`，60s cache）設 `<html data-theme>`，admin settings 頁 ThemePicker 改值（`updateSiteTheme` action + `revalidatePath('/', 'layout')`）；`libs/site-theme.ts` 管常數/resolve
- 元件用色一律 `primary-*`（品牌色）與 `neutral-*`（中性灰），**不用** `gray` / `stone` / `blue` / `indigo` 等具體色名
- 語意色保留：紅=錯誤、`libs/badge-styles.ts` 的 HTTP method / log level 色、股票紅漲綠跌（台股慣例）、**橘／琥珀 = 警示或未知值**（`say-something-form` / `webauthn-settings` 的提醒、`tools/roster/shift-badge.tsx` 的班別與 default 班別）、**遊戲資產色**（棋盤木紋與棋子是 `_shared/BoardWood.tsx` / `XiangqiPiece.tsx` 裡寫死的色值、阿瓦隆圓桌與任務卡背的 `amber-*`、farm 農作物與農場格底色（`FarmBoard.tsx` 的 `tileBg`）、farm 座位色（`farm-ui.ts` 的 `SEAT_COLORS`，sky/rose/amber/violet））。這些不算違規，換成 `primary-*` 會失去語意
- body 背景：`bg-gradient-to-b from-primary-50 to-neutral-100`（dark: `from-primary-950 to-neutral-900`），背景粒子特效在 `components/theme-background.tsx`（forest=落葉、ocean=氣泡、sky=雲朵橫飄、sunset=餘燼、sakura=花瓣、grape=紫氣泡、mono=灰雲，色走 var，含 `prefers-reduced-motion` 關閉）。粒子容器是 `position: fixed; z-index: -1`：**不要改回 0**，有定位的 z-index 0 依繪製順序會蓋在沒定位的內容上，粒子直接壓在卡片文字上（2026-11-30 巡檢）。body 另有 `min-h-svh`：內容比視窗矮時（`app/not-found.tsx` 等）漸層才不會在底部重新開始出現接縫
- **次要文字的灰階（2026-12-04 深淺色對比巡檢）**：次要文字一律 `text-neutral-500 dark:text-neutral-400`。**不要寫 `text-neutral-400 dark:text-neutral-500`**（方向反了，淺色 2.5:1、深色 3.1:1，兩邊都不及格；全站 46 處＋圖表 `fill-*` 6 處已換）；只寫 `text-neutral-500` 不帶 `dark:` 的在深色只有 3.1:1，要補 `dark:text-neutral-400`（前台 63 處已補）。補 `dark:text-*` 時若同一段 class 有 `hover:text-*`，**也要補 `dark:hover:text-*`**，否則深色模式下 dark 的顏色會蓋掉 hover（Tailwind v4 的 variant 排序）。`text-neutral-500` 在淺色白底是 4.41:1，小字差一點點及格，暫不處理
- **主色實心底（白字）一律 `bg-primary-700`、hover `bg-primary-800`**（2026-12-04）：`primary-500` 上的白字 7 個主題有 5 個不到 4.5:1（forest 2.47、ocean 2.77、sunset 2.80），`600` 仍有 3 個不及格，`700` 全部 ≥ 5.18（sunset 最低）。適用按鈕、選中的 chip／分頁、toast 等**有白字的實心底**；同字串的 `border-primary-*` 跟著 700。深色模式不另外加 `dark:bg-primary-500`（白字對比只看按鈕底色，跟頁面深淺無關）。白字以外的副標用 `text-primary-100`（700 上最低 4.52）。進度條、圓點等沒有文字的主色塊不受此限，維持 500。遊戲資產（阿瓦隆的漸層卡面等）不在此列
- **淺色模式的彩色文字一律 `-700`（紅色 `-600`），深色模式 `-400`**（2026-12-06，使用者拍板全站改）：`text-primary-600` 當文字在白底上 7 個主題有 3 個不到 4.5:1（forest 3.83、sunset 3.56、ocean 4.10），疊在 `primary-50/100` 淺主色底（側欄目前所在項目、標籤）上 6 個不及格；`700` 全部 ≥ 4.52。狀態色同理（Tailwind v4 白底對比：green-600 3.22 / amber-600 3.19 / yellow-600 2.93 / orange-600 3.59 / red-500 3.82 → green/amber/yellow/orange-700 約 5、red-600 4.76）。寫法固定成 `text-primary-700 dark:text-primary-400`、`text-red-600 dark:text-red-400`；**沒寫 `dark:` 對應的話深色模式會直接用到 700，比原本更暗**。hover 也照這條（`hover:text-primary-700` / `dark:hover:text-primary-400`）；底色是 700 的元素 hover 就往 800 走。`primary-500` 當文字（語系切換的目前語言）一樣不及格，改 700。例外：純裝飾圖示（spinner、獎盃、皇冠）只需 3:1，但順手統一成 700 也無妨；單字闖關的連擊／愛心特效（`play-cards.tsx` 的 `COMBO_TIER`）刻意保留高彩度不動。2026-12-06 用無頭瀏覽器逐段文字算對比（TreeWalker 走每個文字節點，前景色乘上祖先 opacity、底色往上找第一個不透明背景並疊加半透明層）掃過後台 26 頁＋前台 15 頁、7 個主題、深淺色；腳本沒進版控，要重做照這個算法寫即可。**數字徽章別用 `opacity-70` 做次要感**：疊在主色底或淺主色底上會掉到 3～4，改 `font-normal` 區分
- **日文換行**：`globals.css` 對 `:lang(ja)` 設 `word-break: auto-phrase`（Chrome 119+ 照詞組斷行，其他瀏覽器忽略），否則片假名會斷在字中間（「タイムサバイバ／ル」）。html lang 跟著語系，只影響 /ja
- **對戰遊戲的對局畫面（`games/_shared/GameFrame.tsx`）**：容器有 `px-3`（手機上時鐘列與按鈕原本頂到螢幕邊緣，大廳 `Lobby.tsx` 同理）。認輸要按兩次（同前台其他破壞性操作的做法）；結局遮罩的按鈕是 `backToLobby` —— **它是回大廳、不是和同一個對手再下一局**，字樣以前寫「再來一局」已改成「回大廳」。對局結束後不顯示上一步的 `moveError`。（這裡原本寫「已知未做：鍵盤無法下棋、最後幾手是座標」—— 鍵盤其實 2026-08-24 就有了（見「WS 架構」的鍵盤一節），記譜 2026-12-06 補上，該句已刪）
- **單字闖關的回饋特效（2026-10-09）**：動畫 class 都在 `globals.css`（`fx-pop`/`fx-shake`/`fx-float` 答題回饋、`fx-combo` 連對里程碑 5/10/20/之後每 10、`fx-heart-break` 扣命、`fx-slide-in` 換題、`fx-confetti` 結算彩帶），`prefers-reduced-motion` 下全關。⚠️ 元件若用 Tailwind 的 `-translate-x-1/2` 置中，keyframes 裡**不要再寫 `translateX`** —— Tailwind v4 用獨立的 `translate` 屬性，跟 `transform` 會疊加。音效全在 `vocab/sound.ts`（合成、無音檔；答對音隨連對升半音、生存模式扣命另一個音、最後 10 秒每秒輕敲）。自動發音是本機偏好 `prefs.autoSpeak`（預設開、靜音時不唸）：選擇題出題時唸、**拼字題只在作答後唸**（先唸等於報答案）。拼字答錯的逐字對照用 `model.ts` 的 `diffMarks`（LCS 對齊，漏打一字不會整串錯位）；字母格只畫英文 —— 日文 `hint_length` 是拍數，拗音兩字一拍，格數對不上。升級／新紀錄音效在結算卡掛載時播（倒數結束的路徑也會響）
  - **主動結束（2026-12-02）**：遊戲中右上「結束」按鈕，第一次按只上膛（字樣變「再按一次結束」、紅底），3 秒沒再按自動取消，再按才 `POST /runs/{id}/finish` 結算（手機很容易誤觸）。**所有模式都能結束**（後端同日放寬，原本只收限時模式）。結算卡標題看 `endedByTime`（只有倒數歸零才寫「時間到！」）—— 以前看模式判斷，限時生存命用完、主動結束都會誤寫成時間到
  - **中文釋義的標點**：日文單字的中文釋義來自 JMdict → LLM 翻譯，半形 `;` `()` 很多。顯示端過 `libs/cjk-punct.ts` 的 `cjkPunct`（只轉緊鄰中文字的標點，純英數不動），選項、拼字題題目、錯題本都已套用。不改資料：改要寫 migration，之後匯入或後台編輯又會帶進來
  - 觸控裝置只顯示「點一下繼續」（`pointer-coarse:` variant），不顯示「按 Enter」
- Logo：`components/kawa-logo.tsx`（inline SVG 吃 var 跟主題變色）；favicon `app/icon.svg` 固定 forest 色
- Transition：**禁止全域 `* { transition: all }`**，互動元素個別掛 `transition-colors` / `transition-shadow`
- Hover scale：只用在塊級卡片/按鈕（上限 `hover:scale-105`），文字連結用變色 + underline，不縮放
- Loading：統一 `Loader2`（lucide）spin + `animate-pulse` skeleton，不再有自訂 CSS loader。**前台資料頁一律要有自己的 `loading.tsx`**，用 `components/loading/public-page-skeleton.tsx` 的 `<PublicPageSkeleton width nav variant rows />`（variant：`list` / `cards` / `form`），參數要對齊該頁的 `PageShell`
- **一次性提示**：用 `components/toast.tsx` 的 `useToast()` + `<Toast toast={toast} />`（固定底部置中、`role="status"`）。**前後台通用** —— 該檔只吃 message 字串、不碰 i18n，所以沒有 `NextIntlClientProvider` 的 admin 也能直接用（`tag-manager` 就是）。**不要用 `alert()`**，也不要各頁自刻覆蓋層。破壞性操作的確認：前台用「按兩次」（見「對話框」一節，2026-12-03 起取代原生 `confirm()`）；後台用 `components/admin/confirm-dialog.tsx` 的 `<ConfirmDialog>`（不用 `window.confirm` 的理由寫在檔頭），還沒換過去的見「已知的技術債」。分工：清單列的行內動作回饋（塞不進塊狀元素）與成功訊息走 Toast，頁面層級的「載入／操作失敗」走 `ErrorBanner`
- **點擊回饋（慢網路，2026-11-28）**：分三層，新功能照這個順序挑。① **換頁**：`components/navigation-progress.tsx`（掛 root layout，前後台共用）攔站內 `<a>` 點擊跑頂部進度條、網址變了收尾；150ms 內完成不顯示、20 秒保底收掉。只吃連結點擊，`router.push` 的呼叫端自己負責 `isPending` 回饋（分頁／搜尋／篩選已有；股票異動列表的狀態頁籤 2026-12-06 從 `router.push` 按鈕改回 `<Link>`，可新分頁開）。`useLinkStatus` 只能用在單一 `<Link>` 底下，做不到全域，所以不用它。② **按下**：`globals.css` 的 `@layer base` `:where(a, button, …):active { opacity: .7 }`，網路還沒回應前先給「有按到」的觸感；特異度 0，元件自帶 `opacity-*` / `active:*` 優先，`disabled` / `aria-disabled="true"` 不套。這是「禁止全域 transition」以外唯一一條全域互動樣式（另一條是焦點框），不要再加別的。③ **主動作按鈕**（送出／儲存／刪除確認／載入更多）用 `components/pending-button.tsx`：後台 `PendingButton`（慢網路文案預設中文）、前台 `PublicPendingButton`（走 `Common.slow`）。pending 時轉圈 + `pendingLabel`，**超過 8 秒換成「網路較慢，仍在處理…」**；用 `aria-disabled` + `aria-busy` 而不是 `disabled`（停用會丟焦點、看起來像沒點到），重複點擊與表單 Enter 的隱式送出在 onClick 擋掉。版面 class（`inline-flex items-center gap-*`）由呼叫端給（`cn` 不處理 Tailwind 衝突）。只給「被點的那一顆」，同表單跟著停用的取消／排序鈕照舊 `disabled`；另一個 `disabled` 條件（如未修改）寫成 `disabled={!pending && !dirty}`，否則 pending 期間按鈕會被原生停用、轉圈卻灰掉。passkey 按鈕的 `slowLabel` 沿用進行中文字（等的是使用者操作驗證器，不是網路）。**能樂觀更新的動作優先樂觀更新**（例：飲食紀錄快速新增），這支是做不到時的保底。刻意沒換的：角色權限晶片／tag 等自動存檔的 toggle（同一個 `isPending` 不知道點的是哪顆）、後台清單的「搜尋」（表格已有 `isPending` 淡化）、對戰遊戲（有自己的逾時）
- 換頁淡入由 `components/page-transition.tsx` 統一提供（掛在 `(public)/layout.tsx`），**不要只給單一區塊做轉場**
- Tailwind CSS，深色模式用 `dark:` prefix
- RWD 斷點：`sm:` 開始展開，行動優先
- **前台捲動模型（單一來源）**：捲動一律由 **body** 負責，header 是 `sticky top-0`（`components/header.tsx`，半透明底 + `backdrop-blur`）。頁面**不要**自己開 `h-[calc(100svh-120px)] overflow-auto` 的內捲區——那會讓 header 捲走、與其他頁不一致，也讓子層 `sticky` 失效；`(public)/layout.tsx` 的 `<main>` 同理**不能**有 `overflow-hidden`。唯一例外是**遊戲**（棋盤要塞滿一屏不捲），`games/**` 維持自己的固定高度 —— 但 **farm 的對局畫面 2026-10-15 起改回 body 捲動**（內容比一屏長，現況橫幅用 `sticky` 貼在 header 下，見「WS 架構」farm 一節），**阿瓦隆對局畫面 2026-12-06 起只在 `md` 以上鎖高度**（手機鎖高時左欄只剩約 470px，桌子佔滿、投票鈕要在小框裡捲才看得到），大廳與房間仍是固定高度。錨點偏移由 `globals.css` 的 `html { scroll-padding-top: 66px }` 統一處理（66 = header 50 + 呼吸 16），側欄 sticky 也用 `top-[66px]`
- **前台版面寬度與 padding（單一來源）**：一律用 `components/page-shell.tsx` 的 `<PageShell width>`（`mx-auto w-full max-w-* px-4 py-6 sm:py-8`）。三種寬度：`form`=表單／設定／單欄詳情（`max-w-2xl`）、`content`=一般內容頁（`max-w-4xl`，預設）、`wide`=卡片網格 hub（`max-w-5xl`）。**頁面不要再自己寫 `max-w-*` / `px-4` / `py-8`**。頁內間距用 `PageShell className="flex flex-col gap-6"`，子元件不要自帶 `mb-6`。`loading.tsx` 的容器規格要跟 `page.tsx` 一致，否則載入完會跳版
- **前台頁面標題**：一頁一個 `components/page-title.tsx` 的 `<PageTitle title description actions variant />`。只有兩種字級：`default`（靠左 `text-2xl`，內容頁／會員頁）與 `hero`（置中 `text-3xl sm:text-4xl`，首頁與 tools / games / about hub）。**不要再各頁自己寫 `text-4xl font-extrabold` 這類一次性標題**
- **對話框**：置中彈窗一律用 `components/modal.tsx` 的 `<Modal label onClose dismissible size surface backdrop className />`（2026-08-30 收斂，取代 9 處手寫殼）。它包掉背景遮罩、`role="dialog"` / `aria-modal`、以及 `hooks/useDialog.ts` 的 Esc 關閉／焦點鎖在框內／背景捲動鎖／關閉還原焦點。`dismissible={false}` 用在請求進行中（避免以為取消了但已送出）。`className` 只放內距／捲動／排版，**底色圓角陰影寬度由元件給、不要覆寫**（`cn` 不做 Tailwind 衝突合併）。`surface` 分 `admin`（`dark:bg-neutral-900`）與 `public`（`dark:bg-neutral-800`），因為前後台卡片底色本來就差一階。**不收非置中的浮層**：抽屜（admin sidebar / logs trace）、header 手機選單、命令面板、遊戲結局遮罩，硬塞只會讓 props 長成另一套 CSS
  - **開啟時的焦點用 `data-autofocus`，不要用 React 的 `autoFocus`**（2026-12-03）：`useDialog` 開啟時聚焦容器裡的 `[data-autofocus]`，沒有才聚焦第一個可聚焦元素。React 的 `autoFocus` 在掛載時就先把焦點移進來，`useDialog` 記下的「關閉後要還的元素」會變成那個欄位（關閉後跟著卸載、焦點就丟了），而且隨後又被「聚焦第一個」蓋掉 —— 飲食紀錄表單寫了 `autoFocus` 在品項，實測焦點一直落在日期
  - **`useDialog` 的 effect 只看 `open`，`onClose` 存在 ref 裡**（2026-12-06）：以前 `onClose` 在依賴陣列，呼叫端傳 inline 函式時父層一重繪就 cleanup（焦點還給開啟鈕）再重跑（焦點移回第一格）。實際症狀：飲食紀錄一鍵帶入後馬上編輯那筆，toast 2.4 秒後消失觸發父層重繪，正在打的店家欄焦點被拉回日期；`Modal` 的 `dismissible` 隨送出狀態切換也會觸發同一件事。改完後呼叫端不必為了這個包 `useCallback`；**新寫類似 hook 時，回呼不要放進「掛載／卸載型」effect 的依賴陣列**
  - **前台破壞性操作不用 `window.confirm`**：改「按兩次」—— 第一次只上膛（字樣換成紅底「再按一次刪除／結束」），3 秒沒再按自動取消（飲食紀錄刪除、作品集刪除、單字闖關結束都是這個做法）。理由同後台的 `ConfirmDialog`：瀏覽器停用原生對話框時 `confirm()` 直接回 false、按了完全沒反應；而且刪除鈕常常本來就在對話框裡，再疊一層不好用（`useDialog` 聽 document 的 Esc，兩層會一起關）。**沒有按鈕可以按兩次**的情境（FGO 規劃器開分享連結時問要不要取代目前設定）才用 `components/confirm-dialog.tsx`（2026-12-06 從 `components/admin/` 搬出來）：傳 `surface="public"`、`cancelLabel`（翻譯）、非刪除類用 `tone="primary"`；預設值是後台的（中文「取消」、紅色確認鈕）
- **className 組合**：條件式接字串用 `libs/cn.ts` 的 `cn()`（3 行、無依賴）。刻意**不裝** clsx / tailwind-merge —— 全庫用法都只是「基礎樣式 + 幾段條件樣式」。⚠️ `cn` **不處理 Tailwind 衝突覆寫**（`px-2` 與 `px-4` 同時出現時贏的是 CSS 產生順序），要覆寫就把該屬性從基礎樣式拿掉，不要疊上去賭順序
- **輸入欄位樣式**：`libs/input-styles.ts` 是單一來源（2026-08-30 收斂 14 份各自宣告的 `inputClass`）。三個常數：`ADMIN_INPUT`（後台表單欄位，不含 `w-full`）、`ADMIN_FILTER_INPUT`（後台篩選列的窄欄位）、`PUBLIC_INPUT`（前台**卡片內**的欄位）。尺寸差異（`w-full` / `text-sm` / `font-mono`）用 `cn()` 疊，不再開新常數。唯一例外是 `contact/contact-form.tsx` —— 它不在卡片上，底色要跟著頁面漸層走
- 後台版面高度用 `h-screen`（無 header/footer）；**後台登入頁不要沿用前台扣 120px 的公式**（沒有 header/footer，用 `min-h-screen` + 置中）
- 圖示庫：`lucide-react`
- Markdown 排版：`@tailwindcss/typography` 已安裝，用 `prose prose-stone dark:prose-invert` class。閱讀頁 `components/blogs/blog-article.tsx`（`ReactMarkdown` + `remark-gfm`）；程式碼高亮用 `rehype-highlight` + `highlight.js` 的 `github-dark` 主題（配 prose 深色 `pre` 底，亮/暗模式皆一致），標題錨點用 `rehype-slug`，右側 TOC 用 `libs/blog-markdown.ts` 的 `extractHeadings`（github-slugger，slug 與 rehype-slug 一致）。⚠️ `highlight.js` 必須列**直接依賴**，否則 `import 'highlight.js/styles/...css'` 在 pnpm 嚴格 node_modules 下解析不到、build 失敗
  - **文章渲染收尾 `rehypeBlogTidy`**（`libs/blog-markdown.ts`，2026-12-01，前台文章頁與後台預覽共用）：第一個之後的 h1 降成 h2（相簿型文章常見 `# 標題` 後又一個 `# 圖片紀錄`）；alt 是 `image` 之類沒資訊的圖片改成「文章標題 序號」（編輯器上傳預設插 `![image](url)`）。右側目錄走 `tocHeadings`：拿掉標題本身那個 h1、其餘 h1 視同 h2。行內程式碼的反引號是 typography 預設 `code::before/after`，已用 `prose-code:before:content-none` 關掉（兩處容器都要加）
  - **文章頁日期列**：`BlogArticle` 收 `createdAt` / `updatedAt` / `tags`，在 server 算好日期（只到日）畫在標題上方，標籤連到 `/blogs?tag=`；後台預覽不傳就不顯示
- **Admin 版面寬度與 padding（單一來源）**：外層 padding 與內容寬度都由 `app/admin/(main)/layout.tsx` 給（`px-4 pb-4 pt-3 sm:px-6…` + `mx-auto w-full max-w-6xl`）。**頁面不要再自己加 `p-3 sm:p-6` / `max-w-*` / `mx-auto` / 灰底**（會疊 padding 並讓各頁寬度不一，切頁時卡片左右跳）。只有兩種版型：表格／儀表板／圖表頁＝全寬（吃 layout 容器）；表單／詳情頁＝最外層 `max-w-2xl`（靠左，不置中）。`loading.tsx` 的容器規格要跟 `page.tsx` 對齊，否則載入完會跳版
- **Admin 內容區是 `<main>`**（`(main)/layout.tsx`，2026-12-04 以前是 `div`，整個後台沒有 main landmark，螢幕閱讀器無法跳過側欄）。頁面元件不要再自己包 `<main>`（一頁只能有一個）
- **後台側欄底色不透明**（`bg-white dark:bg-neutral-900`）：背景粒子掛在 root layout、前後台共用，側欄以前是 `bg-white/60`，樹葉會從選單文字後面飄過（2026-12-04 巡檢）。內容區的卡片／表格本來就不透明，粒子只出現在空白處
- **表單失敗時不能清空欄位 → 不要用 `<form action={fn}>`**：React 19 的 form action 送完（不論成功失敗）會自動 reset 非受控欄位，打錯目前密碼就三格全部重打、建立角色撞名就名稱不見（2026-12-05 巡檢，修改密碼與角色頁；2026-12-06 又在 ws 發訊息與**後台登入頁**踩到 —— 打錯密碼連帳號名稱一起清空）。改 `onSubmit` + `e.preventDefault()`：要搭 `useActionState` 就 `startTransition(() => formAction(new FormData(e.currentTarget)))`，成功時自己 `form.reset()`
- **後台角色頁的內建角色**（`components/roles/roles-manager.tsx` 的 `BUILT_IN_ROLES`，與後端 `repositories/roles.rs` 同名常數同步）：不顯示刪除鈕、權限晶片唯讀；`super_admin` 不靠 `role_permissions`，展開只寫「自動擁有全部權限」，不列 0/N 晶片
- **文章編輯器存檔後留在原頁**（`blog-component.tsx`，2026-12-04 以前存完直接 `router.push` 回列表，寫到一半想先存一下就被帶走）：Ctrl/⌘+S 掛在 window（焦點不在編輯區也能存，一律擋掉瀏覽器另存網頁），右側 `role="status"` 顯示「有未存檔的變更」／「已存檔 HH:MM」。未存檔判斷的基準在 `useBlogDraft` 的 `saved` state，存檔成功用 `markSaved(送出的內容)` 換基準（存檔期間又打的字仍算未存檔），草稿與離頁警告都跟著這個基準走
- **Admin 頁面標題**：一頁一個 `components/admin/page-header.tsx` 的 `<PageHeader title description actions />`（`h1` 規格、右側動作區），頁面主體包在 `flex flex-col gap-4` 裡。**統計數字不要用 `h1` 冒充標題**（用 `dl` / 純文字）
- **前台 metadata / SEO**：`app/layout.tsx` 設 `title: { template: '%s｜Kawa's Homes', default: … }`，各頁 `metadata.title` 只填自己的短名（站名不要再寫進 `metaTitle`，會重複兩次；首頁例外，用 `title: { absolute }`）。多語系頁面的 canonical + hreflang 一律用 `libs/seo.ts` 的 `localeAlternates(locale, path)`，**不要手寫 `alternates: { canonical }`**（少了 `languages` 三語系會被當重複內容）。`app/sitemap.ts`（依 `enabled_features` 過濾、文章清單抓不到時靜默略過，不讓 build 掛掉）、`app/robots.ts`、`app/opengraph-image.tsx`（預設分享圖，**只能用拉丁字母**，ImageResponse 預設字型沒有中日韓字）。`proxy.ts` 的 matcher 要排除 `opengraph-image`（沒副檔名會被 intl middleware 加 locale prefix 而 404）
  - **頁面自己寫 `openGraph` 一定要帶 `images: DEFAULT_OG_IMAGES`**（`libs/seo.ts`）：metadata 是淺合併，子頁定義 `openGraph` 會把根目錄 `opengraph-image.tsx` 的預設圖整個蓋掉（2026-11-30 巡檢時 7 頁沒有 og:image）。文章頁內文沒圖時也退回這張。文章頁 `title` 只放文章標題，站名交給 template（曾經重複成「標題 | Kawa's Blog｜Kawa's Homes」）
- **Admin metadata**：`app/admin/layout.tsx` 已設 `title: { template: '%s｜後台', default: '後台' }`，各頁 `metadata.title` 只填中文短名。**client component 的 page 不能 export metadata**，放同目錄的 `layout.tsx`（login / passkeys / change-password 就是這樣）
- Admin 表格：用 `components/admin/table.tsx` 的 `AdminTable` / `AdminHeadRow` / `AdminRow` / `AdminTh` / `AdminTd` / `AdminEmptyRow`，不要重複手寫 cell class，**也不要另做一套「只有底線」的表格**（兩套視覺會讓頁面看起來不像同一個後台）。整列底色（如 log level）用 `AdminRow` 的 `tone` prop 取代預設 hover，別把兩個 `hover:bg-*` 疊在一起。文字色掛在 `<table>` 靠繼承，個別 cell 才能用 `text-neutral-500` 這類覆寫。清單空了一律 `AdminEmptyRow`，不要只剩表頭空殼
- **Admin RWD**：多欄寬表格一律包一層 `overflow-x-auto`（手機橫向捲、不裁切）；放在卡片 `overflow-hidden` 內時 wrapper 要在卡片**內側**，共用容器 `components/admin/admin-table-container.tsx` 已是此設定。sidebar 已內建漢堡選單 + drawer（`admin-sidebar.tsx`），新增頁面不必再處理導航 RWD
- **Admin 長清單的黏住表頭**：wrapper 改成 `admin-sticky-head overflow-auto max-h-[70svh]`（`AdminTableContainer` 用 `stickyHead` prop），CSS 規則在 `globals.css`。**兩個前提缺一不可**：sticky 要下在 `<th>` 上（下在 `thead`／`tr` 上不會生效），且捲動容器要有高度上限——單純 `overflow-x-auto` 的 wrapper 高度等於內容，而 `overflow-x: auto` 會讓 `overflow-y` 計算成 `auto`，sticky 於是無處可黏（舊 stocks 頁 `thead` 上的 `sticky top-0` 就是這樣從未生效）。代價是表格有自己的捲動區（頁面外層仍可捲），短清單不必套
- **會折行的內容不要用 `inline-flex`**（表格 cell 尤其容易中）：`inline-flex` 是 atomic inline-level 盒子，只以**第一行**的基線參與外層行框計算，內容折到第二行以後就溢出行框、疊到下面的元素上（gov_tenders 的標案名稱連結 + 類別說明實際踩過）。圖示 + 可能折行的文字要嘛走純 inline 流（圖示用 `inline-block` + `align-[-2px]`，會自然跟在最後一行後面），要嘛整個改 `flex`（block-level，高度算得對）。只有內容保證不折行時（`whitespace-nowrap` 的 cell、按鈕文案）`inline-flex` 才安全
- **Admin 表格的欄寬三種踩法（2026-08-11 逐頁修過一輪，新表格照這條檢查）**：`AdminTable` 預設是 auto layout，欄寬由各欄的 min-content／max-content 決定，以下三種都會讓「最該讀的欄變最窄」或把最後一欄推出容器。①**某欄 `break-all`**：min-content 直接掉到 1 字寬，等於告訴瀏覽器「我不需要空間」，而鄰欄的長 token（`api_server_axum::utils::reqwest`、query string）不可斷、反過來吃走全部寬度 → 該欄改 `wrap-break-word`（**不是** `break-all`，v4 正名，別寫 `break-words`），並給長 token 欄 `w-*` + `truncate` + `title`（logs / audit_logs / ws 都是這型）。②**只有一兩欄設了 `min-w`/`max-w`，其餘放給 auto**：視窗一窄（側欄收起、瀏覽器放大）就撐過容器 → 整張表 `table-fixed` + 逐欄 `w-*`，只留一個「吃剩餘空間」的主欄不設寬（gov_tenders）。③**欄數多**：cell 預設 `px-4`＝單欄 32px，11 欄光 padding 就 352px，自然寬度貼齊容器，垂直捲軸一出現（-15px）最後一欄就被切掉 → 加 `admin-table-dense`（globals.css，padding 減半），**不要**用 `table-fixed`（數字欄被截斷等於看不到值）。判斷方式：欄數 × 32 + 各欄實際內容寬 是否逼近 `max-w-6xl`。④**`table-fixed` 的後遺症：`whitespace-nowrap` + 放不下的欄寬 = 文字溢出格子、疊到右邊那欄**（auto layout 會依 nowrap 的 min-content 自動給足寬度，fixed 不會）。⑤**`table-fixed` 一定要配 `min-w-[…]`**：手機上表格寬＝容器寬，固定寬的欄（`col-datetime` 約 227px、`col-badge` 約 129px）先分走，主欄只剩 0～40px —— 2026-12-06 巡檢量到 logs 訊息欄 1px、audit 路徑 0px、gov 標案名稱 8px、messages 內容 0px、blogs 標題 40px，畫面上看起來像整欄不見。`min-w` 取「各固定欄寬總和＋主欄約 17rem」（logs／gov `40rem`、blogs `32rem`、audit `48rem`、messages `56rem`），窄螢幕改成容器內橫捲；桌機容器比它寬，不受影響。⑥**auto layout 的多欄短中文表在手機上被擠成「一行一字」**：表格寬被容器壓住時，瀏覽器先把可斷行的欄縮到 min-content，而中文每個字都是斷點 → 股名、狀態、遊戲名、使用者名稱變直排（2026-12-06 巡檢：股票四頁、對局總覽、ws、torrents 狀態徽章）。數字／代號型的資料表整張加 `whitespace-nowrap` 讓它橫捲（stocks 四頁），或把次要欄 `hidden sm:table-cell`、按鈕手機只留圖示（對局類型欄、ws「發訊息」），徽章一律 `whitespace-nowrap`。
- **欄寬不要寫死 px**。px 等於把字寬心算編進 class，換字型 / 字級 / 語系就得回頭重算，而算錯就是破版（實際連踩三次：gov_tenders 類型欄、logs 與 audit_logs 時間欄、audit_logs 的 `DELETE` badge）。改用內容相對單位讓瀏覽器量：**不該折行的欄**（日期、代號、badge）用 globals.css 的具名工具 `col-datetime` / `col-date` / `col-id` / `col-badge`（都是 `calc(Nch + 2rem)`，`ch` = 字型裡「0」的實寬，`2rem` 補回 cell 的 `px-4`，因為 box-sizing 是 border-box；多選勾選欄 `col-check` 例外用 `calc(1.25rem + 2rem)`，checkbox 不是文字）；**會折行的欄**用 `w-[Ne m]`（全形 CJK 一字約 1em），猜小了只是多折一行、不會破版。新增這類欄位就加一條 `col-*`，不要回頭寫 px。
- **`whitespace-nowrap` 只在 auto layout 下是安全的**（瀏覽器會給足寬度）。`table-fixed` 表裡只留給真的不能斷行的欄（日期），其餘一律讓它折行 —— nowrap 等於宣告「這欄寬度不由我控制」。
- **結構性保險**：`table.tsx` 的 cell 帶 `overflow-hidden`，所以欄寬估錯最多是裁切，不會再疊到隔壁欄。cell 的 `px-4 py-2` 比焦點框（2px outline + 2px offset）寬，格子內按鈕的焦點框不會被裁。已套 `table-fixed`：logs / audit_logs / gov_tenders / messages / blogs；已套 `admin-table-dense`：stock-day-all / vocab
- **Admin 表格吃剩餘高度（`AdminTableContainer` 的 `fill` prop）**：`max-h-[70svh]` 是猜的高度上限，內容只要比一屏高一點點，admin layout 的 `overflow-auto` 就會跟表格自己的捲動區各長一條垂直捲軸、兩條並排。`fill` 把上限換成「吃掉版面剩下的高度」，整頁剛好一屏、只有表格會捲。**前提是整條高度鏈每一層都要 `flex min-h-0 flex-1 flex-col`**：`(main)/layout.tsx` 的 `max-w-6xl` 容器已是 `h-full` flex 欄（其餘頁面的 root 是普通 flex item，`min-height:auto` 不會被壓縮，內容過長照樣把外層撐出捲軸，所以不影響沒用 `fill` 的頁），呼叫端 page root → 表格外層 → `AdminTableContainer fill`。**少一層 `min-h-0` 就會被內容撐開、退回兩條捲軸**。另一個代價：清單很短時卡片仍是滿高的空白。**全部長清單頁都已套用，而且都走 `AdminTableContainer`**（logs / audit_logs / gov_tenders / vocab / messages / blogs / blog-comments / torrents / members / stocks 的 list・stock-day-all・get-buyback-plans・get-unfinished-buyback-price-gap）。⚠️ 其中 6 頁（audit_logs / gov_tenders / vocab / blog-comments / torrents / stocks 的 list）原本是**手抄同一組 class**（`admin-sticky-head overflow-auto min-h-0 flex-1` 配一個自寫白卡 div），效果一樣但改元件影響不到它們 —— 2026-08-30 已全部收斂進元件，`admin-sticky-head` 現在只出現在 `globals.css` 與 `admin-table-container.tsx`，可以用 `grep -rn admin-sticky-head app` 守住這件事。載入中淡化（`transition-opacity` + `isPending`）一律包在容器**外**一層 `flex min-h-0 flex-1 flex-col`，元件本身不吃這個狀態。`stickyHead` 單獨使用（`max-h-[70svh]`）已無呼叫端、只留作短清單的選項。新的長清單頁一律 `fill`，不要再回頭用 70svh
- **Admin 側欄底部**：`SidebarFooter`（`admin-sidebar.tsx` 內）＝身分（name + 超級管理員/管理員）＋深淺色切換（與前台共用 `ThemeButton` 與同一個 `theme` cookie，props 由 `(main)/layout.tsx` 算好傳入）＋快速跳頁＋回前台＋登出。身分來自 `GET /admin/auth/me` 的 `name` / `is_super_admin`（`is_super_admin` **只用於顯示**，權限判斷一律看 `permissions`）
- **Admin 快速跳頁（⌘K / Ctrl+K）**：`components/admin/command-palette.tsx`，選單來源同樣是 `adminNavGroups`（由 `AdminSidebar` 傳入**已依權限與功能開關過濾**的 groups），所以新增頁面不必動這個元件。比對標籤／分組名／路徑三者任一。快捷鍵監聽在 `AdminSidebar`（palette 關閉時不掛載，聽不到自己的快捷鍵）
- **Admin 清單多選 / 批次操作**（2026-11-23，首個消費點 messages）：狀態用 `hooks/useSelection.ts`（傳入畫面上依序排列的 id；選取結果在 render 時與它取交集，列被刪或清單重載後自動不算，不必手動清；支援 shift + 點擊範圍選取），UI 用 `components/admin/bulk-select.tsx` 的 `SelectAllCheckbox`（表頭，含 indeterminate）／`RowCheckbox`（整格可點）／`BulkActionBar`（「已選 N 筆」+ 動作 + 取消選取）。勾選欄寬用 `col-check`。**`BulkActionBar` 放 `PageHeader` 的 `actions`，不放表格上方** —— 勾第一筆時表格才不會被往下推。「全選」只選**已載入**的列。單次上限 `MAX_BATCH_IDS`（100，對齊後端 `structs/batch.rs`），超過時動作鈕停用。後端端點形狀見 `backend/ARCHITECTURE.md`「API 慣例」的批次刪除；api 函式拼 `?ids=` 前要先過濾成正整數（Server Action 參數不可信）。刪除成功後用 `usePagedList` 的 `removeItems(pred, count)`，**不要只 `setItems`** —— 那樣「共 N 筆」不會跟著減
- **Admin 清單篩選一律進 URL**：用 `hooks/useFilterUrl.ts`（`{ initial, write }`）—— 初始值從 query 讀、變更用 `history.replaceState` 寫回。**不要用 `router.replace`**（清單已在 client 端抓好，再跑一次 server render 是白工，還會動捲軸）；replace 而非 push 是刻意的，避免每改一個下拉就堆一筆「上一頁」。已套用：logs / audit_logs / gov_tenders / vocab / blogs（torrents、stocks 走 server searchParams，本來就在 URL 上）。讀 `useSearchParams` 的 client 元件，page 要用 `<Suspense>` 包住。`audit_logs` 的 `from`/`to` 在 URL 上是 **ISO**（與 `/admin/metrics` 選區產生的連結同一格式），輸入框用 datetime-local，兩邊各自轉換
- **Admin 時間顯示**：一律用 `libs/admin-datetime.ts`（`formatDateTime` / `formatDateTimeSeconds` / `formatDate` / `formatTimeOfDay`，釘死 `zh-TW` + `Asia/Taipei`；時間長度用同檔的 `formatDuration(ms)` / `formatElapsed(from, to)`，ws 連線時長與 torrents 下載耗時共用）。**禁止 `new Date(x).toLocaleString()`**——server component 跑在容器裡（沒設 TZ＝UTC）會少 8 小時，client 又跟著瀏覽器跑，同一份資料在不同頁長得不一樣。要特殊格式（只有月日、只有時分）就用該檔匯出的 `ADMIN_LOCALE` / `ADMIN_TIME_ZONE` 自建 formatter
- **「跳至主要內容」前後台都有**：前台 `(public)/layout.tsx` → `#main-content`、後台 `admin/(main)/layout.tsx` → `#admin-main`（2026-12-06 補，以前桌機每頁要 Tab 過十幾個側欄項目才到內容），樣式共用 `globals.css` 的 `.skip-link`。目標 `<main>` **不加 `tabIndex={-1}`**：錨點跳轉本來就會把循序焦點起點移過去，加了反而吃到上面那條 `[tabindex]:focus-visible`，整個內容區被畫一圈框
- **焦點樣式（全站）**：`globals.css` 有一條全域 `:is(a,button,input,select,textarea,summary,[tabindex]):focus-visible` 的 outline 規則（原本只套 `.admin-shell`，已提為全站，前後台一致）。**元件不要自己寫 `focus:ring-*` / `focus:outline-*` / `focus:border-*`**（逐一補一定會漏，且會和統一規則疊成雙層框；2026-10-09 起 conventions 腳本擋所有 `focus:outline`）。SVG 例外由同檔 `svg [tabindex]:focus:not(:focus-visible) { outline: none }` 統一處理：瀏覽器對取得焦點的 SVG 元素滑鼠點一下也畫預設框，對戰盤面命中層會殘留方框，鍵盤操作仍走 `:focus-visible`。前台曾漂移出 36 處自寫版本（含 4 份逐字相同的 `inputClass`、4 種 ring 粗細），2026-07-31 已全數移除；`canvas` 之類非原生互動元素只要有 `tabIndex` 就吃得到這條規則，不必自己補。前台另有 skip link（`.skip-link`，`(public)/layout.tsx` 的第一個可聚焦元素）與行動選單的 focus trap（`header.tsx`，關閉時把焦點還給漢堡鈕）
- **Admin modal / drawer**：用 `hooks/useDialog.ts`（Esc 關閉、鎖背景捲動、焦點鎖在對話框內、關閉後還原焦點），容器自行補 `role="dialog" aria-modal="true"`。常駐 DOM 靠 transform 滑出的 drawer，關閉時要加 `inert`，否則鍵盤仍可 Tab 進看不見的內容
- **Admin 錯誤呈現**：頁面層級（清單載入失敗、操作失敗）用 `components/admin/error-banner.tsx` 的 `<ErrorBanner>`（含 `LOAD_FAILED` / `DELETE_FAILED` 常數，帶 `role="alert"`）；欄位層級的驗證訊息留在欄位旁的 inline `<p>`。**不要用 `window.alert`**
- **Admin 骨架屏**：每個 route 都要有 `loading.tsx`，形狀對齊實際頁面。共用 `components/loading/table-skeleton.tsx`（`BorderedTableSkeleton` / `ListTableSkeleton`）、`form-skeleton.tsx`、`chart-page-skeleton.tsx`
- **後台文案一律繁中**（含 nav 標籤、表頭、按鈕、空狀態、登入頁；側欄標題與麵包屑根節點是「後台」，2026-12-04 以前寫 `Admin`），中文句子裡的標點用全形（`編輯：`、`（…；…）`，2026-12-04 內容區巡檢掃過一輪）；`Email` / `Query` 這種技術名詞可保留。後端回的英文狀態值（torrent / stock status）用 `libs/badge-styles.ts` 的 `*_STATUS_LABEL` 對照表轉中文，查不到則顯示原字串
- **Admin 儀表板統計卡**（`app/admin/(main)/page.tsx`，2026-11-07）：每張卡帶 `load` thunk，**先依權限＋功能開關過濾、再取值**（沒權限的端點不打，舊版先 `Promise.all` 全打再過濾會白打 403）；每卡各包 `<Suspense>` 串流，慢端點只讓該卡停在骨架。取值失敗顯示「—」＋提示列紅字「載入失敗」（與 0 分得出來），catch 內 `unstable_rethrow` 讓 401 redirect 照常生效（舊版 `safe()` 會吞掉）。數值列 `h-9`／提示列 `h-4` 由骨架、成功、失敗三態與 `loading.tsx` 共用，改高度要四處一起改
- Admin 導航：側邊欄（`components/admin/admin-sidebar.tsx`）與首頁 quick links（`app/admin/(main)/page.tsx`）共用 `components/admin/nav.ts` 的 `adminNavGroups` 單一來源，改選單只動這檔。麵包屑（`admin-breadcrumb.tsx`）也是反查這份 nav——**沒登記在 nav 的路徑會 fallback 顯示原始英文路徑段**，所以新頁面要嘛登記進 nav，要嘛別做成使用者到得了的獨立頁（股票原本的 `/admin/stocks` hub 頁就是因此移除，nav 直接列 4 個子頁）
- **`/admin/metrics` 圖表選區查操作紀錄**：`metrics-trend-chart.tsx` 支援橫向拖曳選 `TimeRange`（端點取採樣點的 `created_at` ISO，四張圖共用同一組 range state 故可用字串比對定位灰帶；單擊只看數值不動選區），選好由 `metrics-audit-panel.tsx` 打同一支 `getAuditLogs({from,to})` 就地列出。需 `metric:read` + `audit:read` 兩個權限（page 用 `getMyPermissions()` 判斷後傳 `canReadAudit`，沒有就不啟用拖曳）。面板的「在操作紀錄開啟」帶 `?from=&to=`（ISO），`audit-logs-client.tsx` 首次渲染讀 `useSearchParams` 轉成 datetime-local 當初始條件（故 page 需 `<Suspense>` 包住）
- 前台導航單一來源：`libs/site-nav.ts` 的 `TOOLS` / `GAMES` / `MEMBER_LINKS`（含 lucide icon）。header 工具/遊戲下拉與 `/tools`、`/games` index 頁共用前兩者；header 會員下拉與 `/dashboard`「我的功能」共用 `MEMBER_LINKS`。新增項目＝site-nav 加一行 + `Header` labelKey + 對應 hub namespace（`ToolsHub`/`GamesHub`/`Dashboard`）的 `items.{key}` 描述（三語系同步）。**instance 功能開關**：後端 `enabled_features` 設定（`"all"` 或 JSON 字串陣列，`GET /settings/public` 下發），`libs/enabled-features.ts` 的 `resolveEnabledFeatures`（null = 全開）+ `isFeatureEnabled` 收斂；key 權威在後端 `Feature` enum，`BACKEND_FEATURES` 只給後台 picker 列選項（兩邊同步加）。過濾點：Header/tools/games/dashboard 走 `site-nav.ts` 的 `filterNavByFeatures`（item 的 `feature` 欄，省略 = 核心不受控）、首頁卡片 = `home_features` ∩ `enabled_features`（registry 的 `feature` 欄）、後台側欄與 quick links 走 `filterNavByPermissions` 第三參數。管理 UI 是**專頁 `/admin/platform`**（`enabled-features-picker.tsx`，portfolio 依賴 stocks 會連動；另有 `webauthn-settings.tsx` 管 passkey 的 `webauthn_rp_id`/`webauthn_rp_origin`——配對規則「rp_id 是 origin 本身或其上層網域」的**權威在後端**（`validate_webauthn_pair`），兩個 key 走批次端點 `PATCH /admin/settings` body `{ values: {...} }` 一次原子寫入（同 transaction、全過才寫），所以後端能無條件驗最終狀態而不會讓整組換網域死鎖；前端同一份檢查只是即時回饋，不是唯一防線。nav 標 `permission: "platform:read"`，商家管理員無此權限整個選單項不存在，後端 GET 也濾掉保留 key、PATCH 需 `platform:update`）。與 `home_features` 職責不同：前者 = 站有沒有這功能（影響 API 404），後者 = 首頁展示與排序（純展示）。功能卡片共用 `components/feature-card.tsx`（首頁 / index 頁 / dashboard 同款）；**首頁卡片清單走 `libs/home-features.ts` 的 `HOME_FEATURES` registry**（icon/href/後台中文 label 單一來源），顯示與排序由後端設定 `home_features`（JSON 字串陣列，`GET /settings/public` 下發）控制，`resolveHomeFeatures` 收斂（未知 key 忽略、缺值/壞值 fallback 全顯示、空陣列＝全隱藏），admin settings 頁 `home-features-picker.tsx` 管理（`updateHomeFeatures` action + `revalidatePath('/', 'layout')`）。新增首頁卡片＝registry 加一行 + `Home.features.{key}` 三語系；header 的「工具」「遊戲」文字是連到 index 頁的 Link，chevron 才是展開下拉（桌面另支援 hover 展開）。**桌面三個下拉（工具／遊戲／會員）走 `header.tsx` 的 `useHoverMenu`**（2026-12-06）：只認 `pointerType === 'mouse'` 的移入移出，滑鼠移入剛打開時的第一下 click 保持開啟，點按鈕切換時先收掉另外兩個。以前是 `onMouseEnter` 開 + `onClick` toggle：滑鼠點選單鈕會開了又馬上關，平板（md 以上走桌面導航）點一下會先模擬 mouseenter 再 click，**選單永遠打不開** —— 會員選單整顆就是按鈕，平板登入後找不到登出。dashboard 的「快速操作」deep-link 區塊已隨發票/樂透移除而拿掉。**首頁（`project-intro.tsx`）除卡片網格外還有「最新文章」區塊**（`latest-posts.tsx`，抓 `getBlogs` 最新 3 篇，受 `blog` 功能開關控制、包在 `<Suspense>` 內讓 hero 先出來、後端掛掉 catch 成空陣列後整段不渲染，文案在 `Home.latest.*`；有封面的文章在標題右側放 72px 方形縮圖，比照 `/blogs` 的 `BlogListCard`，不用卡片頂端大圖 —— 沒封面的文章會讓同列卡片標題高低不齊，2026-12-06）；卡片網格欄數由 `gridClass(count)` 決定（1 張置中窄欄、2 或 4 張走 2 欄、其餘 3 欄），避免 instance 關功能後卡片被拉成超寬或出現 3+1 孤兒列
- **`/changelog` 更新紀錄頁直接讀 GitHub commits**（`api/github.ts` → Next Data Cache `revalidate: 3600`、tag `changelog`），刻意不經後端：只是唸公開資料，為它在 backend 開 endpoint + Redis 快取不划算。要搬到後端的時機是「instance 變多」、「repo 轉私有需要 token」或「想在後台人工編修」
- **顯示哪些 commit 的規則在 `libs/changelog.ts`**（`CHANGELOG_TYPES` = feat / fix / perf / refactor / security，`scope === "deps"` 也濾）。歷史上 chore 47 筆、docs 21 筆，全列會把真正的功能更新洗掉；抓 100 筆濾完顯示上限 40 筆（實測 100 → 62 筆合格）。commit message 是繁中，三語系都會看到繁中內容 —— 這是刻意接受的取捨（要三語就得改成手寫 changelog）
- **type chip 不用語意色**：紅/綠/橘在本站有既定意義（見「語意色保留」），commit type 一律 primary chip + lucide icon 區分（`page.tsx` 的 `TYPE_ICON`）
- ⚠️ **`notFound()` 在 `[locale]/(public)` 下回的是 HTTP 200 + 404 頁面內容**（Next 16.3.1 實測，`/contact` 的 feature gate 與 `/changelog` 的 `GITHUB_REPO` gate 都一樣；真正不存在的路徑才是 404）。根因是 `(public)/loading.tsx`：整個前台一開始就以 200 串流，之後的 `notFound()` 只能補 `<meta name="robots" content="noindex">`（Next 會自動加，SEO 不收錄）。**同步丟也沒用**：2026-11-30 試過 `(public)/[...missing]` catch-all 頁不 await 直接 `notFound()`，production build 照樣 200，反而把原本會 404 的打錯網址也變成 200，已撤掉
  - **文章頁例外（2026-11-30）**：`proxy.ts` 在 render 前判斷 `/{locale}/blogs/{id}` 存不存在（`libs/blog-existence.ts`：非 UUID 直接判不存在、不打後端；其餘 `HEAD /blogs/:id`，確認存在的 id 記憶體快取 10 分鐘；後端錯誤 / 逾時 1.5s / 429 一律放行；router prefetch 不查），不存在就 rewrite 到 `/{locale}/__missing`（沒有任何路由 → `app/not-found.tsx`，真的 404，網址列不變）。這條沒經過 intl middleware，**rewrite 時要用 `request.headers` 帶 `X-NEXT-INTL-LOCALE`**，否則 `app/not-found.tsx` 落回預設語系、英日文頁出中文。代價：不存在的文章頁沒有 Header / Footer（和打錯網址同一個畫面）。其他 soft 404（feature gate 等）要比照就照這個模式在 proxy 判斷
- **文章列表 / 作者頁（`components/blogs/blog-list.tsx`，2026-12-06 巡檢）**：`?page=` 在 BlogList 內正規化（非正整數 → 1；以前 `?page=abc` 傳 NaN 給後端 400，整頁掉錯誤頁）。側欄標籤計數帶 `author`（`GET /blogs/tags/counts?author=`），作者頁只算該作者；「全部」的數字是範圍內真正的文章總數（沒選標籤／關鍵字時用本頁 `total`，有選時另打一次 `per_page=1`），**不要拿各標籤篇數加總**（多標籤重複算、沒標籤漏算，線上曾是 27 vs 實際 28）。⚠️ 作者頁的動態參數解碼狀態不一致（Next 16.4 實測）：`generateMetadata` 拿到已解碼、頁面元件拿到原始編碼 —— 用 `authorFromParam`（解不開就用原值），不要直接 `decodeURIComponent`（作者名含 `%` 時 metadata 那邊會丟 URIError 整頁崩）；組 canonical / og 網址時再 `encodeURIComponent`
- **錯誤頁（error boundary，2026-12-06）**：前台 `(public)/error.tsx`、`(public)/blogs/[id]/error.tsx`；後台兩層 —— `admin/(main)/error.tsx`（頁面錯誤，保留側欄）與 `admin/error.tsx`（`(main)/layout.tsx` 自己打 API 拿管理員／公開設定，後端掛掉時是 layout 先丟，同層 error.tsx 包不到 layout，由上一層全螢幕接），內容共用 `components/admin/admin-error-boundary.tsx`（顯示 digest 供對照伺服器日誌）。**按鈕一律呼叫 `retry()`，不要用 `reset()`**：Next 16.4 起 `retry` 會重新抓資料再重繪，`reset` 只重繪 —— 錯誤幾乎都來自 server component 打 API，用 `reset` 後端恢復了按「重試」也只會原地再丟同一個錯（前台兩支以前就是這樣）。`error` prop 型別是 `unknown`（client 端丟的不一定是 Error）。沒有 `global-error.tsx`：root layout 的公開設定讀取失敗會 fallback，不會丟。後台 404：`admin/(main)/not-found.tsx` + `admin/(main)/[...missing]/page.tsx`（打錯的後台網址也留在後台版面，「回後台首頁」而不是前台首頁；代價是 HTTP 200，後台需登入且 robots 已擋，可接受）。後台文章編輯頁 `/admin/blogs/[id]` 的 id 非 UUID 時先 `notFound()`（`libs/blog-existence.ts` 的 `isBlogId`；後端對非 UUID 回 400，以前整頁崩成 Next 內建英文錯誤頁）
- **定時輪詢一律用 `hooks/usePolling.ts`**（`usePolling(cb, intervalMs, enabled?)`），**不要自己寫 `setInterval` 打 API**；輪詢的讀取函式從 `libs/admin-queries.ts` 取（理由見「API 請求分層」）。它在 `document.hidden` 時跳過該次請求、回到前景且已過一個週期才補一次 —— 瀏覽器只會把背景分頁的 timer 節流到 ≥1 分鐘，**不會**停掉 fetch，管理員把後台分頁擱在背景就會一直打後端（1 核 1G 不划算）。已套用：`metrics-view` / `visitor-stats-view` / `games-overview` / `ws-connections` / `audit-logs-client` / `logs-client`。`cb` 每次 render 取最新（存 ref），呼叫端不必 memo；純顯示用的 tick（如 `ws-connections` 的連線時長、`_shared/Clock`）不打 API，維持原本的 `setInterval`
- 「載入更多」分頁清單：用 `hooks/usePagedList.ts`（`usePagedList<T>()` 或 `usePagedList<T>({ items, total, fetcher })` seed 第 1 頁；**就地插入剛新增的資料用 `appendItems`，並傳第二參數 `{ keyOf }`**（2026-12-06，文章留言）：total 跟著加；**還有下一頁時**「已拉筆數」不動（那筆會出現在 server 的最後一頁裡，`keyOf` 讓 loadMore 以 server 那筆取代本地那筆），**已經拉完時**「已拉筆數」一起加（那筆落在拉過的頁裡，不會再出現；2026-12-06 同日修正：第一版一律不加，留言全部顯示完的文章發新留言會多出一顆收不掉的「載入更多」）—— 以前留言超過一頁時送出新留言再按載入更多，同一則出現兩次、順序也錯，標題數字也只算已載入的；`load(fetcher)` 重設、`loadMore()` 下一頁、刪除成功後 `removeItems(pred, count)` 就地拿掉列並同步扣 `total`（2026-11-23 起；`blogs-client` 仍是舊寫法 —— `setItems` 刪列 + 自己記 `removed` 扣顯示總數，改到時換成 `removeItems`））。**fetcher 回整包 `PaginatedResponse<T>`，不要在呼叫端解包**——`hasMore` 是拿「已載入筆數 < total」算的（精確），`total` 也一併回傳可直接顯示「共 N 筆」。2026-08-07 前後端所有分頁端點統一回 `{ data, total }`，在那之前有 6 支回裸陣列，全站只能猜「這頁滿了就假設還有下一頁」，最後一頁剛好滿 per_page 時會多出一顆按不出東西的按鈕。另有請求序號閘：每次 `load`/`loadMore` 取遞增序號，回應時序號對不上就整包丟棄（fetcher 是 Server Action、無法 abort，只能在回應端裁決），所以連按「搜尋／重設」或快速改篩選條件時，慢回的舊查詢不會蓋掉新結果；`loadMore` 的頁碼在發請求時就推進、失敗才退回。抓取失敗回 `failed` 布林（**不回訊息**——fetcher 是 Server Action，production 下 Next 會把拋出的 error 抹成通用訊息只留 digest，拿不到後端 `code`/`message`；401 的 `NEXT_REDIRECT` 已濾掉不算失敗）。文案由呼叫端出：後台 `<ErrorBanner message={failed ? LOAD_FAILED : null} />`（`components/admin/error-banner.tsx` 匯出常數），公開頁用各 namespace 的 `loadFailed` key
- Markdown 編輯器行為（Tab/Shift+Tab 縮排、Enter list 接續、貼 URL 包成 `[選取](url)`、貼圖即時上傳）：用 `hooks/useMarkdownTextarea.ts`（回傳 `{ ref, handlers, insert }`，spread `handlers` 到 textarea），編輯邏輯是 `libs/markdown-edit.ts` 的純函式（`indent`/`unindent`/`continueList`/`wrapLink`/`insert`，零 DOM、可測）；縮排字元改 `markdown-edit.ts` 的 `INDENT` 常數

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
  admin/              # 後台，完全獨立，不繼承前台 Header/Footer，無 locale prefix
    layout.tsx        # admin shell
    login/
    (main)/           # 需登入的後台頁
      layout.tsx      # sidebar layout
      [route]/
        page.tsx
        actions.ts
  api/                # Next.js Route Handlers（不在 route group 內，無 locale）
  auth/               # OAuth callback（無 locale）
components/
  [feature]/          # 被多個頁面共用的功能性元件放子目錄
  loading/            # 共用 skeleton（table / form / chart-page / public-page 四支），loading.tsx 與 Suspense fallback 引用
  modal.tsx           # 置中對話框外殼（背景遮罩 + a11y），見「樣式慣例」
api/
  {resource}.ts       # 一個資源一檔（blogs / portfolio / images / members / users / roles / logs / tools / ws / auth / food-log … / github（外部 API，見上）；共 22 檔）
i18n/
  routing.ts          # locales 定義（zh-TW / ja / en）、defaultLocale
  request.ts          # getRequestConfig，載入對應 messages
  navigation.ts       # locale-aware Link / redirect / useRouter（公開頁用，取代 next/link）
messages/
  zh-TW.json          # 繁體中文翻譯
  ja.json             # 日文翻譯
  en.json             # 英文翻譯
types/
  {resource}.ts       # 後端 API 共用型別，一資源一檔（portfolio / torrent …）
  index.ts            # barrel re-export，消費端一律 import 自 @/types
hooks/          # React custom hooks（.ts/.tsx）
libs/           # 工具函式庫（.ts）
```

> `postcss.config.js` 維持 `.js`（內容只剩 `@tailwindcss/postcss` 一個 plugin，v4 自帶 prefix 所以沒有 autoprefixer），Next.js 設定檔不需遷移。`tailwind.config.js` 已隨 v4 移除。

### 檔名與擺放（2026-07-31 統一）

- **檔名一律 kebab-case**（`blog-action-buttons.tsx`）。例外只有兩類：hook 檔用 camelCase（`hooks/usePagedList.ts`、`components/blogs/useBlogDraft.ts`），以及 **`games/**` 維持 PascalCase**（自成子系統、內部一致，改名會擴散到 `_shared` 全部 import）。元件識別字本身仍是 PascalCase，只有檔名走 kebab。
- **只被單一 route 用的元件 colocate 在該 route 目錄**，用相對路徑 `./xxx` import（`tools/timers/`、`tools/roster/`、`portfolio/`、`contact/`、`vocab/` 都是）。被多頁共用的才留 `components/`。
- **metadata 擺放看 page 是不是 client component**：server page → `page.tsx` 直接 export；client page → 同目錄 `layout.tsx`（`tools/convert-text`、`new-password`、`roster` 的 pass-through layout 是必要 workaround，不是重複，別想合併）。
- **例外：admin-only 元件仍留在 `components/`**（`roles/`、`images/`、`stocks/`、`blogs/` 的編輯器那幾支）。`components/blogs/` 混著前台用的 `blog-article` / `blog-list` / `show-client-time`，要拆得先逐支判歸屬，本輪刻意沒動。
- **Server Actions 的擺放沒有統一規範**（2026-08-30 盤點）：頂層 `actions/` 只有 `auth.ts` 一支，其餘 8 支都是 colocate 在 route 下的 `actions.ts`。`actions/auth.ts` 是被多個 route 共用才提上去的 —— 新增時照這條判斷：**單一 route 用就 colocate，跨 route 共用才放頂層 `actions/`**；純資料存取一律進 `api/{resource}.ts`，不要開新的頂層 action 檔。
- **`components/[feature]/` 子目錄至少要有兩支檔案**才成立（規則是「被多頁共用」）。目前 `components/roles/`（1 支）與 `components/blogs/comments/`（1 支）是無謂分層，各自只有一個消費點，攤平成 `components/roles-manager.tsx` 即可 —— 2026-08-30 記下，未動。

### 工具鏈

- **套件管理用 pnpm**（版本由 `package.json` 的 `packageManager` 釘住，`corepack enable` 自動取用）。lockfile 是 `pnpm-lock.yaml`，無 `package-lock.json`
- Lint：`pnpm lint`（`eslint .`，flat config `eslint.config.mjs`）。ESLint 固定 v9 — eslint-config-next 內附 plugin 尚不相容 v10。**2026-09-25 起 CI 會跑**（在那之前 CI 只跑 tsc，lint 規則沒人守），error 擋、warning 不擋
- **專案慣例由 lint 守**（`eslint.config.mjs`）：公開頁（`app/[locale]/**` 與 `components/` 頂層）禁 `next/link` 與 `next/navigation` 的 `useRouter` / `redirect` / `usePathname`（改用 `@/i18n/navigation`；外部連結以 `eslint-disable-next-line` 註明，目前 3 處都是 GitHub 連結）；`api/**`、`actions/**`、`app/**/actions.ts` 禁 `revalidateTag`（改 `updateTag`）；全站禁 `alert()` 與不帶參數的 `new Date(x).toLocale*String()`。另外 eslint-config-next 16.4 起內建 `@next/next/no-location-assign-relative-destination`（站內導頁要走 router），**刻意整頁導回 `/admin/login` 的 3 處**以 `eslint-disable-next-line` 註明理由：`libs/token-refresh.ts`（續期失敗）、`libs/admin-queries.ts`（Route Handler 回 307）、`change-password/page.tsx`（改密碼後後端撤銷 session）—— session 已失效，要整頁重載清掉 client 端狀態，別改成 `router.push`
- **ESLint 管不到的在 `scripts/check-conventions.sh`**（CI 同樣跑）：`"use server"` 只能在 `app/` / `api/` / `actions/`、`api/*.ts` 第一行必須是 `"use server"`、打後端一律走 `api/*.ts`（例外：fetch 封裝本身與要寫 cookie 的認證 Route Handler）、`@/types/` 子路徑 import、`gray`/`slate`/`zinc`/`indigo` 色名、`focus:ring-*` 等自寫焦點樣式、`admin-sticky-head` 只能在 `AdminTableContainer`。要破例就改腳本並寫明理由
- Type check：`pnpm exec tsc --noEmit`
- 單元測試：`pnpm test`（vitest，2026-11-28 引入，CI test job 會跑）。**只測純邏輯模組**（目前是 `tools/fgo/_engine/` 與 `tools/fgo/_atlas/normalize`），不做元件測試、沒有 jsdom。測試檔 colocate 成 `*.test.ts`。沒有 vitest config —— 被測模組內一律用相對路徑 import，不要用 `@/` alias（vitest 不認 tsconfig paths）
- pnpm 10 預設擋原生套件 build script；sharp 用 prebuilt binary 不受影響。日後加需編譯的原生套件要 `pnpm approve-builds` 或在 package.json 設 `pnpm.onlyBuiltDependencies`
- `reactStrictMode: true`（dev 期 double-render 抓副作用）

---

## 後端 API

base URL：`process.env.API_URL`（`https://api.kawa.homes`，舊名 `axum.kawa.homes` 仍為有效 alias）

常用端點（參考 `api/` 目錄的實際實作）：
- `GET /blogs/` — 文章列表（分頁），params: `page`(預設1)、`per_page`(預設10，上限 200)、`tag` / `author` / `q` / `sort`(可選)，回傳 `{ data: PublicBlogListItem[], total }`（後端 `Paginated<T>` 只有這兩欄，**不回 `page` / `per_page`**）。**列表項沒有 `markdown`，改帶後端算好的 `excerpt`**（2026-09-29 起；原本整篇全文照送、由前端 `libs/blog-excerpt.ts` 自己截，該檔已刪除，規則搬到後端 `services/blogs.rs::make_excerpt`）。要全文走 `GET /blogs/:id`。另帶 `cover`（內文第一張站內圖的 URL + 寬高 + 模糊預覽，沒有就 null；2026-12-01 起），`blog-list-card.tsx` 用 next/image 畫右側縮圖（`objectFit` 寫在 style）。卡片只顯示到日、更新日不同天（台北）才另外標；作者列只在同一頁出現兩位以上作者時顯示
- `GET /blogs/tags` — 所有 tags 字串陣列（去重、字母排序），無需認證
- `GET /blogs/tags/counts` — 每個 tag 附文章數（`TagCount[]`），無需認證；可選 `author`（users.name，2026-12-06 起，作者頁側欄用）；公開列表側欄的 tag 篩選用（`api/blogs.ts` 的 `getBlogTagCounts`，與 `getBlogTags` 同吃 `tags:['blogs']` 快取標籤）
- `GET /blogs/:id` — 單篇文章，回 `Blog` 全文另帶 `images`：`{ [markdown 圖片 URL]: { width, height, blur_data_url } }`（2026-09-30 起，給 `components/blogs/markdown-image.tsx` 的模糊預覽用；外部圖不在其中）
- `PUT /admin/blogs/:id` — 新建或更新（upsert），需 `blog:update` 權限，body: `{ markdown, tags }`，回傳 204 無 body
- `DELETE /admin/blogs/:id` — 刪除，需 `blog:delete` 權限，回傳 204 無 body
- `GET /admin/auth/me` — 目前登入管理員，回 `{ id, name, permissions, is_super_admin }`（`libs/admin-permissions.ts` 的 `getCurrentAdmin` 以 `cache()` 去重，同一次請求只打一次）
- `POST /admin/auth` / `POST /admin/auth/refresh` — admin 密碼登入 / JWT 續期（後者 `Authorization: Bearer <token>`，no body），都回 `{ access_token }`（2026-09-29 起；原本是裸 JSON 字串，根節點是字串就加不了欄位）。三支登入類 Route Handler（`app/api/auth/{login,refresh,passkey/login/finish}`）的 cookie 寫法與錯誤對應收在 `libs/admin-session.ts`：**429 原樣透傳**（原本一律轉成 500「伺服器錯誤 (429)」）
- **Admin passkey**：`POST /admin/auth/passkeys/register/begin`（需認證，回 CreationChallengeResponse）、`POST /admin/auth/passkeys/register/finish` body `{ label, credential }`（201；409=已註冊過、422=label 超長）、`POST /admin/auth/passkeys/login/begin`（公開，回 `{ auth_id, options }`）、`POST /admin/auth/passkeys/login/finish` body `{ auth_id, credential }`（回 `{ access_token }`，與 `POST /admin/auth` 同形；失敗一律 401，挑戰 5 分鐘過期）、`GET /admin/auth/passkeys`（`PasskeyItem[]`）、`DELETE /admin/auth/passkeys/:id`（204；非本人 404）
- `GET /oauth/{provider}` — OAuth 登入 URL 取得
- `POST /oauth/{provider}/exchange` — OAuth code 換 token，body: `{ code, state }`
- `POST /admin/users` — 建立使用者，回傳 201 + `User`（2026-09-29 前無 body）；`DELETE /admin/users/:id` — 刪除，204（**2026-09-29 前是 `DELETE /admin/users` 把 `{ id, name }` 放 body**；刪自己回 403、查無此人 404）。`PUT /admin/users/:id/roles` 改自己的角色回 **403**（原為 400）。users / roles / settings 的寫入 action 全部回 `ActionResult`（見「錯誤形狀」）
- `POST /roster` — 排班計算。body `{ names, days, rule, morning_slots?, night_slots?, max_consecutive? }`（`rule` 是後端 enum，未知值 422；slots 兩者同給或同省），回 `{ status, data, plan, warnings }`。**`warnings` 是機器碼**（`understaffed` / `shift_uncovered` / `night_to_morning` / `max_consecutive_exceeded`），文案在 `Roster` namespace 的 `warn*` key（`tools/roster/roster-result.tsx` 的 `WARNING_KEYS`）。純函式與上限鏡射在 `libs/roster.ts`（`MAX_NAMES` / `MAX_NAME_LEN` / `MAX_DAYS` 要與 `backend/src/structs/roster.rs` 同步）
- `GET /members` — 會員列表，需認證（`member:read` permission），回 `{ data, total }`
- `GET /members/:id` — 會員詳細 + OAuth providers，需認證
- `GET /ws/connections` — 線上連線列表，需認證（`ws:read` permission）。**2026-07-31 從 `get_online_connections` 改名**（動詞路徑 → 資源路徑）
- `POST /ws/messages` — 對指定連線推送訊息，body: `{ addr, message }`，需認證（`ws:read` permission）。**同日從 `say_something_to_someone` 改名**
- `POST /ws/ticket` — 換發 WS 一次性連線票（30 秒 TTL），需 admin 認證，回傳 `{ ticket }`；前端經同源 `/api/auth/ws-ticket` 代打
- `GET /admin/stocks/changes` — 股票異動列表，分頁 `page`/`per_page`（預設 50），需認證
- `PATCH /admin/stocks/changes/:id/pending` — 更新單筆 pending，id 在 path、無 body，回傳 204，需認證
- `GET /admin/stocks/day_all` — 每日行情，分頁 `page`/`per_page`（預設 100），需認證
- `GET /admin/stocks/buyback_price_gaps` — 未完成庫買價差，需認證，回 `StockBuybackPriceGap[]`（價格 / 價差欄位皆可為 null；原本前端宣告成 `unknown` 再 `as` 成把價差當字串的型別）
- ⚠️ `GET /admin/stocks/day_all` 的價格欄位是後端 `rust_decimal::Decimal`，**序列化成字串**（`types/stock.ts` 已照實宣告 `string | null`），要算數先 `Number()`
- `GET /admin/stocks/buyback_periods` — 庫買期間，需認證
- `GET /admin/audit_logs` — 分頁 `page`/`per_page`（預設 100），回 `{ data: AuditLog[], total }`（2026-08-07 起，原為裸陣列）；query 支援 `actor` / `method` / `path` / `from` / `to` / `actor_type`（`admin` / `member`，不給 = 兩者都列；member 的稽核 2026-08-09 才開始記，且**只記非 GET**）。**`actor` 欄（與同名篩選參數）2026-09-29 前叫 `user_email`**，但內容從來是 admin 顯示名或 `member#{id}`，所以改名
- `GET /logs` — 分頁 `page`/`per_page`（預設 100），回 `{ data: Log[], total }`（2026-08-03 起，原為裸陣列）；query 另支援 `level`（逗號分隔多值、大小寫不敏感）/ `q`（message 與 fields 模糊）/ `target` / `request_id` / `from` / `to`，**前端目前用 `level` + `q`**（兩者都進 URL，走 `useFilterUrl`）。`Log` 另有 `request_id` 與 `fields`（`fields.self` = 真正的錯誤細節，`message` 只是固定字串），**`logs-client.tsx` 的展開面板已渲染這兩欄**（`self` 固定排第一）
- `GET /logs/request/:request_id` — 單一請求的完整 log 軌跡（時間正序、不分頁、回裸陣列），需 `log:read`；前端已接（`api/logs.ts` 的 `getLogTrace`，每列一顆「整條軌跡」鈕就地展開）
- `GET /admin/gov_tenders` — 政府採購網標案列表（需 `gov_tender:read`），query `keyword`/`tender_type`（完全比對）/`q`（標案名稱/機關模糊）/`page`/`per_page`（預設 50），回傳 `{ data: GovTender[], total }`；`api/gov-tenders.ts` 的 `getGovTenders` 回整包 `PaginatedResponse<GovTender>`（同上方「api 層不解包」規則），消費端在 `usePagedList` 的 fetcher 內用。`GET /admin/gov_tenders/types` 回所有出現過的類型（`string[]`，去重排序），頁面篩選下拉（`getGovTenderTypes`）用。頁面 `/admin/gov_tenders`，`detail_url` 為官方公告頁外連。資料由後端排程每日抓取，前端唯讀
- `GET /admin/settings` — 設定（依 category 群組），需認證；`PATCH /admin/settings/:key` body `{ value }`，`site_theme` 接受 7 套主題（forest/ocean/sky/sunset/sakura/grape/mono）+ `auto`（每日輪播），非法回 422
- `GET /settings/public` — 公開設定白名單（無認證，後端記憶體 map 直讀）。**值已是該有的型別**（2026-08-07 起）：`theme_rotation` 是物件、`home_features` / `enabled_features` 是陣列（`enabled_features` 為 `"all"` 時仍是字串）、`image_client_compress` 是布林、`image_client_quality` / `image_client_max_edge` 是數字。原本整包回字串（JSON 字串包在 JSON 裡），每個消費端都得自己再 parse 一次。**後端轉不動的值會原樣退回字串**，故各 resolver 仍要吃得下字串形（`resolveEnabledFeatures` 就吃兩種）。`api/settings.ts` 的 `PublicSettings` 欄位型別刻意寫 `unknown`：值是 runtime 可改的設定，收斂責任在各 resolver
- 分頁參數全站統一 `page`（從 1 起算）/`per_page`（上限 200）
- `POST /admin/roles`、`POST /admin/users`、`POST /member/portfolio` 回傳 201 + entity。`GET /admin/roles/:id` 已刪除（2026-09-29：列表本身就帶 `permissions`，無人呼叫）
- `GET /member/vocab/mistakes` — 錯題本，`page` / `per_page`（預設 50，上限 200）+ `language` / `q` / `sort` / `unmastered`，回 `{ data, total, reviewable }`（**2026-09-29 前是 `limit`/`offset` + `{ items, … }`**，全站唯一不照分頁慣例的端點）
- `GET /member/portfolio` — 當前 member 的投資組合列表，需 access_token 認證，回傳 `PortfolioEntry[]`
- `POST /member/portfolio` — 新增持股，body: `{ stock_code, buy_date, cost_per_share, shares }`，回傳 `PortfolioEntry`
- `PUT /member/portfolio/:id` — 更新持股（只能更新自己的），body 同 POST，回傳 `PortfolioEntry`
- `DELETE /member/portfolio/:id` — 刪除持股（只能刪自己的），回傳 204
- `GET /member/portfolio/summary` — 所有持股 + 即時市價 / 股票名稱 / 盈虧 + **各期間增減**，回傳 `PortfolioSummaryEntry[]`；重用 history 邏輯取最新一筆，同 stock_code 共用 Redis cache。`changes` = `{ day, week, month }`，每個是 `PeriodChange`（`base_date` / `base_close` / `change` / `change_pct` / `value_change`）或 `null`（新持股、行情沒補齊、或基準日太舊 —— 後端寧可回 null 也不給名不副實的數字）。基準價已還原期間內除權息，**前端不要自己算**。⚠️ **端點沒有 `period` 參數**：一次回三組，切換是純前端（`portfolio/period-tabs.tsx`，總覽用今日/近一週/近一月、歷史表格用近一週/近一月/全部）
- `GET /member/food_log/days?from=&to=`（台北日、兩端皆含、最多 92 天）/ `GET /suggestions` / `GET /summary` / `POST /entries`（201）/ `PUT /entries/:id` / `DELETE /entries/:id`（204）/ `PUT /days/:date` body `{ note }`（空白＝刪除，204）—— 飲食紀錄。前端 `api/food-log.ts` 的 `getFoodLogOverview(from, to)` 在 server 端**併發**打前三支；**四支寫入 action 都回 `ActionResult<FoodLogOverview>`（寫完順手重抓整份）**，因為 Next 一次只送一個 Server Action，寫入後再分開呼叫三支讀取會排成四趟。頁面 `app/[locale]/(public)/food-log/`：快速記錄區（`quick-add.tsx`，吃過的品項點一下就用上次的數量 / 金額記好、餐別依台北時間預設）、時間軸（`day-card.tsx`，點一筆開 `entry-form.tsx` 編輯、底部就地編輯當天備註）、純函式在 `model.ts`。**快速新增與刪除是樂觀更新**（2026-11-28，`useOptimistic` + `model.ts` 的 `applyOptimistic`）：暫存筆用負 id（`isPendingEntry`）、淡化轉圈且不可編輯，summary／當日小計先在前端近似加減（週從週一起，與後端 `week_start` 對齊），伺服器回應的整份 overview 回來後取代、失敗自動退回並出 toast。選項晶片不再停用；同一品項（同日同餐別）還在送出中再點視為連點而忽略。**所有寫入與「載入更早」都走 `enqueue` 依序執行**，重抓範圍（`fromRef`）在輪到自己時才算；`setOverview` 必須包 `startTransition`，否則暫存筆和伺服器回來的那筆會同時出現一瞬間。表單送出與當天備註**不做**樂觀更新（422 時要留住輸入），維持按鈕 pending。統計頁 `food-log/stats/`（`GET /stats?days=` → `getFoodLogStats(days)`，切區間整份重抓）：柱狀圖 `spend-chart.tsx` 是手刻 SVG（同 admin 的趨勢圖，不引圖表套件），**沒紀錄的日子畫灰色底線、不畫柱子**，和「有記但 0 元」區分；排行 `ranking.tsx` 後端給依次數排好的清單、依金額排序在前端做
- `GET /member/portfolio/:id/history` — 持股每日歷史價格，含除權息還原成本，回傳 `HistoryRecord[]`（`{ date, close, adjusted_cost, pnl, pnl_pct }`）；後端打 TWSE + Redis 快取

**Blog 注意事項**：
- `html` 欄位已從資料庫移除（2025-01-05），不需送
- `GET /blogs/` 回傳分頁結構，`data[].tocs` 為 `string[]`（純文字標題陣列）；`total` 為過濾後總筆數
- **`tocs` 由後端從 markdown 解析**（`services/blogs.rs` 的 `extract_toc_texts`，2026-08-07 起），body 不再收 `tocs` —— 原本編輯器自己 parse 一份送上去，等於讓 client 決定文章標題（`tocs[0]` 會進列表卡片 / WS 廣播 / SEO title）。後端那份規則對齊 `libs/blog-markdown.ts` 的 `extractHeadings`（剝 code fence、去行尾 closing `#`），比舊的前端版更正確
- `PUT /admin/blogs/:id` 是 upsert，UUID 不存在時自動新建
- **快取**：`api/blogs.ts` 的 `getBlogs`/`getBlog`/`getBlogTags` 走 Next Data Cache（`next: { revalidate, tags: ['blogs', \`blog:${id}\`] }`），**不用 `no-store`**（public layout 讀 `cookies()` 強制動態渲染、SSG 用不上，只能靠 fetch data cache 去重後端請求）。`putBlog`/`deleteBlog` 寫入後 `updateTag('blogs')` + `updateTag(\`blog:${id}\`)` 即時失效。⚠️ **Server Action 的寫入路徑一律用 `updateTag(tag)`，不要用 `revalidateTag(tag, 'max')`**：Next 16 的 `revalidateTag` 帶非 `expire:0` 的 profile 時會刻意不設 `pathWasRevalidated`（避免 action 讀到自己的寫入），連帶**不失效瀏覽器 Router Cache**，症狀是存檔後重新進編輯頁看到舊內容、只有 hard reload 才更新（2026-07-26 實際踩過）。`revalidateTag` 只留給 Route Handler / 非 action 情境（那裡不能用 `updateTag`，會 throw）

- **後端 `NaiveDate` / 整數 query 參數格式不對整頁 400**（axum `Query` 反序列化失敗 → `adminRequest` 丟錯 → 錯誤頁）。表單欄位直接進 query 的頁面要在 page.tsx 先正規化：日期用 `<input type="date">`（送出必是 YYYY-MM-DD），整數 clamp 掉 `NaN`／空字串。2026-12-06 stock-day-all 的日期欄 placeholder 寫 `YYYYMMDD`，照著填就整頁掛掉，`per_page` 清空送出也是

### 圖片系統

舊 `/firebase` 路由已棄用（原代理至 FastAPI + Firebase）。舊的多檔端點 `POST /admin/images/upload_multiple` 已移除，改為單檔（前端本就一張一請求，見下方「圖片上傳行為」）。

現行系統（本地儲存）：
- `POST /admin/images` — 單檔上傳，multipart 單一 `file` 欄位，回傳 `201` + 完整 `Image`（與列表同形；2026-09-29 前只回 `{ id, url }`，併進列表時缺 `status` 會讓 active / unused 統計漏算），需 Bearer token
- `GET /admin/images` — 列表，需認證，回傳 `[{ id, storage_key, url, status, width, height, blur_data_url, size_bytes }]`（`status`: `active` / `unused`，後端用 cron job 清除 `unused` 圖片；`width` / `height` / `blur_data_url` 為模糊預覽，寬高上傳時一定有，`blur_data_url` 在小圖編碼失敗時為 `null`；`size_bytes` 是落地檔案大小，2026-10-26 起，只有檔案已遺失的舊圖為 `null`，`/admin/images` 用它顯示每張大小與總用量）
- `DELETE /admin/images/:id` — 刪除，需認證，回傳 204 No Content
- 圖片公開網域一律為 `media.kawa.homes`（nginx 直出磁碟）；URL base 由後端 `app_settings.upload_base_url` 決定（現值 `https://media.kawa.homes`，程式 fallback 同）。**存量舊圖已於 2026-07-28 全數回填成 media 網域**（後端 migration `20260728000000_media_domain_backfill`），DB 內不再有 `axum.kawa.homes/uploads/...`

前端對應：`api/images.ts`（單一整合檔，named exports `getImages` / `uploadImage` / `deleteImage` —— 上傳是**單數**，一張一請求，多張由 `libs/client-image.ts` 的 `compressAndUploadEach` 逐張呼叫）

**圖片顯示**：一律用 `next/image`（`import Image from 'next/image'`），不用原生 `<img>`。自動 WebP 轉換、lazy loading、縮圖。`remotePatterns` 只有 `media.kawa.homes/**`（舊網域 entry 已隨 2026-07-28 回填移除；`next/image` 只驗初始 URL 的 hostname，殘留舊 URL 會被擋成 400 而不是跟隨 301，所以 DB 必須先乾淨）。ReactMarkdown 內覆寫 `img` renderer，一律走 `components/blogs/markdown-image.tsx`（前台文章與後台編輯預覽共用）：`GET /blogs/{id}` 回的 `images`（URL → 寬高 + `blur_data_url`）有該圖時，用真實寬高預留版位 + `placeholder="blur"`，並**必帶 `sizes`**（否則 next/image 依原圖 `width` 出 1x/2x srcset，寬 4000 的圖 1x 就抓 3840w）；外部圖 / 無資料時退回 800×600 + auto。圖庫 `image-grid.tsx` 同樣吃 `blur_data_url`，`objectFit` 要寫在 style（next/image 的模糊底圖看 `style.objectFit` 決定裁切，只寫 class 會被拉伸）。例外：`blob:` 預覽與外部 OAuth avatar URL 用原生 `<img>` + eslint-disable（無法經 next/image 最佳化）。

**圖片上傳行為**：貼上（單張）或點按鈕選擇（支援多張）後立即上傳（immediate），一張一請求（`libs/client-image.ts` 的 `compressAndUploadEach`：上傳第 i 張時同步壓縮第 i+1 張；單張上傳是 `libs/upload-image.ts` 的 `uploadImageFile`，blog 編輯器與圖庫共用）。後端負責管理圖片生命週期（status 欄位 + cron job），前端不追蹤 blob URL。

- **一張失敗不中斷整批**（2026-11-29）：`compressAndUploadEach` 回 `UploadReport`（`failures` 含原檔與原因、`uncompressed` = 壓縮失敗改傳原檔但成功的張數），`summarizeUpload` 轉成紅字錯誤 + 琥珀色提醒兩行。網路類失敗（action 呼叫本身丟錯、後端 5xx）先自動重試 `RETRY_DELAYS_MS`（1s、3s），4xx 不重試。**逾時是例外**：Server Action 一次只送一個且無法取消，卡住的那個還佔著佇列，後面每張都會各等滿 90 秒，所以剩下的直接記為未送出。重試入口：blog 編輯器是「重試失敗的 N 張」鈕（`failedFiles`，送原檔、會重新壓縮）；圖庫是成功的移出選取，選取區只剩失敗的，按鈕變「重試剩下的 N 張」
- **錯誤文案分得出來源**（`uploadErrorMessage`）：`unwrapUpload` 轉的失敗標 `source: 'server'`（有回應、後端拒絕或連不上後端），沒標的就是 action 呼叫本身丟錯 =「連線中斷，沒送到伺服器：<原始 message>」。在那之前兩者都顯示「圖片上傳失敗，請再試一次」，2026-11-29 只能從 nginx / audit log 反推
- **壓縮失敗的實例（2026-11-29，Android 10 + 行動網路）**：一批照片中途起 `createImageBitmap` / canvas 開始失敗，舊版 `compressImage` 默默改送 4000×2250 的原檔（DB 裡長邊 > `image_client_max_edge` 的就是這種，後端重編不縮圖），數 MB 的上傳在行動網路斷掉、請求根本沒到 origin（nginx 無紀錄），舊管線又一張失敗就整批停。壓縮後的 41 張全部成功。現行 `compressImage` 的對策：先用 off-DOM `<img>` 只讀尺寸，`createImageBitmap` 帶 `resizeWidth`/`resizeHeight`（**只給長邊那一軸**，resize 若套在 EXIF 轉正之前也只會偏大、再由 canvas 縮，不會變形）在解碼時就縮；`finally` 裡 `bitmap.close()` 並把 canvas 寬高設 0 立即釋放；失敗以長邊 ×0.75 再試一次；仍失敗才回原檔並標 `compressFailed`，原檔超過單檔上限時訊息會說明是壓縮失敗造成的

**上傳前壓縮可設定**：前端上傳前的縮圖/轉 WebP 由後端設定控制（`GET /settings/public` 下發 `image_client_compress` / `image_client_quality` / `image_client_max_edge`），`libs/image-config.ts` 的 `resolveImageCompressConfig` 收斂成 `ImageCompressConfig`（壞值 fallback 預設 on/q80/2560）。**交付走 server-prop**：admin server page（`blogs/[id]/page.tsx`、`images/page.tsx`）`getPublicSettings()` 後把 `compressConfig` 當 prop 傳給 client 元件（**刻意不走 `getSettings()` admin API**，避免 blog 編輯者需要 `setting:read` 權限的耦合）。`compress=false` 時跳過壓縮直接送原檔，後端 `process_image` 照樣 decode 驗證，不符合下述「乾淨 WebP」條件才轉檔（GIF 驗證後也是原檔保留，免得動畫只剩第一幀）。**前端產出的乾淨 WebP 後端原檔保留不重編**（長邊 ≤ `image_client_max_edge`、無 EXIF/XMP 等 chunk，見 `backend/ARCHITECTURE.md`「儲存層與圖片上傳」），所以 `image_client_quality` 才是一般上傳的實際品質；後端 `image_webp_quality`（僅後端讀、不公開）只管需重編的那條路（jpeg / png、帶 metadata 或超尺寸的 WebP）。管理走 `/admin/settings` 的「儲存」分組（`field-config.ts` 已登記型別）。

**錯誤形狀**：`adminRequest` / `memberRequest` 用 `response.text()` 統一讀 body，空字串回 `null`，parse 失敗也回 `null`，正確處理 204 空 body。失敗時丟 `Error`（message: `API {status}: {statusText}`），並附 `.status`（number）與 `.errorData`。**`fetchApi` 2026-08-07 起也附這兩個欄位**，型別與取值 helper 收在 `libs/api-error.ts`（`ApiError` / `apiErrorStatus` / `apiErrorMessage`）——在那之前 `fetchApi` 不帶 status，`contact/actions.ts` 只能用 `msg.includes("429")` 比對錯誤訊息字串判狀態碼（改文案就靜默失效）。**新的 catch 區塊用 helper，不要再 inline cast**（既有 4 處 `err as Error & { status?: number; ... }` 尚未收斂（2026-09-29 重數），改到時順手換掉；數字與下方「已知的技術債」那條同一份，改一邊要同步）。

**client 元件直接呼叫的 Server Action 一律回 `ActionResult`，不 throw**（`libs/api-error.ts` 的 `ActionResult<T>` / `toActionFailure`）：Server Action **丟出**的錯誤在 production 會被 Next 剝掉 `status` / `errorData`，client 只拿到通用訊息加 digest —— `e.status === 409`、`(err as Error).message` 這類分流在 dev 看起來正常、上線就只剩「發生錯誤」。後端 4xx 的 `message` 本來就是給人看的原因（「不可變更自己的角色」「授出了自己沒有的權限」），要靠回傳值帶過邊界。`toActionFailure` 會先 `unstable_rethrow`，所以 401 的 redirect 照常生效。**寫法一律 `return runAction(async () => { … })`**（同檔的 helper，2026-09-30 起；在那之前 12 支各自手寫同一段 try/catch）。2026-09-29 收齊的有 auth（改密碼 / passkey 註冊）、roster、users、roles、settings，**images（上傳 / 刪除）2026-09-30 補上**，**文章留言送出（`postBlogComment`）2026-12-06 補上** —— 漏掉時 client 比對 `msg.includes("429")`，production 永遠不成立，限流與格式錯誤都只顯示「送出失敗」 —— 漏掉那天 `uploadErrorMessage` 的 `status === 413` 判斷在 production 永遠不成立、後端 400 的原因也到不了畫面。上傳管線（`compressAndUploadEach`）以錯誤分流重試與文案，所以 client 端用 `libs/upload-limits.ts` 的 `unwrapUpload` 把失敗結果轉回帶 `source: 'server'` / `status` / `serverMessage` 的錯誤。torrents 另有一份同形的 `toErrorResult`。**呼叫端要自己處理 Server Action 沒送達的情況**（網路中斷時 action 本身會 throw）：手動管 busy 旗標的要包 `try/finally`，`startTransition` 裡呼叫的不用。

---

## FGO 周回規劃器（`tools/fgo`，2026-11-28）

前台工具：台服 Fate/Grand Order 的寶具周回模擬（組隊 → 逐回合排技能與寶具 → 傷害、擊殺機率、NP 回收）。**後端完全不參與**，沿用 `tools` 功能開關。

- **資料：瀏覽器直接打 Atlas Academy API**（`https://api.atlasacademy.io`，`Access-Control-Allow-Origin: *`，以台服為主，日服只補台服沒有的東西，見下方「日服資料」）。刻意**不放 `api/*.ts`**：那邊是 `"use server"`，會變成 VPS（1 核 1G）代抓；`check-conventions.sh` 只擋 `fetch(API_URL)`，不受影響。**兩層快取**：分頁內記憶體（同一個 promise 共用）＋ IndexedDB（`_atlas/cache.ts`，DB `fgo-atlas`；以 Atlas `/info` 各 region 的資料雜湊當版本，遊戲改版自動失效；`/info` 失敗時有快取就用舊的）。實測重新整理後只剩 `/info` 一個請求。整包匯出不能給瀏覽器抓（`nice_servant.json` 原始 51MB），只用單筆 `/nice/TW/servant/{id}` 與小型 export（`basic_servant` / `basic_equip` 索引、相性表、`NiceBuffList.ActionList`、魔術禮裝）
- **分層**：`_atlas/`（原始型別子集、正規化、fetch）→ `_engine/`（純 TS 模擬引擎，不碰 React、不 fetch）→ `planner-model.ts`（畫面狀態、localStorage、串接模擬）→ UI 元件。`_engine` 與 `planner-model` 都有 vitest
- **公式權威是 Atlas 的 `fgo-docs` repo（`deeper/battle/`）**，不是 wiki。兩個不能省的細節：① **全部用 32-bit float 計算**（每一步 `Math.fround`；64-bit 在取整邊界會差 1，docs 的 766 vs 767 案例已寫成測試）；② buff 加總照 `buff.md` 的演算法，**哪些 buff type 算進哪個計算項完全由 `NiceBuffList.ActionList` 資料驅動**，引擎不列舉 buff type，上限取「最後一個符合條件的 buff 自己的 `maxRate`」
- **單位沿用 Atlas**：倍率千分比整數、NP 槽 10000 = 100%、`npGain` 86 = 0.86%、卡色代碼 `"1"`=Arts `"2"`=Buster `"3"`=Quick。附加技能的 num 是 100～104，**101 = 附加 2（魔力裝填）、102 = 附加 3（對職階）、104 = 附加 5（技能再裝填）**（100 追擊、103 特擊與寶具周回無關，不開放設定）。禮裝滿破看 skill 的 `condLimitCount`（0 / 4）。同一技能 / 寶具有強化前後多版時取最高 `priority`
- **關卡匯入（`quest-import-modal.tsx`）**：章節清單 `basic_war` 與章節內關卡（`afterClear === "repeatLast"` = 可周回）用台服，周回的是最後一個 phase。⚠️ **台服的 free 本在 Atlas 幾乎都沒有敵人資料**（`phasesWithEnemies` 空、`stages[].enemies` 空 —— Atlas 的敵人資料來自玩家上傳，台服沒人傳），所以 `fetchQuestEnemies` 台服沒有就**退回日服同一個關卡 ID**（台服照日服復刻，數值通常相同但不保證），畫面上標示來源、敵人名稱會是日文。一波超過 6 隻只匯入前 6 隻（依 `deckId`）並標示。匯入的敵人保留全部 traits 與頭像，職階可能是 `beastII` 這類非一般職階
- **日服資料：未來活動與台服未實裝（2026-11-29）**：台服約晚日服 1 年 9 個月（2026-11 實測 628 天），**從者、禮裝、技能、活動的 ID 兩服共用**（台服 426 名從者的 id / collectionNo 與日服完全一致），用途是「先用日服資料試台服未來活動能用什麼隊伍」。
  - **未來活動**（匯入 modal 的第三個分頁，`_atlas/future.ts`）：錨點 = 台服已開、而且比日服晚 ≥ 180 天開的活動中，日服開始日期最晚的那個；列出日服開始日期晚於錨點、台服還沒開、有 `warIds` 的活動，標「+n」。**一定要排除兩服同步開的全球活動**（例：全世界 1 億 DL 紀念兩服同一天），否則錨點會被拉到現在、清單變成空的。整關（章節、關卡、敵人、關卡特性）取自日服，`QuestInfo.future` 標示
  - **台服未實裝的從者 / 禮裝**：picker 勾「包含台服未實裝」才合併日服索引（`jpOnly`，名稱日文；偏好記在 localStorage `fgo-planner:include-jp`）。完整資料一律 `twOrJp`：**同一個 ID 先抓台服、404 才抓日服**（只看 404，網路錯誤不退回），結果附 `region` 給畫面標「日服」。所以存檔與分享連結不必記來源，舊連結照常能讀。代價是每次開頁、每個日服獨有的 ID 會多一個台服 404（失敗不進 IndexedDB）
  - **相性表與 buff 表兩服合併**（`mergeTables`，台服優先、日服補缺）：日服是台服的超集（2026-11 多了 `beastVII`、`grandShielder` 等 19 個職階攻擊倍率與相剋列），台服已有的數值兩服相同；只用台服表時日服獨有職階的敵人 / 從者會算錯
  - **技能版本不是「那個活動當下」**：台服從者用台服目前版本（之後才開的強化關沒算 → 偏保守），日服獨有從者用日服最新版本（可能含活動之後的強化 → 偏樂觀）。要補這個缺口得做強化前版本切換
- **分享連結（`share.ts`）**：狀態 JSON → `CompressionStream("deflate-raw")` → base64url，放在網址 hash `#p=1.<…>`（`0.` = 未壓縮退路），不經後端、不進 server log，一般大小約 800 字元。解碼端不信任：解壓有 64KB 上限（防壓縮炸彈）、再過 `parsePlanner` 逐欄驗證，**敵人頭像只接受 `https://static.atlasacademy.io/` 開頭**（否則分享連結可以塞任意外部圖片當追蹤像素）。開頁讀到後立刻 `replaceState` 拿掉 hash；本機已有隊伍時先 `confirm`。**頁面已開著時貼上連結只會觸發 `hashchange`（同頁不重新載入），所以也要聽**
- **禮裝類型與效果篩選（`_atlas/equip-tags.ts`，2026-11-29）**：**類型籤**（常駐、活動卡池、活動配布、稜鏡兌換、紀念、羈絆、情人節、經驗卡）用 `basic_equip` 本來就有的 `flag` / `flags`（`equipKind`；有 27 張 `flag` 是 `unknown`、要看 `flags`），零額外下載；可複選、條件為任一符合，選擇記在 localStorage `fgo-planner:ce-kinds`（周回時通常固定排除羈絆、情人節）。另一排傷害相關效果籤（攻擊力、寶具威力、B/A/Q、特攻／威力、爆擊威力、必中／貫通），可複選、條件為全部都要有。來源是整包 `nice_equip.json`（台服 gzip 約 1MB、解開 17.7MB，比 `nice_servant` 小得多所以例外允許），**只在第一次點效果籤才下載**；`fetchEquipTags` 把 `cachedLoad` 的 fetch 換成「下載後立刻算標籤」，IndexedDB 只存 `{ id: 標籤[] }`（台服 946 張有標籤、約 24KB），不留原始資料。判斷只看禮裝技能直接掛給我方（`self` / `pt*`）的 buff，任何突破階段、含限活動關卡都算；觸發型（回合開始時再發動技能）不展開。**改判斷規則要把 `EQUIP_TAGS_VERSION` 加一**，否則舊快取不會失效
- **常用隊伍（`team-presets.ts` / `team-presets-modal.tsx`，2026-11-29）**：只存隊伍（6 格＋魔術禮裝），localStorage `fgo-planner:teams:v1`，上限 50 組，每個瀏覽器各一份；跨裝置靠每組的「分享連結」（`teamToPlanner` = 空白規劃＋隊伍）。讀回逐筆過 `parseSlots` / `parseMc`（和 `parsePlanner` 共用），壞掉、重複 id、空隊伍整筆丟。每次操作都**重讀再寫**（另一分頁可能改過），寫入失敗要提示。套用（`applyTeam`）只換 `slots` / `mc`，關卡、敵人、場地不動，回合計畫保留但用 `dropSlotRefs` 拿掉指到「套用後變空」格子的指令（和清空格子同一支）；目前隊伍已存成某一組才不問，否則 `confirm`。改名欄的 Esc 要 `nativeEvent.stopImmediatePropagation()`：**App Router 的 React root 掛在 document，和 `useDialog` 的 keydown 監聽同一節點，`stopPropagation` 擋不住**，對話框會整個關掉
- **隊伍格 index ≠ 引擎 party index**：隊伍 6 格（0..2 前排、3..5 後排），可以有空格，引擎只收已填的從者。UI 與存檔一律用格子 index，`runPlanner` 交給引擎前轉換、結果用 `partyToSlot` 轉回來
- **等級存 0 = 該從者 / 禮裝的最高等級**：picker 的索引資料沒有 `lvMax`，用 0 就不必先等完整資料
- **回合卡看「技能放完之後」的狀態（`TurnRun.afterSkills`，引擎 `previewSkills`）**：技能按鈕的冷卻、顯示的 NP、場上成員都以「這回合已排的技能全部放完、開寶具前」為準，不是回合開始。所以減冷卻（例：光之高揚斯卡婭 S1）當回合生效，被減到 0 的技能可以再按；也因此不另外檢查「這回合用過」——用過的技能本來就在冷卻。技能階段和亂數無關，只跑一次
- **我方目標可以預先指定**：點回合卡裡的從者頭像設為目標（UI 本地狀態，不進存檔），之後的單體技能直接套用；目標不在場上（被換下）時退回跳出選人。選人提示開著時點頭像也等於選擇
- **引擎不輸出文字**，警告是代碼 + 參數（`BattleWarning`），由 `warning-list.tsx` 翻譯。未支援的 func / buff / 目標一律發警告、不默默算錯；和寶具周回無關的（爆擊、暴擊星、防禦、生存）列在 `battle.ts` 的 `IGNORED_*` 安靜略過
- **擊殺機率**：200 種亂數（900～1099）各跑一次。同回合多發寶具視為同一亂數（近似；單發時是精確值）。下一回合沿用亂數 0.9（保底）的狀態
- **還是假設、要對遊戲實測的**：每 hit 傷害取整（前面各 hit 取整、最後一 hit 補餘數）、Arts chain +20% 的時機（寶具階段開始先扣光 NP 再給）、寶具連鎖 OC（第 2 發 +1、第 3 發 +2；`NiceConstant` 的 `NP_DOUBLE_BURST` 1000 / `NP_TRIPLE_BURST` 1500 用途不明）、**全體寶具的 `attackAfterFunction` 每個敵人各觸發一次**（依「有 `MainOnly` 版本」推測；有次數的會一發就扣好幾次）、**`damageNpIndividualSum` 的倍率 = 0 個時無特攻，否則 `Value2 + Correction × min(數量, ParamAddMaxCount)`**（參數意義由技能說明文字推得）、後排在**每發寶具之後**遞補、附加 5（`shortenSkillAfterUseSkill`）在技能效果結算後才縮短該技能冷卻，已達每技能上限（`ShortenMaxCountEachSkill`）的不扣 buff 次數。已確認：擊殺那一 hit 也算 overkill
- **觸發型 buff（2026-11-28 P3）**：buff 的 svals `Value` = 被觸發的 skill id、`Value2` = 等級，技能另外抓 `/nice/TW/skill/{id}`（`useFgoData` 從已載入的從者／禮裝／魔術禮裝收集 id，被觸發的技能本身也再收一次處理巢狀；抓不到的發 `triggerMissing` 警告、不中斷）。有模擬的：`attackBeforeFunction`、`attackAfterFunction`、`attackAfterFunctionMainOnly`、`selfturnendFunction`、`delayFunction`（到期時）、`entryFunction`（開場），清單在 `_engine/constants.ts` 的 `TRIGGER_BUFF_TYPES`。**`commandattack*` 的說明是「普通攻擊時」，寶具不會觸發**，和受擊／死亡類一起放在 `IGNORED_BUFFS` 安靜略過
- **場地／關卡特性（`fieldTraits`）**：Atlas 函式的 `funcquestTvals` = 「只在帶有其中**任一**特性的關卡生效」（Nemo 的條件是水邊或虛數空間，所以是任一）。**P3 之前沒處理，這些效果是永遠套用的** —— 活動限定禮裝的加成（例：萬華藍寶石 +100% 威力）、高文的陽光場地被動在任何關卡都算進去。現在手動模式用場地晶片選，匯入關卡時用台服關卡的 `individuality`（台服即使沒有敵人資料也有這個）
- **場地變化、buffRate、行動限制（2026-11-29，奧伯隆＋Archetype：Earth 回報）**：① `addFieldChangeToField`（Arc 寶具〔千年城〕）：svals `FieldIndividuality` 加進 `state.fieldChanges`，持續 `Turn` 回合（當回合算第 1 回合、回合結束 −1）、跨波保留，`ctx.field` = 關卡特性 ∪ 場地變化，變動時重算；假設是「加上」不是取代，`RemoveFieldBuffActorDeath` 不模擬。回合卡標題顯示剩幾回合。② buff `script.INDIVIDUALITIE`（例：Arc 被動「原初之一」**僅限千年城**的三色卡 +30%）→ `BuffSpec.selfIndiv`，持有者側（含場地）沒有該 trait 就不生效。**之前完全沒看 script，這類 buff 一直被當成永遠有效**；其他 script 條件（`INDIVIDUALITIE_COUNT_ABOVE` 等）仍未判斷。③ `buffRate`（奧伯隆 S3「寶具威力提升促進」）：`script.UpBuffRateBuffIndiv` → `BuffSpec.rateUp`，`actionValue` 裡同一持有者帶該 trait（3030 = buffNpDamageUp）的 buff 效果量 ×(1+Σ Value/1000)；真實資料驗證寶威 50% → 100%、傷害 ×1.333。④ `donotReplace` → Order Change 換上換下都擋（`swapBlocked`）；`donotAct` / `donotNoble` 的我方角色不能開寶具（`npBlocked`），技能照常（`donotAct` 仍在 `IGNORED_BUFFS`，只是不警告，判斷在 `resolveNpPhase`）。奧伯隆 S3 的目標回合結束會被觸發技能掛上永久睡眠＋`donotReplace`，所以之後的回合都開不了寶具
- **我方換人（2026-11-29，Order Change = `replaceMember`、目標 `ptselectOneSub`）**：`BattleState.field` 記場上各位置的 party index，`BattleSetup.frontline` = 開場在場上的人數（= 前排已填的格數；前排有空格時後排**不會**自動補上）。只有場上的人能放技能／開寶具（否則 `notOnField` 警告），`ptAll` / `ptOther` / `ptOne` 只看場上。換人指令帶 `swap: { out, in }`（UI 存格子 index、`runPlanner` 轉 party index），不合法發 `swapInvalid`。UI 的場上成員看 `afterSkills.field`，所以換上來的人同一回合就能按技能與寶具。規則：後排的被動與禮裝效果在**第一次上場**才套用（`UnitState.entered`，之後換下再上不重套）、`entryFunction` 每次上場都觸發、換下場的人**保留 buff**（以上兩條是使用者依遊戲經驗指定）；**在後排時冷卻與 buff 回合數凍結**（假設，待實測）。舊的 3 格存檔讀進來自動補成 6 格
- **敵方後排**：一波最多 6 隻，前 3 隻上場，死掉的格子在每發寶具後由後排依序遞補，下一發打得到；場上和後排都清空才算清場。遞補會重用格子 index，所以擊殺統計看 `EnemyState.uid`（波次 × 100 + 順序）
- **未支援**：普攻卡與爆擊、變身類從者（`svtChange`，畫面會標示）、強化前版本切換、受擊與死亡類觸發、台服未實裝的魔術禮裝（只用台服清單）。2026-11-28 用台服 426 名從者跑過 smoke test：0 錯誤
- **picker 的名稱是 `basic_servant` 的 `name`（靈基再臨前）**：有些從者再臨後改名，完整資料的名字不同（例：索引是「妖精騎士高文」、完整資料是「巴格斯特」），用再臨後的名字搜不到
- **頭像用 `atlas-img.tsx`（純 `<img>`）**，不走 `next/image` —— 外部 CDN 小圖不該讓 VPS 代做最佳化
- **localStorage 還原用 state 旗標，不要用 ref**（`fgo-planner.tsx` 的 `restored`）：ref 版本在讀檔那一輪 commit 就變 true，存檔 effect 會先把空白狀態寫回去；StrictMode（dev）重跑 effect 時第二次讀檔就讀到空白。roster / sedentary 還是 ref 版本，見「已知的技術債」
- 遊戲資料名稱（從者、技能、禮裝）三語系都顯示台服繁中，頁尾有註明；日服資料（未來活動、台服未實裝）是日文，Atlas 沒有它們的中文名；職階名用英文（`CLASS_LABEL`）

---

## 部署

流程細節見 `README.md`「部署」一節（進版控，是唯一可信來源）。動手時要記住：

- **push `master` = 直接上 production**（CI 的 `build` 與 `test` 並行、閘門在 `deploy: needs: [test, build]` —— **test 不過不會部署，但 image 仍會推上 Docker Hub**）
- **env 全部 runtime 注入**，image 不含任何設定值；build 階段不需要 env（fetch 失敗有 fallback + 10s timeout）
- 本目錄**沒有** `docker-compose.yml`；部署編排只有 monorepo 根 `deploy/docker-compose.yml` 一份。本地驗證 image 用 `docker run`（見 README「部署」）

---

## WS 架構

- 全站用 `libs/ws-context.tsx` 的 `WsProvider`（layout 注入），建立單一 WS 連線
- **admin 身分連線走一次性 ticket**：root layout 只傳 `hasSession` 布林（token 不進 RSC payload），client 連線前打同源 `POST /api/auth/ws-ticket`（server 端用 session cookie 向後端 `POST /ws/ticket` 換 30 秒一次性票），再以 `?ticket=` 連 WS；票是一次性的，**每次重連都換新票**，換票失敗退回匿名連線。JWT 不出現在 WS URL / access log
- 後端 `user_joined` / `user_left` 事件（含 `real_ip`/`user_name`）**只推給 admin 連線**，匿名訪客收不到（`user_name` 與 `GET /ws/connections` 的同名欄位 2026-09-29 前叫 `user_email`，內容一直是 admin 顯示名）
- 訊息格式：`{ type, data, game? }`（`libs/ws-context.tsx` 的 `WsMessage`；`game` 只有對戰遊戲用）。`types/ws.ts` 的 `WsEventType` 與後端 `structs/ws.rs` 的 `WsEvent` enum **一一對應**（新增事件兩邊同步加）；`WsNotifyEventType` 是「會彈 toast / 進通知列表」的子集（排除 `torrent_*`，那些只有後台 torrents 頁在看、每秒推一次）
- 訂閱用 `useWsContext()` 的 `subscribe(type, fn)` / `unsubscribe(type, fn)`（listener 第二參數拿到整則 `WsMessage`，含 `game` 欄供分流）；上行用 `send(type, data?, game?)`（連線未開時暫存，onopen flush；`game` 為對戰遊戲框架信封欄，一般 WS 訊息省略）
- `app/[locale]/(public)/dashboard/notifications/` — notification feed 頁（`components/ws/notification-feed.tsx`），訂閱所有 event type 即時顯示，入口在 header 會員下拉／dashboard。**原本另有一支無導航入口的 `/ws` 孤兒頁 render 同一個元件，且未被 `proxy.ts` 保護，已於 2026-07-31 刪除** —— 要再開 debug 頁記得同時加進 `memberPaths`
- 全站 toast 是 `components/ws/ws-toast.tsx`（掛在 `(public)/layout.tsx`，每個語系都會彈，文案走 `Ws` namespace，**不要寫死中文**）
- `app/admin/(main)/ws/` — 後台管理頁，查看線上連線 + 對指定連線送訊息
- `app/admin/(main)/transfer/` — **檔案直傳**（手機 ↔ PC，同一 admin 帳號的裝置互傳，權限 `ws:read`、功能開關 `file_transfer`）。WebRTC DataChannel 直連、**只用 STUN 不設 TURN**，打不通 15 秒後告知失敗；WS 只走 signaling（`transfer_*`，協定權威 monorepo 根 `protocol/transfer-wire.md`）。`useFileTransfer.ts` 是狀態機（一次一個傳輸，WebRTC 回呼一律讀 ref，handler 閉包活得比 render 久）、`transfer-model.ts` 放常數 / wire 型別 / 純函式（UA → 裝置名、`detectPath` 從 `getStats` 判斷區網或 STUN）、`transfer-panel.tsx` 是 UI。**WS 重連不影響進行中的傳輸**（DataChannel 與 WS 無關），只在 `onReconnect` 重送 `transfer_join`。接收端整份檔案暫存在記憶體（>1GB 接受前警告）；手機端用 `navigator.share({ files })` 存到相簿、PC 用下載連結；傳輸中拿 `navigator.wakeLock` 防螢幕休眠。`transfer_*` 不列入 `types/ws.ts` 的 `WsEventType`（點對點訊息，不該彈 toast）
- `app/[locale]/(public)/games/` — **對戰遊戲平台**（象棋 `chess`、西洋棋 `western_chess`、五子棋 `gomoku`、圍棋 `go`、暗棋 `banqi`），複用 /ws 端點。大廳/桌位/配對/計時/斷線全遊戲共用：`_shared/`（`useRoomBase` WS 訂閱/join_lobby/錯誤映射/重連/unmount 離場底座（三個 room hook 共用）、`useGameRoom` 房間狀態機、`GameFrame` 外框含 `extraControls`/`extraStatus` 槽、`Lobby`、`Clock`、`useBoardCursor` 鍵盤游標、`pointer` 座標換算、`sound`、`wire` 型別、`HowToPlay` 規則說明框、盤面素材 `BoardWood` / `XiangqiPiece` 與被吃殘影 `useRemovedPieces`（見下方「盤面質感」）、時鐘列陣營迷你棋子 `dots`）；各遊戲只寫 `XxxBoard`（盤面渲染 + 走步意圖）＋ `XxxGame`（接 useGameRoom）＋ `xxx-logic`（純資料模型）。

  **盤面質感（2026-10-09，五個盤面全部）**：
  - 木紋盤面走 `_shared/BoardWood.tsx`（`WoodDefs` 放 defs、`StoneDefs` 是圍棋／五子棋的黑白子漸層、`WoodSurface` 畫底：漸層 + `feTurbulence` 木紋 + 暗角 + 深色模式壓暗一層；gradient id 由 `useId` 產生）。棋子立體感靠 `radialGradient`，**陰影用漸層圓（`PieceShadow`）不用 `feDropShadow`** —— 圍棋滿盤 361 顆，每顆跑一次濾鏡太貴。象棋子造型（木面、內圈刻線、楷書字，暗棋蓋著的子用深色木背面）在 `_shared/XiangqiPiece.tsx`，象棋與暗棋共用。動畫 class 在 `globals.css`（`piece-drop` 落子、`piece-slide` 走子滑動吃 `--dx/--dy`、`piece-capture` 被吃淡出、`piece-flip` 暗棋翻子），`prefers-reduced-motion` 下關閉。被吃殘影由 `_shared/useRemovedPieces.ts` 比對前後盤面（render 中調整 state，不用 effect）。暗棋翻子時舊的背面也會被 `useRemovedPieces` 當成移除、在翻開的子底下淡掉（刻意的）。只有 `lastMove` 那顆播動畫，所以中途進場／重連不會整盤一起動；象棋拖曳放下的那步不播滑動（子已在目標格），落點子的 key 帶 side，被回吃時才會換元素重播
  - **西洋棋棋子是 SVG 圖形（`western-chess/WcPiece.tsx`，Cburnett 棋子組、BSD 授權，版權宣告在檔頭），不要改回 Unicode 字元**：♛ ♟ 在 Windows 會被彩色 emoji 字型接手、`fill` 失效，白后白兵永遠是黑的（2026-10-09 線上實際發生）。`glyph()` 只剩 aria-label 在用。格色／標示沿用 Lichess 慣例（最後一手黃綠、選中與合法步深綠、將軍是王底下紅色光暈）；座標字畫在木框上
  **2026-08-24 這一輪補的（五個盤面共用，改盤面前先讀）**：
  - **鍵盤與螢幕閱讀器**：`_shared/useBoardCursor.ts` 提供 roving tabindex（整個盤面只有一個 tab 停留點＝游標所在格，方向鍵移動、Enter/Space 落子），命中層元素帶 `role="button"` + `aria-label`（座標＋棋子字面／`●○`／`?`／`×`，語言中立所以不進 i18n），svg 是 `role="group" aria-label={t('title')}`。方向鍵走**視覺方向**（`flipped` 由我方顏色決定）。⚠️ **命中層必須每格都渲染，包含已有子/已佔用的格** —— 那同時是游標的落腳處，跳過的話方向鍵移過去 focus 不到，游標與焦點分家後之後的方向鍵全失效（落子本身由 `play()` / `activate()` 自己擋）。**游標起點**（`initial`，2026-12-06）：象棋／西洋棋是自己的帥／王、五子棋／圍棋是天元、暗棋 [0,0] —— 以前一律 [0,0]，黑方的 [0,0] 在對手那一角，第一下方向鍵就撞邊。**焦點框**：`globals.css` 的 `svg [tabindex]:focus-visible` 是 3px 近黑框（全站那條 2px `primary-500` 落在木紋上看不見）。五子棋／圍棋的格子名稱與盤邊刻度共用 `_shared/GridCoords.tsx`（欄字母跳過 I、列數字由下往上），西洋棋的棋子名稱用 `wc-logic.ts` 的 `pieceName`（白方空心 ♔，否則白王念成黑王）。
  - **合法步提示**：`room.hints`（server 推的 `hints` 訊息，見 `backend/ARCHITECTURE.md`「對戰遊戲框架」與 `protocol/games-wire.md`「目前狀態」）。象棋／西洋棋／暗棋畫選中子的合法目標（空格小圓點、可吃子畫圈），圍棋畫禁著點紅叉並在前端先擋（**判定仍在 server**），五子棋沒有。前端**不自己算規則**這條沒有變 —— 提示是 server 給的資料。
  - **拖曳落子**：滑鼠／觸控筆按下己方子進拖曳（`_shared/pointer.ts` 的 `toViewBox` 把 clientX/Y 換回 viewBox 座標，各盤面自己寫 `unproject`），放開處落子，過程中畫跟著指標的子與落點框。**觸控不進拖曳**（手指按住會與頁面捲動打架），觸控維持點選→點目標。
  - **觸控二次確認**：圍棋／五子棋的落子與暗棋的**翻子**在觸控裝置上先畫半透明預覽 + 琥珀色提示環，再點同一點才送出（`isTouchPointer` 看 `pointerType`，接滑鼠的二合一裝置不受影響）。理由：手指命中面積比格子大，而這幾個動作不可撤回。
  - **時鐘**：`_shared/Clock.tsx` 改吃 `baseMs` + `baseAt`（收到 server 時鐘的本地時間），每 tick 用 `Date.now()` **重算**而非累減 —— 背景分頁的 timer 被節流到 ≥1 秒，累減會把少扣的時間永久留在畫面上。重設也不再靠父層 `key` 重新掛載。⚠️ 計算放在 effect 裡：render 期呼叫 `Date.now()` 會被 `react-hooks/purity` 判為不純（`useGameRoom` 的 WS handler 同理，包了一層模組層 `nowMs()`）。
  - **走步被拒有話說**：`room.moveError`（i18n key）顯示在狀態列（`aria-live="polite"`），4 秒後自動消失。server 早就回 `illegal_move.reason`，原本前端只抖一下丟掉。reason → key 走 `useGameRoom` 的 `ILLEGAL_KEYS` 白名單（同 `KNOWN_ERR` 的理由：引擎新增 reason code 不該在畫面上變成 next-intl 缺 key 訊息），文案在 `GameLobby.illegal_*` / `illegalGeneric`。
  - **pending 有逾時**：送出 move 後 6 秒沒有任何回覆就解鎖盤面並提示 `moveTimeout`。原本封包掉了就永久停在 `pending=true`，盤面鎖死且畫面沒有任何說明，只能重整。
  - **結束畫面**：勝負／原因之外加了手數（`room.moveCount`）、耗時（`room.durationMs`）與最後幾手（`room.moveLog`：`useGameRoom` 收各遊戲 `formatMove` 回傳的短記譜，保留最後 6 手），由 `GameFrame` 渲染，文案 key 是 `movesCount` / `duration` / `lastMoves`。**記譜**（2026-12-06，以前五種都是 `5,4→5,5` 這種座標、盤面又沒刻度）：象棋＝傳統記法（`chess-logic.ts` 的 `xiangqiNotation`：炮二平五、馬８進７、同路前／後，有測試）、暗棋＝`車↑`／`炮×馬`／`翻帥`（`banqiMoveNote`）、五子棋／圍棋＝`H8`（盤邊同時補了刻度，`MARGIN` 加寬避免邊線上的子蓋住字）、西洋棋原本就是 `e2→e4`。象棋／暗棋要知道「走的是哪顆子」，`formatMove` 在 `onMoveMade` **之前**呼叫，所以讀 `boardRef` 拿到的是走子前的局面 —— ⚠️ `boardRef` 必須在 `onMoveMade` 裡**同步**更新，不能用 effect 跟著 render 更新（兩手在 render 前連續到達時，第二手會拿到舊局面）。
  - 新增的共用檔：`_shared/pointer.ts`（座標換算 + 觸控判定）、`_shared/useBoardCursor.ts`（鍵盤游標）。新增 2 人對戰遊戲＝這三檔 + page + i18n namespace + `libs/site-nav.ts` GAMES 一行（header 下拉與 `/games` index 頁共用，另補 `GamesHub.items` 描述）+ `GameId` union。信封 `{ game, type, data }`，`game` 必填、上行帶下行過濾。server 權威裁判，前端不複刻規則（含合法步提示），收 `move_made` 才更新盤面。**協定看 monorepo 根 `protocol/games-wire.md`（唯一準，進版控，含各遊戲差異）；象棋棋規以後端引擎為準**
- `app/[locale]/(public)/games/avalon/` — **阿瓦隆**（5–10 人社交推理），**不走 `_shared` 2 人框架**（無大廳/桌位/Fischer），但底層機械邏輯共用 `_shared/useRoomBase`。自成一套：`useAvalonRoom`（N 人房狀態機 + 私有角色 + 階段機 team_building/team_vote/quest/assassinate）、`AvalonLobby`/`AvalonRoom`/`AvalonPlay`/`AvalonChat`。**對局畫面（2026-10-09）**：`AvalonTable` 圓桌（自己固定在正下方；隊長挑隊員、刺客挑目標都直接點座位；投票牌在 `vote_result` 時同時翻開；桌面中央是任務軌 + 否決軌，第 4 輪 ×2 標記吃 `role_assigned.fails_required`，**規則仍以後端為準、前端只顯示**）、`AvalonRoleCard`（開局 `RoleIntro` 翻牌揭示；對局中 `RolePeek` 平常蓋著、按住才看，避免面對面玩被瞄到）、`AvalonQuestReveal`（任務卡逐張翻開；server 只給失敗張數，卡片順序用輪次做確定性打散，純演出）、`AvalonGameOver`（依自己陣營播勝／負音效）。`useActionAlert`（2026-10-15 移到 `_shared/`，farm 共用，第三參數是閃爍標題前綴）：輪到自己組隊／投票／出牌／刺殺時響一聲 + 震動，分頁在背景時標題閃爍。事件音效（投票揭曉、刺殺階段、聊天）在 `useAvalonRoom` 的 handler 裡播，**不要放進 setState updater**（StrictMode 會呼叫兩次）。身分提示（`knownHint`）在房間開了莫德雷時對梅林、開了奧伯倫時對其他壞人註明「X 不在名單內」（`Avalon.knownExcept`，2026-12-06）—— 名單少一人是規則，不講會以為是 bug。⚠️**私有角色（`role_assigned`）只存本地、絕不外送/不渲染給他人**；切頁送 `leave_room`。協定看 `protocol/games-wire.md`「三、阿瓦隆」
  - **2026-12-06 實際對局巡檢**（本機 5 / 7 人多分身打完整局）：① **特殊角色有人數門檻**：壞人名額 5–6 人只有 2 個（已被刺客＋莫甘娜佔滿），所以勾莫德雷或奧伯倫任一個要 7 人、兩個都勾要 10 人；後端只在開局時回 `too_many_special_evil`，`room_update.can_start` 只看 5–10 人 → 以前房主按開始毫無反應。現在 `avalon-types.ts` 的 `minPlayersFor()` 鏡射 `roles.rs` 規則（有單元測試對照），大廳勾選時提示、房內人數不足鎖開始鈕；**改 `roles.rs` 的 `good_evil` / `build_roles` 要一起改這支**。② 房間與對局畫面以前**不顯示 notice**（只有大廳有），任何 error 都變成按了沒反應 → 三個畫面共用 `_shared/GameNotice`（farm 房間同）。③ 手機版角色卡與行動區一律並排（疊起來時卡片佔掉整個寬、行動鈕被擠出畫面）。④ 連續否決 4 次時行動區明講「再否決壞人直接獲勝」（否決軌只有桌上幾顆點）
- `app/[locale]/(public)/games/farm/` — **農場經營**（2–4 人 worker-placement，完全資訊）。同 avalon 的 N 人房模型（`useFarmRoom`/`FarmLobby`/`FarmRoom`/`FarmPlay`）；**每動作後 server 廣播完整 `state`，前端整盤重繪**（無私有狀態、無 delta）。盤面抽象（phase-1 無逐格座標，前端畫的 5×3 格只是示意，見下方 `FarmBoard`）。複合動作 `sow`/`build_rooms`/`fences` 走對話框 + 步進器（見下方 `FarmActionBoard`）。`state`/`room_update` 逐人帶 `your_seat`（判輪到我 `current_player===your_seat`、推 host `your_seat===host_seat`）。協定看 `protocol/games-wire.md`「四、農場經營」。2026-10-15 UI 重做：
  - **暱稱記住**（2026-12-06，avalon 共用）：`_shared/nickname.ts` 存 `localStorage['games:nickname']`，建房 / 加入時寫入；大廳在 SSR 與 hydration 時都是「連線中」畫面、輸入框要等 `room_list` 才渲染，所以在 `useState` lazy initializer 讀不會 hydration mismatch。以前回大廳（元件重掛）每局都要重打
  - **結算名次同分同名**（2026-12-06）：結算表的名次＝「分數比我高的人數 + 1」，與語音念的 rank 同算法（以前用排序後的列表序號，同分會一個第 1 一個第 2，跟語音對不上）
  - **檔案分工**：`FarmPlay`（組裝 + 語音/提醒 effect）、`FarmStatus`（sticky 現況橫幅：輪到誰、14 輪進度、收穫糧食預估、語音字幕 + 再聽一次、**對局中的 error notice** —— 之前只有大廳顯示，按了失敗毫無反應）、`FarmActionBoard`（18 格分 5 組，顯示被誰佔 / 未開放 / 我做不了的原因；複合動作走 `Modal` + 步進器 + 即時花費）、`FarmBoard`（`PlayerPanel` + 5×3 抽象格：依「房→田→牧場→散畜舍→空地」順序填，**不是真座標**）、`FarmLog`、`farm-ui.ts`（圖示/分組/座位色）
  - **`farm-rules.ts` 是前端鏡射的規則數字**（花費、收穫餵食估算、「確定做不了」的判斷），只用來預覽與提早擋按鈕，最終仍以 server 為準；**改後端 `engine.rs` 的花費 / 煮食 / 收穫規則要一起改這支**
  - **行動紀錄與語音事件由前端推得**：`useFarmRoom` 的 `state` handler 比對前後兩則 state 產生 `FarmEvent`（`action` 讀 server 的 `last_action`、`harvest` 看換輪前是否收穫輪並算 `begging` 增量、`round`）。每則 state 有序號 `stateSeq`，同一則推出的事件 seq 相同；語音只念 `seq === stateSeq` 那批
  - **語音導覽**：`narration.ts` 組台詞（純函式：最新事件 + 輪到誰；輪到自己且本輪末收穫時報糧食狀況；**只講狀態不給策略建議**；自己剛做的不念）。`useFarmVoice` 走 `libs/speech.ts`（vocab 發音同一支），語系用 `Farm.speechLang`；自動念可關（`localStorage.farm_voice_off`），「再聽一次」關掉自動念也能用；第一次點擊呼叫 `unlockSpeech()` 解 iOS 自動念的鎖
  - 頁面改由 body 捲動（拿掉原本的 `h-[calc(100svh-120px)] overflow-y-auto` 內捲區），橫幅 `sticky top-12.5` 貼在 header 下
  - **拿資源飛行動畫**（`useFlyingResources`）：每則新 state 依 `last_action` 把取得物沿弧線從行動格飛到該玩家的資源格 / 農場格 / 工人列，落地彈一下浮 `+N`；自己與別人的動作都播。純 DOM（Web Animations API、元素掛 `document.body`），不經 React state。起終點靠 data 屬性 `data-farm-action` / `data-farm-res="<seat>:<res>"` / `data-farm-grid` / `data-farm-workers` 找 —— **改 `PlayerPanel` / `ActionCard` 結構時別把這些屬性弄掉**，動畫會靜默消失（找不到元素就不播）。行動→落點對照在 `farm-ui.ts` 的 `ACTION_GAIN`。自己的資源有兩份落點（面板 + 手機版橫幅 `lg:hidden` 那排），挑當下在視窗內的；`prefers-reduced-motion` 或起終點不在畫面內 → 不飛只彈數字
  - **斷線重連（avalon 同）**：協定不支援對局重連（server 端任一人斷線即中止），前端 WS 自動重連後 `onReconnectReset` 會回大廳；若原本在房內 / 對局中，先設 notice `closed_disconnected` 明講原因（2026-10-16 之前是無聲跳回大廳）。注意 client 端先察覺斷線時，server 要等 pong 逾時（最長約 90 秒）才清房，期間大廳仍會看到該房「進行中」

---

## 已知的技術債（2026-07-31 全前端盤點，刻意未做）

盤過 82 個 components / 71 個 page / 23 個 api 檔的結果（**2026-10-06 重數：components 52 檔、page 57、api 22**；2026-09-11 移除記帳／發票／樂透後是 51 / 56 / 21。對不上不代表這些項目消失，各條下方的計數才是現值）。下列都**已確認存在、有具體落點**，不必再重新調查：

### 跨模組可抽共用
- **`libs/fetchApi.ts` 與 `libs/createAuthRequest.ts` 的核心該合併**。剩下三個關鍵分歧：timeout（10s vs 30s）、空 body（`res.json()` 直接 throw vs `text()` 後回 null）、401 處理（2026-09-29 起只有 401 導登入頁，403 照一般錯誤丟出）。**錯誤物件那一項已在 2026-08-07 收斂** —— 兩邊都附 `status` / `errorData`（見上方「錯誤形狀」），`contact/actions.ts` 也已改用 `apiErrorStatus(e)`，不再字串比對 `429`。`adminRequest` / `memberRequest` 本身已是 `createAuthRequest` 的薄組態，重複早就消除了。
- **`err as Error & { status?: number; errorData?: {...} }` 這種 inline cast 還剩 4 處**（`admin/login/page.tsx` ×3、`api/torrents.ts` 1，2026-09-29 重數；2026-08-26 ~ 09-25 是 7）。**型別與 helper 已經有了** —— `libs/api-error.ts` 匯出 `ApiError` / `apiErrorStatus` / `apiErrorMessage` / `toActionFailure`；`api/torrents.ts` 的 `toErrorResult` 與 `toActionFailure` 幾乎同形，可直接換掉。
- ~~**沒有 `cn()`，`inputClass` 在 15 個檔案各自宣告**~~（2026-08-30 收斂：`libs/cn.ts` + `libs/input-styles.ts` 的 `ADMIN_INPUT` / `ADMIN_FILTER_INPUT` / `PUBLIC_INPUT` 吃掉 14 份，用法見「樣式慣例」。剩下的 `contact/contact-form.tsx` 是列明例外 —— 表單不在卡片上，底色跟頁面漸層走）。
- **缺 `libs/format-number.ts` 與公開端的日期 formatter**：金額格式化散 5 處、`Intl.DateTimeFormat(locale, {... Asia/Taipei})` 逐字重複 3 份、「今天（台北）」2 份。（~~bytes 格式化 3 份~~ 已收斂進 `libs/format-bytes.ts`，torrents 的 3 個消費點與圖片管理的 `image-grid` / `image-manager` 都 import 它。）admin 側已有 `libs/admin-datetime.ts` 當範本（但 metrics 那 4 處仍繞過它自建 formatter）。
- ~~`{ data: T[]; total: number }` 重複定義~~（2026-08-03：`types/pagination.ts` 的 `PaginatedResponse<T>` 收斂了全部 7 份 inline 定義；resource 專屬名稱如 `TorrentPaginatedResponse` 保留為 type alias，消費端不必改）。另有 4 個後端契約型別（`PublicSettings` / `RosterResponse` / `TorrentActionResult` / `TorrentLinksResult`）住在 `api/` 而非 `types/`。
- **avalon 與 farm 之間約 150–170 行可抽「N 人房」層**：`AvalonLobby`(112) ↔ `FarmLobby`(89) 的 diff 有 4 個 hunk 純粹是排版差異，實質差異只有 avalon 多兩個 checkbox；玩家列表區塊（`grid grid-cols-2` + `Crown` host 標記 + className）逐字相同。另 avalon/farm 的 `avalon-types.ts` / `farm-types.ts` 各自定義了 7 個逐字相同的 room 型別（`RoomSummary` / `PlayerInfo` / `RoomListData` …），`_shared/wire.ts` 已存在卻沒收進去（`ErrorData` 甚至是第 3 份）。
- **`api/stocks.ts` 不存在**：stocks 的 4 個純讀取函式住在 `app/admin/(main)/stocks/actions.ts`；`settings` 的 admin 讀取也在 `settings/actions.ts`。這是「一資源一檔」的最後破口。
- **`api/settings.ts` 用 `next: { revalidate: 60 }` 但不標 tag**，卻在註解宣稱靠 `updateSiteTheme` 的 `revalidatePath('/', 'layout')` 立即失效 —— 這條依賴很脆弱，改 `tags:['settings']` + `updateTag('settings')` 才與 blogs 一致。另 `stocks/actions.ts` 的 `revalidatePath("/")` 範圍過大（刷整站首頁去更新後台清單）。

### 拆檔
- ~~三支大檔~~（2026-09-25 拆完，檔案都 colocate 在原 route 目錄；狀態全留在原本的主元件，子元件只收 props，JSX 逐字搬移）：
  - `vocab/vocab-client.tsx`（1149 → 493 行）：`model.ts`（型別 + `hasLives` / `hasTimer`）、`ui.tsx`（共用小元件 + `T` 型別）、`play-cards.tsx`（作答中）、`result-cards.tsx`（結算）、`leaderboard-card.tsx`、`mistake-book.tsx`
  - `tools/roster/page.tsx`（576 → 237）：`settings.ts`（localStorage 設定讀寫 + `clampNumber` / `digitsOnly`，純函式）、`roster-form.tsx`（參數表單）、`roster-result.tsx`（結果區）；子元件各自 `useTranslations("Roster")`，不經 props 傳 `t`
  - `admin/(main)/logs/logs-client.tsx`（515 → 275）：`log-groups.ts`（`groupConsecutive` / `sortedFields`，純函式）、`log-row.tsx`（一列 + 展開面板）、`trace-drawer.tsx`（軌跡抽屜；`useDialog` 仍在主元件，ref 以 prop 傳入，焦點還原行為不變）
- 拆完後除 `vocab-client.tsx` 本身外，最大的是 `admin/(main)/vocab/vocab-admin-client.tsx`（356）與 `components/header.tsx`（342），都還在單一關注點內，未動。

### UI 一致性
- ~~**主色按鈕的白字對比度**~~（2026-12-04：白字底色全改 `primary-700`、hover `primary-800`，規則見「樣式慣例」的「主色實心底」）
- ~~**admin 表格外框分裂**~~（2026-08-17：手刻 wrapper 已歸零）、~~**卡片底色打架**~~（2026-08-30：`bg-white dark:bg-neutral-800` 的 29 處卡片全改成 `-900`，對齊 `AdminTableContainer`；admin-only 但住在 `components/blogs` / `components/images` 的 3 支 modal 也隨 `<Modal surface="admin">` 一起改過來）。**後台卡片底色現在只有一個值：`bg-white dark:bg-neutral-900`。** 沒被改的 `dark:bg-neutral-800` 是別的角色，別順手一起改：表頭 `bg-neutral-100 dark:bg-neutral-800`（11 處，要比卡片淺一階才看得出表頭）、篩選列底 `bg-neutral-50 dark:bg-neutral-800/50`（6 處）、停用狀態的 chip、sidebar 的半透明底。
- ~~**15 處手寫 `fixed inset-0` modal 殼**，`useDialog` 只有 8 個檔案在用~~（2026-08-30：`components/modal.tsx` 收掉 9 個置中彈窗，**其中 4 個原本完全沒有 focus trap／背景捲動鎖／Esc**（`HowToPlay`、`stock-history-table`、vocab 編輯框等）。用法與「為什麼不收抽屜類」見「樣式慣例」）。`fixed inset-0` 現在剩 7 個檔案 / 8 處：`components/modal.tsx` 自己一處，其餘是刻意不收的非置中浮層（抽屜／header 手機選單／命令面板／遊戲結局遮罩）。
- **admin 11 個 `loading.tsx` 沒用 `components/loading/*`**（2026-09-05 重數；2026-09-04 移除收盤價查詢頁後由 12 降為 11），其中 4 個 stocks 的內容幾乎相同、3 個（`games` / `ws` / `members/[id]`）手抄了 `table-skeleton.tsx` 的 `<table className="w-full border-collapse …">`（＝**後台**僅剩的手寫 `<table>`；前台另有 3 支 `portfolio/stock-history-table.tsx`、`tools/roster/roster-table.tsx`、`roster-stats.tsx`，那是**列明例外** —— `components/admin/table.tsx` 是後台專用的視覺規格，前台套上去反而不一致）。
- **`games/page.tsx` 與 `tools/page.tsx` 完全同構**（diff 只有 8 處、每處一行：`GAMES`↔`TOOLS`、namespace、路徑），可抽 `<NavHubPage>`。
- ~~**後台破壞性確認用原生 `confirm()`**~~（2026-12-06 後台 D 區巡檢把最後一處 torrents 換掉，**後台已歸零**；歷程：2026-10-06 是 5 處，messages 2026-11-23、blog-comments 2026-12-04、users / passkeys / 角色刪除 2026-12-05 —— 角色刪除以前連確認都沒有）。`<ConfirmDialog>` 有 blogs 清單、`tag-manager`、messages、blog-comments、users、passkeys、roles、torrents 八個後台消費點＋前台 FGO 分享確認，理由見該元件檔頭（停用原生對話框時 `confirm()` 直接回 `false`，按刪除完全沒反應）。前台 FGO 規劃器的 5 處 `window.confirm` 2026-12-06 也換掉了（分享覆蓋用確認框，重設與常用隊伍覆蓋／刪除／套用改按兩次），**全站 `window.confirm` 歸零**。
- `useFilterUrl` 只有 5 個消費點（logs / audit_logs / gov_tenders / vocab / blogs），但 `messages-client` / `blog-comments-client` / `metrics-audit-panel` 也有 filter 卻沒同步 URL（覆蓋不足，非重複）。
- **roster 與 sedentary 的 localStorage 還原用 ref 旗標**（`roster/page.tsx`、`timers/sedentary-card.tsx` 的 `loaded = useRef(false)`，2026-11-28 做 FGO 規劃器時發現）：讀檔那一輪 commit 裡 ref 已是 true，存檔 effect 先把預設值寫回 localStorage。production 下緊接著的 re-render 會再寫回正確值，所以使用者看不出來；**dev 的 StrictMode 重跑 effect 時，第二次讀檔讀到的是剛被覆寫的預設值，重新整理就掉存檔**。改法照 `tools/fgo/fgo-planner.tsx`：旗標改成 `useState`，讀檔 effect 結尾 `setRestored(true)`、存檔 effect 依賴它。
- ~~`admin/` 29 個 page **完全沒有 error boundary**~~（2026-12-06 補上，見「錯誤頁」）。
- **`(public)/loading.tsx` 是裸的 `Loader2` spinner，不是骨架**（2026-08-30）。它是整個前台的 fallback ——沒有自帶 `loading.tsx` 的頁全吃它，等於違反「前台資料頁一律用 `PublicPageSkeleton`」那條自家規則。`blogs/` 那 3 支自訂骨架則是**列明例外**（檔頭有註解：要對齊 blog 卡片／文章版面，`list`/`cards`/`form` 三種 variant 都套不上），別把它們一起改掉。
- `vocab` 與 `vocab-ja` 的 page **重複已收斂**（2026-08-21）：資料抓取集中在 `vocab/load.ts` 的 `loadVocabPage(language)`，兩支 page 各剩約 20 行（只差 `language` 與 JMdict 標註）。仍有的是 `vocab-ja` 跨目錄 import `../vocab/{vocab-client,load}` —— 要徹底解掉得做成 `vocab/[lang]/page.tsx`，但兩頁路徑已對外（含 sitemap / site-nav），改動範圍遠大於剩下的重複量。

### 未採用 Cache Components / Partial Prefetching（2026-10-20 評估，刻意延後）
Next 16.3 的 Partial Prefetching、16.4 的 `navigation()` / `'use cache: private'` / `instant()`（`@next/playwright`）都**要先開 `cacheComponents: true` + `partialPrefetching: true`**；16.4 起 `create-next-app` 預設就開，官方主推這條路，遲早要遷。評估當下不做的理由是流量小、單機自架、1G RAM，回頭看到 skeleton 也不是痛點（已有 39 個 `loading.tsx`，預設 prefetch 抓到 loading 邊界就夠快）。真要遷時的阻礙，依處理順序：
1. **root layout 讀 `cookies()`**（`app/layout.tsx`）：`<html>` 的 `dark` class、`hasSession` 都靠它。cacheComponents 下在 `<Suspense>` 外讀未快取資料會 build 失敗，而 `<html>` 包不進 Suspense —— 深淺色得改成 client 端讀 cookie（head inline script 已有 `followSystem` 的先例），`hasSession` 下放到 Suspense 內的 client 元件。
2. **`(public)/layout.tsx` 也讀 `cookies()`**（member JWT 驗證 + 深淺色），同樣要拆進 Suspense。
3. **next-intl 的 `getLocale()`** 讀 request，要改走 `params.locale` + `setRequestLocale`，牽動全部頁面。
4. **自架的 `'use cache: remote'` 預設存 Node 記憶體**（沒設 `cacheHandlers.remote` 時），VPS 有 OOM 前科，要先決定上限或改接 Redis。
5. 沒有 Playwright，`instant()` 防退化測試要從零建。

遷完後的落點：先試 `blogs`（已用 `next: { tags }` + `updateTag`，換成 `'use cache'` + `cacheTag` 幾乎一對一），清單 → 文章頁用「hover / focus / touch 才把 `prefetch` 切成 `true`」避免整片預抓；member 頁（food-log、portfolio）用 `'use cache: private'` 讓上一頁不重抓。參考：Next.js blog「Improving navigation experience in v0 with Next.js 16.4」（2026-10-16）。

### 已查證「不是問題」，別再動
- **avalon 的 `iAmHost` 用本地 `useState` 是正確的**，不是偷懶。後端 `games/common/room.rs` 依 `K::SEAT_IN_ROOM_UPDATE` 決定要不要逐人注入 `your_seat`，farm 設 `true`、avalon 吃預設 `false`；avalon 的 seat 從私有 `role_assigned` 拿，開局前只需要 host 旗標。而且 `room.rs` 的 `leave_room` 是 **host 離開＝解散房間**（`host_left`），所以「重整後回到房內但看不到開始按鈕」的情境不存在 —— 重整後根本沒有房可以回。farm 需要 `your_seat` 是因為它要判 `myTurn`（`current_player === mySeat`）且沒有私有訊息可夾帶。**兩邊的差異是設計，不是疏漏。**
- i18n 三語系（zh-TW / ja / en）key 完全同步（**1186 / 1186 / 1186，42 個 namespace**，2026-12-06 對戰記譜與阿瓦隆身分提示：`Banqi.flipNote` / `Avalon.knownExcept` +2；同日阿瓦隆／農場實際對局巡檢：`Avalon.optNeedPlayers` / `lastRejectWarning` +2、`needMorePlayers` 改吃人數參數、`Farm.feed_short` 改寫成「照目前存量」；同日 FGO 規劃器原生 confirm 換掉：移除 `resetConfirm` / `teamOverwriteConfirm` / `teamDeleteConfirm` / `teamApplyConfirm`，新增 `resetArmed` / `shareTitle` / `shareReplace` / `shareKeep` / `team{Overwrite,Delete,Apply}Armed` / `teamApplyUnsaved`（+4）；2026-12-04 遊戲對局巡檢：`GameLobby.playAgain` 換成 `backToLobby`、新增 `resignConfirm`（+1）；2026-12-03 會員頁巡檢：飲食紀錄 `FoodLog.confirmDelete` 換成 `deleteConfirm`（±0）、作品集 `Portfolio.sharesCount` / `currentPriceValue` / `stockCodePlaceholder` / `deleteConfirm` 新增並移除 `confirmDelete` / `currentPrice`（+2）、通知頁說明 `Ws.waitingHint` +1；2026-12-02 遊戲區巡檢：阿瓦隆特殊角色說明 `Avalon.optRolesLabel` / `optMordredHint` / `optOberonHint` +3；單字區巡檢：主動結束 `Vocab.quit` / `quitConfirm`、觸控版繼續提示 `continueHintTouch` +3；2026-12-01 工具區巡檢：鬧鐘時／分分開命名 `Alarm.hourLabel` / `minuteLabel`、頁尾 GitHub 連結 `Footer.github` +3；同日文章列表卡片只顯示日期、移除沒人用的 `BlogListCard.created` −1；2026-11-30 前台 UX 巡檢：手機選單主題標籤 `Header.theme`、文章頁更新日 `BlogArticle.updated` +2；2026-11-29 FGO 規劃器禮裝類型與效果篩選 `FgoPlanner.ceKind.*` / `ceTag.*` / `ceTagHint` +17；同日 FGO 規劃器場地變化與行動限制 `FgoPlanner.fieldChangeLeft` / `warn.swapBlocked` / `warn.npBlocked` +3；同日 FGO 規劃器常用隊伍 `FgoPlanner.team*` +18；同日 FGO 規劃器預先指定我方目標 `FgoPlanner.allyTargetHint` +1；同日 FGO 規劃器換人（後排、Order Change）`FgoPlanner` +8；同日 FGO 規劃器補附加 5 `FgoPlanner.appendCd` +1；同日 FGO 規劃器日服資料（未來活動、台服未實裝）`FgoPlanner` +8；2026-11-28 FGO 規劃器 P3（場地、後排、觸發）`FgoPlanner` +13（新增 14、移除 `warn.waveOverflow`）；同日 P2（關卡匯入、分享連結）`FgoPlanner` +18；同日 P1 加 `FgoPlanner`（94 個）＋ `Header.toolFgo` ＋ `ToolsHub.items.fgo` 共 +96 / +1 namespace；同日稍早加 `Common.slow`（`PublicPendingButton` 的慢網路文案）+1；2026-11-26 移除後端不會送出的阿瓦隆 `reason_good_three_quests` −1；2026-11-10 zh-CN 換成 ja 後是 981 / 40（重數不變）；2026-10-18 計時工具加久坐提醒 `Sedentary` +15；2026-10-17 農場 UI 重做、飲食統計頁、移除越南大戰後是 966 / 39；2026-10-10 單字闖關特效與阿瓦隆對局畫面後是 902 / 39；2026-10-04 加飲食紀錄後是 875 / 39；2026-09-13 首頁補「最新文章」後是 822 / 38；2026-09-11 移除記帳／發票／樂透後是 819 / 38；2026-09-09 是 1050 / 42、2026-08-30 是 1045 / 42、2026-08-26 是 1027 / 42、2026-08-17 是 883 / 40、2026-07-31 是 865 / 39），namespace 與 code 中的用量雙向吻合，沒有孤兒 namespace。**靜態掃描會誤報約 152 個「沒人用」的 key，那些是 30 處動態組 key（`t(\`items.${key}\`)` 之類）**，刪之前務必逐一確認。
- `types/` 的 barrel 是 100% 遵守的（`from '@/types/xxx'` 零命中）。
- `api/` 22 檔全部有 `"use server"`、全部 named exports；手寫 `fetch(` 只有 `api/github.ts` 一支，那是刻意的（打 GitHub 公開 API，套不上 `fetchApi`，理由見上方「API 請求分層」）。
- `usePagedList` 的 9 個消費點用法一致（2026-09-11 重數，移除記帳／發票／樂透前是 12），沒有頁面自己手刻「載入更多」。
- `next/image` 慣例乾淨：原生 `<img>` 全部帶 eslint-disable 且全部是列明例外（blob 預覽 / 外部 avatar）。**會員頭像一律用 `components/member-avatar.tsx`**（2026-12-06 收斂 5 處：留言區、會員首頁、個人資料、單字排行榜、後台會員詳情）：帶 `referrerPolicy="no-referrer"`（Google 頭像帶 Referer 可能 403）、失敗換呼叫端給的 `fallback`，並在掛載時補判 hydration 前就失敗的圖（server component 頁面的 `<img>` 在 onError 掛上前就可能失敗）。以前只有排行榜有破圖備援，留言區的失效頭像直接破圖。
- `gray` / `slate` / `zinc` / `indigo` 全庫 0 命中。
- **`useAlarm` 與 `useTimer` 的倒數狀態機早就抽好了** —— `hooks/useCountdownCore.ts`（對齊秒邊界的 tick、剩餘秒數、到點轉響鈴、暫停／清除），兩支都用它。舊版技術債清單曾把它列成「可抽 `useCountdownTo`」，那條在 2026-08-30 確認過期並刪除，別再提案。
- **`components/loading/*` 的 4 支骨架都有多個消費點**，不是為抽而抽（`PublicPageSkeleton` 前台全用、`table-skeleton` 的兩支後台 17 檔（loading.tsx 11 + page 的 Suspense fallback 6）、`form-skeleton` 4 檔、`chart-page-skeleton` 2 檔，2026-11-06 重數）。
- **全庫沒有孤兒模組**：`components` / `libs` / `hooks` / `api` / `types` 逐檔掃 alias + 相對路徑 import，零死碼（2026-08-30）。
