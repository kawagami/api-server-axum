import type { Metadata } from "next";
import { getStockDayAll } from "@/app/admin/(main)/stocks/actions";
import PageHeader from "@/components/admin/page-header";
import AdminTableContainer from "@/components/admin/admin-table-container";
import { AdminTable, AdminHeadRow, AdminRow, AdminTh, AdminTd, AdminEmptyRow } from "@/components/admin/table";
import { ADMIN_FILTER_INPUT } from "@/libs/input-styles";

export const metadata: Metadata = {
    title: "當日全部",
    description: "全市場每日行情查詢",
};

const DEFAULT_PER_PAGE = 100;
const MAX_PER_PAGE = 200;

// 後端 trade_date 是 NaiveDate（只收 YYYY-MM-DD），格式不對整頁 400 → 錯誤頁。
// 舊版 placeholder 寫 YYYYMMDD，書籤可能還帶這種格式：轉成 YYYY-MM-DD；其他格式當作沒填並提示
function normalizeDate(raw: string): { value: string; invalid: boolean } {
    const v = raw.trim();
    if (!v) return { value: "", invalid: false };
    const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(v);
    if (!m) return { value: "", invalid: true };
    const iso = `${m[1]}-${m[2]}-${m[3]}`;
    const d = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return { value: "", invalid: true };
    return { value: iso, invalid: false };
}

// 空字串、非數字、超出範圍都收斂成合法值 —— 原樣轉給後端的 NaN 會讓整頁 400
function clampInt(raw: string | undefined, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
    const n = parseInt(raw ?? "", 10);
    if (Number.isNaN(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

// 台股慣例：紅漲綠跌
function changeClass(value: number | string | null | undefined) {
    const n = Number(value);
    if (value == null || Number.isNaN(n) || n === 0) return "";
    return n > 0 ? "text-red-600 dark:text-red-400" : "text-green-600 dark:text-green-400";
}

function pageHref(trade_date: string, stock_code: string, perPage: number, page: number) {
    const params = new URLSearchParams();
    if (trade_date) params.set("trade_date", trade_date);
    if (stock_code) params.set("stock_code", stock_code);
    if (perPage !== DEFAULT_PER_PAGE) params.set("per_page", String(perPage));
    if (page > 1) params.set("page", String(page));
    const qs = params.toString();
    return `/admin/stocks/stock-day-all${qs ? `?${qs}` : ""}`;
}

const PAGE_LINK = "px-4 py-2 rounded-sm border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-sm transition-colors";

export default async function Page({ searchParams }: { searchParams: Promise<{ trade_date?: string; stock_code?: string; page?: string; per_page?: string }> }) {
    const params = await searchParams;
    const { value: trade_date, invalid: dateInvalid } = normalizeDate(params.trade_date ?? "");
    const stock_code = (params.stock_code ?? "").trim();
    const page = clampInt(params.page, 1, 1);
    const perPage = clampInt(params.per_page, DEFAULT_PER_PAGE, 1, MAX_PER_PAGE);

    const { data, total } = await getStockDayAll({ trade_date, stock_code, page, perPage });
    const totalPages = Math.max(1, Math.ceil(total / perPage));

    return (
        <div className="w-full flex min-h-0 flex-1 flex-col gap-4">
            <PageHeader title="全市場行情" description={`共 ${total} 筆，本頁 ${data.length} 筆`} />

            <form method="get" className="flex flex-wrap gap-2 items-end bg-neutral-50 dark:bg-neutral-800/50 rounded-lg p-3 border border-neutral-200 dark:border-neutral-700">
                <div className="flex flex-col gap-1">
                    <label htmlFor="day-all-date" className="text-xs text-neutral-500 dark:text-neutral-400">交易日期</label>
                    <input id="day-all-date" type="date" name="trade_date" defaultValue={trade_date} className={ADMIN_FILTER_INPUT} />
                </div>
                <div className="flex flex-col gap-1">
                    <label htmlFor="day-all-code" className="text-xs text-neutral-500 dark:text-neutral-400">股票代號</label>
                    <input id="day-all-code" type="text" name="stock_code" defaultValue={stock_code} placeholder="2330" inputMode="numeric" className={ADMIN_FILTER_INPUT} />
                </div>
                <div className="flex flex-col gap-1">
                    <label htmlFor="day-all-per-page" className="text-xs text-neutral-500 dark:text-neutral-400">每頁筆數</label>
                    <input id="day-all-per-page" type="number" name="per_page" defaultValue={perPage} min={1} max={MAX_PER_PAGE} className={`${ADMIN_FILTER_INPUT} w-20`} />
                </div>
                <button type="submit" className="px-4 py-1.5 text-sm font-medium rounded-sm bg-primary-700 hover:bg-primary-800 text-white transition-colors">
                    查詢
                </button>
            </form>
            {dateInvalid && (
                <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">
                    交易日期格式不正確（{params.trade_date}），已略過日期條件。
                </p>
            )}

            <AdminTableContainer stickyHead fill>
                {/* 11 欄的數字表：預設的 px-4 光 padding 就吃掉 352px，
                    自然寬度貼齊容器、垂直捲軸一出現最後一欄就被切掉（見 globals.css） */}
                {/* whitespace-nowrap：手機上股名被擠成一行一字，寧可橫向捲動 */}
                <AdminTable className="text-sm admin-table-dense whitespace-nowrap">
                    <thead>
                        <AdminHeadRow>
                            <AdminTh className="whitespace-nowrap">交易日期</AdminTh>
                            <AdminTh>股票代號</AdminTh>
                            <AdminTh>股票名稱</AdminTh>
                            <AdminTh className="text-right">開盤</AdminTh>
                            <AdminTh className="text-right">最高</AdminTh>
                            <AdminTh className="text-right">最低</AdminTh>
                            <AdminTh className="text-right">收盤</AdminTh>
                            <AdminTh className="text-right">漲跌</AdminTh>
                            <AdminTh className="text-right">成交量</AdminTh>
                            <AdminTh className="text-right hidden sm:table-cell">成交金額</AdminTh>
                            <AdminTh className="text-right hidden sm:table-cell">成交筆數</AdminTh>
                        </AdminHeadRow>
                    </thead>
                    <tbody>
                        {data.length === 0 ? (
                            <AdminEmptyRow colSpan={11}>沒有符合條件的行情資料</AdminEmptyRow>
                        ) : (
                            data.map((item, i) => (
                                <AdminRow key={`${item.stock_code}-${i}`}>
                                    <AdminTd>{item.trade_date}</AdminTd>
                                    <AdminTd>{item.stock_code}</AdminTd>
                                    <AdminTd>{item.stock_name}</AdminTd>
                                    <AdminTd className="text-right">{item.open_price}</AdminTd>
                                    <AdminTd className="text-right">{item.high_price}</AdminTd>
                                    <AdminTd className="text-right">{item.low_price}</AdminTd>
                                    <AdminTd className="text-right">{item.close_price}</AdminTd>
                                    <AdminTd className={`text-right ${changeClass(item.price_change)}`}>{item.price_change}</AdminTd>
                                    <AdminTd className="text-right">{item.trade_volume?.toLocaleString()}</AdminTd>
                                    <AdminTd className="text-right hidden sm:table-cell">{item.trade_amount?.toLocaleString()}</AdminTd>
                                    <AdminTd className="text-right hidden sm:table-cell">{item.transaction_count?.toLocaleString()}</AdminTd>
                                </AdminRow>
                            ))
                        )}
                    </tbody>
                </AdminTable>
            </AdminTableContainer>

            <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-neutral-500 dark:text-neutral-400">第 {page} / {totalPages} 頁</span>
                <div className="flex gap-2">
                    {page > 1 && (
                        <a href={pageHref(trade_date, stock_code, perPage, page - 1)} className={PAGE_LINK}>上一頁</a>
                    )}
                    {/* 有 total 就能精確判斷還有沒有下一頁；靠「本頁剛好滿」猜的話，
                        最後一頁滿版時會多出一顆按了是空白的「下一頁」 */}
                    {page * perPage < total && (
                        <a href={pageHref(trade_date, stock_code, perPage, page + 1)} className={PAGE_LINK}>下一頁</a>
                    )}
                </div>
            </div>
        </div>
    );
}
