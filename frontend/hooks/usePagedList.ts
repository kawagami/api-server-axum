"use client";

import { useState, useRef, useCallback, useEffect, useTransition } from "react";
import type { PaginatedResponse } from "@/types";

type Fetcher<T> = (page: number) => Promise<PaginatedResponse<T>>;

/** 401 已由 adminApi / memberApi 導向登入頁,不算載入失敗 */
function isNavigationError(e: unknown): boolean {
    const digest = (e as { digest?: unknown } | null)?.digest;
    return typeof digest === 'string' && (digest.startsWith('NEXT_REDIRECT') || digest === 'NEXT_NOT_FOUND');
}

/**
 * page/per_page 式「載入更多」清單。
 * `load(fetcher)` 重設並抓第 1 頁，之後 `loadMore()` 沿用同一 fetcher 抓下一頁。
 * `initial` 可用 server 端抓好的第 1 頁 seed（免掛載後重抓）；
 * 其 fetcher 供 seed 狀態下的 `loadMore()` 用，之後任何 `load(fetcher)` 都會換掉它。
 *
 * **fetcher 回整包 `{ data, total }`**（後端全部分頁端點的統一形狀），不要在呼叫端先解包：
 * `hasMore` 是拿 `已載入筆數 < total` 算的，精確。舊版沒有 total 可用，只能猜
 * 「這頁滿了就假設還有下一頁」，最後一頁剛好滿 per_page 時會多出一顆按不出東西的
 * 「載入更多」。`total` 也一併回傳，要顯示「共 N 筆」不必再自己抓一次。
 *
 * 失敗只回 `failed` 布林、不回訊息：fetcher 幾乎都是 Server Action，
 * production 下 Next 會把拋出的 error 抹成通用訊息（只留 digest），
 * 拿不到後端的 code / message；文案交由呼叫端出（公開頁要能 i18n）。
 *
 * 每次 load / loadMore 會拿一個遞增的請求序號，回應時序號對不上就整包丟棄：
 * 連按「搜尋」「重設」或改篩選條件時舊查詢可能後回，沒有這道閘就會蓋掉新結果
 * （fetcher 是 Server Action，無法 abort，只能在回應端裁決）。
 */
export default function usePagedList<T>(
    initial?: { items: T[]; total: number; fetcher: Fetcher<T> },
    /** keyOf：給了才在 loadMore 時去重（server 回來的那筆取代本地先插入的同一筆，順序以 server 為準）。
     *  搭配 `appendItems` 用：還有下一頁時就地插入的新資料，之後會出現在 server 的下一頁裡 */
    options?: { keyOf?: (item: T) => string | number },
) {
    // 呼叫端多半傳 inline 函式：存 ref、每次 render 後更新，loadMore 才能維持穩定的 useCallback([])
    const keyOfRef = useRef(options?.keyOf);
    useEffect(() => {
        keyOfRef.current = options?.keyOf;
    });
    const [items, setItems] = useState<T[]>(initial ? initial.items : []);
    const [total, setTotal] = useState(initial ? initial.total : 0);
    const [loaded, setLoaded] = useState(initial ? initial.items.length : 0);
    const [failed, setFailed] = useState(false);
    // 還沒 load 過（沒有 initial、呼叫端在 effect 裡才抓）：server 畫出來的第一眼就要是「載入中」，
    // 不然會先閃一下「沒有資料」，JS 載完才變成載入中
    const [started, setStarted] = useState(!!initial);
    const [isLoading, startTransition] = useTransition();
    const isPending = isLoading || !started;
    const pageRef = useRef(1);
    const fetcherRef = useRef<Fetcher<T> | null>(initial ? initial.fetcher : null);
    // 最新一次請求的序號；回應時比對，不是最新的就丟棄
    const reqIdRef = useRef(0);

    const load = useCallback((fetcher: Fetcher<T>) => {
        fetcherRef.current = fetcher;
        const reqId = ++reqIdRef.current;
        setStarted(true);
        startTransition(async () => {
            setFailed(false);
            try {
                const page = await fetcher(1);
                if (reqIdRef.current !== reqId) return;
                pageRef.current = 1;
                setItems(page.data);
                setLoaded(page.data.length);
                setTotal(page.total);
            } catch (e) {
                if (isNavigationError(e) || reqIdRef.current !== reqId) return;
                console.error('usePagedList: load failed', e);
                setFailed(true);
            }
        });
    }, []);

    const loadMore = useCallback(() => {
        const fetcher = fetcherRef.current;
        if (!fetcher) return;
        const reqId = ++reqIdRef.current;
        // 頁碼在發請求時就推進，連點兩次「載入更多」不會重抓同一頁
        const nextPage = pageRef.current + 1;
        pageRef.current = nextPage;
        startTransition(async () => {
            setFailed(false);
            try {
                const page = await fetcher(nextPage);
                if (reqIdRef.current !== reqId) return;
                const keyOf = keyOfRef.current;
                if (keyOf) {
                    const incoming = new Set(page.data.map(keyOf));
                    setItems(prev => [...prev.filter(item => !incoming.has(keyOf(item))), ...page.data]);
                } else {
                    setItems(prev => [...prev, ...page.data]);
                }
                setLoaded(prev => prev + page.data.length);
                // total 每頁都更新：清單期間有新增/刪除時，按鈕會跟著現況收掉
                setTotal(page.total);
            } catch (e) {
                if (isNavigationError(e) || reqIdRef.current !== reqId) return;
                // 這一頁沒拿到，頁碼退回去，重試才不會跳頁
                if (pageRef.current === nextPage) pageRef.current = nextPage - 1;
                console.error('usePagedList: loadMore failed', e);
                setFailed(true);
            }
        });
    }, []);

    /**
     * 刪除成功後就地拿掉已載入的列，並把 total 與「已拉筆數」一起減 `count`：
     * 「共 N 筆」跟著變，`hasMore` 的判斷也不受影響（兩邊同減）。
     * `count` 由呼叫端給（= 後端回報實際刪掉的筆數），不在 items 的 updater 裡數 ——
     * updater 裡不該再 set 別的 state。只用 `setItems` 刪列的話 total 不會動，標題的總數就錯了。
     * ⚠️ 分頁是 offset 式：刪掉 k 筆後下一頁的 offset 會多跳過 k 筆（那 k 筆要重整才看得到），
     * 這是 page/per_page 的本質限制，不是這支的 bug。
     */
    const removeItems = useCallback((shouldRemove: (item: T) => boolean, count: number) => {
        setItems(prev => prev.filter(item => !shouldRemove(item)));
        setTotal(prev => Math.max(0, prev - count));
        setLoaded(prev => Math.max(0, prev - count));
    }, []);

    /**
     * 就地插入剛新增的資料（例如剛送出的留言，排在清單最後）：total 跟著加。
     * 「已拉筆數」看插入前是否已經拉完：
     * - **還有下一頁**：那筆會出現在 server 的最後一頁裡，已拉筆數不動，之後 loadMore 拉到時靠 `keyOf` 去重
     * - **已經拉完**：那筆落在已拉過的頁裡，不會再從分頁出現，已拉筆數要一起加 ——
     *   不加的話，留言全部顯示完的文章發一則新留言，就多出一顆按了也收不掉的「載入更多」
     * 只用 `setItems` 插入的話 total 不會動，標題的總數會少算。
     */
    const appendItems = useCallback((newItems: T[]) => {
        const allLoaded = loaded >= total;
        setItems(prev => [...prev, ...newItems]);
        setTotal(prev => prev + newItems.length);
        if (allLoaded) setLoaded(prev => prev + newItems.length);
    }, [loaded, total]);

    /**
     * 把剛新增的資料插到最前面（清單是新到舊、新資料在 server 的第 1 頁）：total 與「已拉筆數」一起加。
     * 那筆占掉已拉過的第一個位置，後面每筆的 offset 都往後推一格，所以已拉筆數要跟著加，
     * 否則最後一頁算不到、按鈕收不掉。被推出已拉範圍的那筆會在下一頁重複出現，**要傳 `keyOf`** 去重。
     */
    const prependItems = useCallback((newItems: T[]) => {
        setItems(prev => [...newItems, ...prev]);
        setTotal(prev => prev + newItems.length);
        setLoaded(prev => prev + newItems.length);
    }, []);

    // 「已從 server 拉了幾筆」對比總筆數。刻意不看 items.length ——
    // 呼叫端會用 setItems 就地增刪（刪一列、插一則新留言、輪詢補新紀錄），
    // 那些不代表分頁進度，混進來會讓按鈕早消失或多出來
    const hasMore = loaded < total;

    return { items, setItems, appendItems, prependItems, removeItems, total, hasMore, isPending, failed, load, loadMore };
}
