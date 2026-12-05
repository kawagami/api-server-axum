import { patchStockPendingAction } from "@/app/admin/(main)/stocks/actions";
import { AdminRow, AdminTd } from "@/components/admin/table";
import { STOCK_STATUS_LABEL } from "@/libs/badge-styles";
import RequeryButton from "@/components/stocks/requery-button";
import type { StockChange } from "@/types";

// 台股慣例：紅漲綠跌；0 與沒資料不上色
function changeClass(value: number | null | undefined) {
    if (value == null || value === 0) return "";
    return value > 0 ? "text-red-600 dark:text-red-400" : "text-green-600 dark:text-green-400";
}

export default function StockTableRow({ stock }: { stock: StockChange }) {
    return (
        <AdminRow>
            <AdminTd>{stock.stock_no}</AdminTd>
            <AdminTd>{stock.stock_name}</AdminTd>
            <AdminTd>{stock.status ? (STOCK_STATUS_LABEL[stock.status] ?? stock.status) : "—"}</AdminTd>
            <AdminTd>{stock.start_date}</AdminTd>
            <AdminTd className="text-right">{stock.start_price}</AdminTd>
            <AdminTd>{stock.end_date}</AdminTd>
            <AdminTd className="text-right">{stock.end_price}</AdminTd>
            {/* 台股慣例：紅漲綠跌 */}
            <AdminTd className={`text-right ${changeClass(stock.change)}`}>
                {stock.change != null ? `${stock.change.toFixed(2)}%` : "—"}
            </AdminTd>
            <AdminTd>
                {/* id 為 null 的列不在 stock_changes 表裡，沒有東西可以重設 */}
                {stock.id != null && <form action={patchStockPendingAction} className="inline">
                    <input type="hidden" name="id" value={String(stock.id)} />
                    <RequeryButton />
                </form>}
            </AdminTd>
        </AdminRow>
    );
}
