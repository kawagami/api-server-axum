use crate::{
    errors::{AppError, RequestError},
    repositories::stocks as stocks_repo,
    repositories::stocks::{
        get_stock_closing_prices_by_date_range, insert_stock_day_all_batch,
        upsert_stock_closing_prices,
    },
    state::AppState,
    structs::pagination::Paginated,
    structs::stocks::{
        BuybackRecord, Conditions, GetStockDayAll, NewStockClosingPrice, StockBuybackMoreInfo,
        StockBuybackPeriod, StockChange, StockChangeRef, StockDayAll, StockDayAllInsertRow,
        StockDayAvgResponse,
    },
    utils::date::{parse_roc_compact_date, parse_roc_date},
    utils::reqwest::send_checked,
};
use chrono::{Duration, NaiveDate};
use regex::Regex;
use reqwest::Client;
use rust_decimal::Decimal;
use sqlx::{Pool, Postgres};
use std::sync::OnceLock;

/// 排程驅動的資料流程（庫藏股抓取 / 同步 / 補價 / 消費 pending），`jobs/` 只負責觸發與重試
mod pipeline;
pub use pipeline::*;

/// `parse_buyback_stock_raw_html` 用到的 4 條 regex，編譯一次。
struct BuybackRegexes {
    row: Regex,
    class: Regex,
    cell: Regex,
    tag: Regex,
}

fn buyback_res() -> &'static BuybackRegexes {
    static RES: OnceLock<BuybackRegexes> = OnceLock::new();
    RES.get_or_init(|| BuybackRegexes {
        row: Regex::new(r"(?is)<tr\b([^>]*)>(.*?)</tr>").unwrap(),
        class: Regex::new(r#"(?is)\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#).unwrap(),
        cell: Regex::new(r"(?is)<td\b[^>]*>(.*?)</td>").unwrap(),
        tag: Regex::new(r"(?s)<[^>]*>").unwrap(),
    })
}

/// 取 cell 的純文字：剝標籤 → 還原實體 → trim（等價於 HTML parser 的 `text()` 串接後 trim）。
/// `&nbsp;`(U+00A0) 算 Unicode 空白，故 `trim` 會連它一起去掉。
fn buyback_cell_text(raw: &str) -> String {
    let stripped = buyback_res().tag.replace_all(raw, "");
    let decoded = if stripped.contains('&') {
        stripped
            .replace("&nbsp;", "\u{a0}")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            // &amp; 最後換，否則 `&amp;lt;` 會被二次解讀成 `<`
            .replace("&amp;", "&")
    } else {
        stripped.into_owned()
    };
    decoded.trim().to_string()
}

/// 解析上市公司買回股份彙總表 HTML，取代號與起迄日（第 1 / 9 / 10 個 `<td>`）。
///
/// 刻意用 regex 而不是 HTML parser：需要的只是「class 為 odd/even 的 `<tr>` 取三個
/// 固定位置的 `<td>` 文字」，為此拉整套 html5ever（`scraper` 獨占 22 個 crate）
/// 在 1 核 1G 的機器上不划算。上游改版時兩種寫法都一樣要改。
///
/// ⚠️ **class 比對不能寫死 `class="odd"`**：實際 HTML 是
/// `<tr class= 'even' align='center'>` —— `class=` 後有空白、單引號、後面還有別的屬性。
/// 值也按 token 比（`class='odd tr-line'` 要算），與 CSS 選擇器語意一致。
pub fn parse_buyback_stock_raw_html(html: String) -> Vec<BuybackRecord> {
    let res = buyback_res();

    res.row
        .captures_iter(&html)
        .filter(|row| {
            // class 屬性按空白切 token 比對，濾掉 tblHead 等其他列
            res.class
                .captures(&row[1])
                .and_then(|c| {
                    c.get(1)
                        .or_else(|| c.get(2))
                        .or_else(|| c.get(3))
                        .map(|m| m.as_str().to_string())
                })
                .is_some_and(|v| v.split_whitespace().any(|t| t == "odd" || t == "even"))
        })
        .filter_map(|row| {
            let cells: Vec<String> = res
                .cell
                .captures_iter(&row[2])
                .map(|c| buyback_cell_text(&c[1]))
                .collect();

            if cells.len() < 11 {
                return None;
            }

            let get_cell_text =
                |index: usize| -> String { cells.get(index).cloned().unwrap_or_default() };

            let stock_no = get_cell_text(1);
            let start_raw = get_cell_text(9);
            let end_raw = get_cell_text(10);

            let start_date = parse_roc_date(&start_raw);
            let end_date = parse_roc_date(&end_raw);

            if stock_no.is_empty() || start_date.is_none() || end_date.is_none() {
                tracing::warn!(
                    "parse_buyback_stock_raw_html: skipped row stock_no={:?} start={:?} end={:?}",
                    stock_no,
                    start_raw,
                    end_raw
                );
                return None;
            }

            Some(BuybackRecord {
                stock_no,
                start_date: start_date.unwrap(),
                end_date: end_date.unwrap(),
            })
        })
        .collect()
}

pub async fn get_buyback_stock_raw_html_string(
    reqwest_client: &Client,
    start_date: &str,
    end_date: &str,
) -> Result<String, AppError> {
    let form = [
        ("encodeURIComponent", "1"),
        ("step", "1"),
        ("firstin", "1"),
        ("off", "1"),
        ("TYPEK", "sii"),
        ("d1", start_date),
        ("d2", end_date),
        ("RD", "1"),
    ];

    let request = reqwest_client
        .post("https://mopsov.twse.com.tw/mops/web/ajax_t35sc09")
        .form(&form);
    Ok(send_checked(request).await?.text().await?)
}

/// 查無資料也算錯（`InvalidContent`）的版本，給「要的就是那天的價格」的呼叫端：
/// `consume_pending_stock_change` 據此判定資料錯誤、標 failed 不重試。
pub async fn get_stock_day_avg(
    request_client: &Client,
    stock_no: &str,
    date: NaiveDate,
) -> Result<StockDayAvgResponse, AppError> {
    get_stock_day_avg_or_none(request_client, stock_no, date)
        .await?
        .ok_or_else(|| {
            let month = date.format("%Y-%m");
            RequestError::InvalidContent(format!(
                "TWSE STOCK_DAY_AVG 查無 {stock_no} {month} 資料（該月未在上市，可能是上櫃 / 轉上市前 / 已下市）"
            ))
            .into()
        })
}

/// `Ok(None)` = TWSE 明確回「查無資料」—— 只有這個代表「確認過這個月沒有」，可以記下來不再問。
/// `Err` 有兩種：狀態碼錯誤、decode 失敗（如被擋時回的 HTML）是 `UpstreamError`；
/// 其他非 OK 的 stat 是 `InvalidContent`。兩者都**不能**當「查無資料」。
///
/// 查無資料最常見的是上櫃股、或轉上市前的月份（起始日早於轉上市日的庫藏股期間就會打到這裡）。系統只接 TWSE，這類股票目前算不出來。
pub async fn get_stock_day_avg_or_none(
    request_client: &Client,
    stock_no: &str,
    date: NaiveDate,
) -> Result<Option<StockDayAvgResponse>, AppError> {
    let response = super::twse::fetch_stock_day_avg(request_client, stock_no, date).await?;
    classify_stock_day_avg(response, stock_no, date)
}

fn classify_stock_day_avg(
    response: StockDayAvgResponse,
    stock_no: &str,
    date: NaiveDate,
) -> Result<Option<StockDayAvgResponse>, AppError> {
    if response.stat == "OK" {
        return Ok(Some(response));
    }
    if response.stat.contains("沒有符合條件的資料") {
        return Ok(None);
    }
    let month = date.format("%Y-%m");
    Err(RequestError::InvalidContent(format!(
        "TWSE STOCK_DAY_AVG {stock_no} {month} 回應非 OK：stat={}",
        response.stat
    ))
    .into())
}

pub fn parse_stock_day_avg_response(
    api: StockDayAvgResponse,
    stock_no: &str,
) -> Vec<NewStockClosingPrice> {
    api.data
        .iter()
        .filter_map(|row| {
            if row.len() != 2 {
                return None;
            }

            let date = parse_roc_date(&row[0])?;
            let close_price = row[1].trim().replace(",", "").parse::<f64>().ok()?;

            Some(NewStockClosingPrice {
                stock_no: stock_no.to_string(),
                date,
                close_price,
            })
        })
        .collect()
}

/// 按優先順序取日期：指定日 > 小於指定日最近 > 大於指定日最近
pub fn get_stock_price_by_date(
    stock_prices: &[NewStockClosingPrice],
    target_date: NaiveDate,
) -> Result<NewStockClosingPrice, AppError> {
    if let Some(price) = stock_prices.iter().find(|p| p.date == target_date) {
        return Ok(price.clone());
    }

    let less = stock_prices
        .iter()
        .filter(|p| p.date < target_date)
        .max_by_key(|p| p.date);
    let greater = stock_prices
        .iter()
        .filter(|p| p.date > target_date)
        .min_by_key(|p| p.date);

    if let Some(price) = less {
        Ok(price.clone())
    } else if let Some(price) = greater {
        Ok(price.clone())
    } else {
        Err(RequestError::NotFound.into())
    }
}

/// DB 優先，cache miss 才打 TWSE
pub async fn fetch_stock_price_for_date(
    pool: &Pool<Postgres>,
    client: &Client,
    stock_no: &str,
    date: NaiveDate,
) -> Result<NewStockClosingPrice, AppError> {
    let today = crate::utils::date::taipei_today();
    if date > today {
        return Err(RequestError::InvalidContent(format!(
            "Cannot fetch stock price for future date: {}",
            date
        ))
        .into());
    }

    let range_start = date - Duration::days(3);
    let range_end = date + Duration::days(3);

    let db_prices =
        get_stock_closing_prices_by_date_range(pool, stock_no, range_start, range_end).await?;

    if !db_prices.is_empty() {
        if let Ok(price) = get_stock_price_by_date(&db_prices, date) {
            return Ok(price);
        }
    }

    let response = get_stock_day_avg(client, stock_no, date).await?;
    let closing_prices = parse_stock_day_avg_response(response, stock_no);
    upsert_stock_closing_prices(pool, &closing_prices).await?;
    get_stock_price_by_date(&closing_prices, date)
}

pub async fn get_stock_change_info(
    pool: &Pool<Postgres>,
    client: &Client,
    stock_ref: &StockChangeRef,
) -> Result<StockChange, AppError> {
    let (start_price_data, end_price_data) = tokio::try_join!(
        fetch_stock_price_for_date(pool, client, &stock_ref.stock_no, stock_ref.start_date),
        fetch_stock_price_for_date(pool, client, &stock_ref.stock_no, stock_ref.end_date)
    )?;

    let stock_name = stocks_repo::get_stock_name_by_code(pool, &stock_ref.stock_no)
        .await
        .ok()
        .flatten();

    let start_price = round_to_n_decimal(start_price_data.close_price, 2);
    let end_price = round_to_n_decimal(end_price_data.close_price, 2);
    let change = round_to_n_decimal((end_price - start_price) / start_price * 100.0, 2);

    Ok(StockChange {
        id: None,
        stock_no: stock_ref.stock_no.clone(),
        stock_name,
        start_date: stock_ref.start_date,
        start_price: Some(start_price),
        end_date: stock_ref.end_date,
        end_price: Some(end_price),
        change: Some(change),
        status: None,
    })
}

pub fn round_to_n_decimal(value: f64, decimals: u32) -> f64 {
    let factor = 10_f64.powi(decimals as i32);
    (value * factor).round() / factor
}

pub async fn stock_day_all_service(state: &AppState) -> Result<(), AppError> {
    let pool = state.get_pool();
    let client = state.get_http_client();
    let url = "https://www.twse.com.tw/exchangeReport/STOCK_DAY_ALL";
    let body = super::twse::fetch_text(client, url).await?;
    let rows = parse_stock_day_all_csv(&body)?;
    insert_stock_day_all_batch(pool, &rows).await
}

/// STOCK_DAY_ALL CSV 標題列開頭（用來辨識回應格式是否如預期）。
const STOCK_DAY_ALL_HEADER: &str = "日期,證券代號,證券名稱";

/// 解析 TWSE STOCK_DAY_ALL CSV 回應為待寫入列。
///
/// 純函式、零 IO。標題列不符預期 → `InvalidContent`（偵測 TWSE 改格式）；
/// 標題符合但無資料列（如非交易日）→ 回空陣列（不視為錯誤）。
fn parse_stock_day_all_csv(body: &str) -> Result<Vec<StockDayAllInsertRow>, AppError> {
    let body = body.trim_start_matches('\u{feff}'); // 去 BOM
    let mut lines = body.lines();

    let header = lines.next().map(str::trim).unwrap_or("");
    if !header.starts_with(STOCK_DAY_ALL_HEADER) {
        let preview: String = header.chars().take(40).collect();
        return Err(RequestError::InvalidContent(format!(
            "STOCK_DAY_ALL 回應格式非預期 CSV，開頭：{preview}"
        ))
        .into());
    }

    let parse_i64 = |s: &str| -> Option<i64> {
        if s.is_empty() || s == "--" {
            None
        } else {
            s.trim().replace(',', "").parse().ok()
        }
    };
    let parse_decimal = |s: &str| -> Option<Decimal> {
        if s.is_empty() || s == "--" {
            None
        } else {
            s.trim().replace(',', "").parse().ok()
        }
    };

    let rows = lines
        .map(parse_csv_line)
        .filter(|f| f.len() >= 11)
        .filter_map(|f| {
            Some(StockDayAllInsertRow {
                trade_date: parse_roc_compact_date(&f[0])?,
                stock_code: f[1].clone(),
                stock_name: f[2].clone(),
                trade_volume: parse_i64(&f[3])?,
                trade_amount: parse_i64(&f[4])?,
                open_price: parse_decimal(&f[5])?,
                high_price: parse_decimal(&f[6])?,
                low_price: parse_decimal(&f[7])?,
                close_price: parse_decimal(&f[8])?,
                price_change: parse_decimal(&f[9])?,
                transaction_count: parse_i64(&f[10]).unwrap_or(0) as i32,
            })
        })
        .collect();

    Ok(rows)
}

/// 解析單行 CSV：支援雙引號包欄（欄內可含逗號/千分位）與 `""` 跳脫。
fn parse_csv_line(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if in_quotes && chars.peek() == Some(&'"') => {
                cur.push('"');
                chars.next();
            }
            '"' => in_quotes = !in_quotes,
            ',' if !in_quotes => {
                fields.push(cur.trim().to_string());
                cur.clear();
            }
            _ => cur.push(c),
        }
    }
    fields.push(cur.trim().to_string());
    fields
}

pub async fn get_all_stock_changes(
    pool: &Pool<Postgres>,
    conditions: Conditions,
) -> Result<Paginated<StockChange>, AppError> {
    stocks_repo::get_all_stock_changes(pool, conditions).await
}

pub async fn update_one_stock_change_pending(
    pool: &Pool<Postgres>,
    id: i32,
) -> Result<(), AppError> {
    stocks_repo::update_one_stock_change_pending(pool, id).await
}

pub async fn get_stock_day_all_list(
    pool: &Pool<Postgres>,
    params: GetStockDayAll,
    limit: i64,
    offset: i64,
) -> Result<Paginated<StockDayAll>, AppError> {
    // count 與 list 併發跑：序列 await 是白吃一倍延遲（範本同 services/logs.rs）
    let (data, total) = tokio::try_join!(
        stocks_repo::get_stock_day_all(pool, &params.stock_code, &params.trade_date, limit, offset),
        stocks_repo::count_stock_day_all(pool, &params.stock_code, &params.trade_date),
    )?;
    Ok(Paginated::new(data, total))
}

pub async fn get_active_buyback_prices(
    pool: &Pool<Postgres>,
) -> Result<Vec<StockBuybackMoreInfo>, AppError> {
    stocks_repo::get_active_buyback_prices(pool).await
}

pub async fn get_stock_buyback_periods(
    pool: &Pool<Postgres>,
) -> Result<Vec<StockBuybackPeriod>, AppError> {
    stocks_repo::get_stock_buyback_periods(pool).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stock_day_avg_no_data_is_none() {
        // TWSE 真實回應（8908 於 2026-09，當時尚未上市）
        let resp: StockDayAvgResponse =
            serde_json::from_str(r#"{"stat":"很抱歉，沒有符合條件的資料!"}"#).unwrap();
        let date = NaiveDate::from_ymd_opt(2026, 9, 1).unwrap();
        assert!(classify_stock_day_avg(resp, "8908", date)
            .unwrap()
            .is_none());
    }

    #[test]
    fn stock_day_avg_other_stat_is_invalid_content_not_none() {
        // 其他非 OK 的 stat 可能是暫時的，不能被當成「確認過沒有」記下來
        let resp: StockDayAvgResponse =
            serde_json::from_str(r#"{"stat":"查詢日期大於今日"}"#).unwrap();
        let date = NaiveDate::from_ymd_opt(2026, 9, 1).unwrap();
        match classify_stock_day_avg(resp, "8908", date) {
            Err(AppError::RequestError(RequestError::InvalidContent(msg))) => {
                assert!(msg.contains("8908 2026-09"), "{msg}");
            }
            other => panic!("unexpected: {:?}", other.map(|r| r.is_some())),
        }
    }

    #[test]
    fn stock_day_avg_ok_passes_through() {
        let resp: StockDayAvgResponse = serde_json::from_str(
            r#"{"stat":"OK","title":"t","fields":["日期","收盤價"],"data":[["115/10/16","40.20"]],"notes":[]}"#,
        )
        .unwrap();
        let date = NaiveDate::from_ymd_opt(2026, 10, 16).unwrap();
        let resp = classify_stock_day_avg(resp, "8908", date)
            .unwrap()
            .expect("有資料");
        assert_eq!(parse_stock_day_avg_response(resp, "8908").len(), 1);
    }

    /// 取自 mopsov 真實回應（欄位縮成 11 個以外原樣：`class=` 後有空白、單引號、
    /// 巢狀 `<input>`、`&nbsp;` 空 cell）。中文字換成 ASCII，其餘不動。
    const BUYBACK_HTML: &str = r#"<html><body>
<table class='hasBorder'>
<tr class='tblHead'><td>項次</td><td>代號</td><td>名稱</td><td>董事會決議日</td><td>次別</td>
<td>資本額</td><td>預定股數</td><td>下限</td><td>上限</td><td>起</td><td>迄</td></tr>
<tr class= 'odd' align='center'>
<td align='center'>2</td>
<td align='center'>3708</td>
<td align='center' nowrap>NAME-A</td><td align='center'>115/02/25</td>
<td align='center'>3</td>
<td align='right'>      8,499,367,621</td>
<td align='right'>          5,500,000</td>
<td align='right'>         84.00</td>
<td align='right'>        173.00</td>
<td align='center'>115/02/26</td>
<td align='center'>115/04/24</td>
<td align='center'>Y</td>
<td>
<input type='button' value='BTN' onclick='document.fm_t35sc09.co_id.value = "3708";ajax1(this.form,"table01");'/>
</td>
<td align='right'>&nbsp;</td>
</tr>
<tr class= 'even' align='center'>
<td>3</td><td>2101</td><td>NAME-B</td><td>115/02/23</td><td>1</td>
<td>1,986,654,505</td><td>2,200,000</td><td>27.00</td><td>45.00</td>
<td>115/02/23</td><td>115/04/22</td><td>Y</td>
</tr>
</table></body></html>"#;

    #[test]
    fn parses_buyback_rows() {
        let records = parse_buyback_stock_raw_html(BUYBACK_HTML.to_string());
        assert_eq!(records.len(), 2, "tblHead 那列不該被算進來");

        assert_eq!(records[0].stock_no, "3708");
        assert_eq!(
            records[0].start_date,
            NaiveDate::from_ymd_opt(2026, 2, 26).unwrap()
        );
        assert_eq!(
            records[0].end_date,
            NaiveDate::from_ymd_opt(2026, 4, 24).unwrap()
        );
        assert_eq!(records[1].stock_no, "2101");
        assert_eq!(
            records[1].start_date,
            NaiveDate::from_ymd_opt(2026, 2, 23).unwrap()
        );
    }

    #[test]
    fn skips_rows_with_unparsable_dates() {
        // 欄位數夠但日期壞掉 → 跳過該列，不整批失敗
        let html = BUYBACK_HTML.replace("115/02/26", "-");
        let records = parse_buyback_stock_raw_html(html);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].stock_no, "2101");
    }

    #[test]
    fn skips_rows_with_too_few_cells() {
        let html = "<table><tr class='odd'><td>1</td><td>2330</td><td>115/01/01</td></tr></table>";
        assert!(parse_buyback_stock_raw_html(html.to_string()).is_empty());
    }

    #[test]
    fn cell_text_strips_tags_and_entities() {
        assert_eq!(buyback_cell_text("<input value='x'/>\n"), "");
        assert_eq!(buyback_cell_text("&nbsp;"), "");
        assert_eq!(buyback_cell_text("  a &amp; b  "), "a & b");
        // &amp; 先於其他實體還原會把 &amp;lt; 誤解成 <
        assert_eq!(buyback_cell_text("&amp;lt;"), "&lt;");
    }

    #[test]
    fn class_matching_is_token_based() {
        // class 有多個 token 時仍要命中（等價於 CSS 的 tr.odd）
        let html = BUYBACK_HTML.replace("class= 'odd'", "class=\"tr-line odd\"");
        assert_eq!(parse_buyback_stock_raw_html(html).len(), 2);
        // 不該把 oddball 這種前綴當成 odd
        let html = BUYBACK_HTML.replace("class= 'odd'", "class='oddball'");
        assert_eq!(parse_buyback_stock_raw_html(html).len(), 1);
    }

    const SAMPLE: &str = "日期,證券代號,證券名稱,成交股數,成交金額,開盤價,最高價,最低價,收盤價,漲跌價差,成交筆數\n\
\"1150625\",\"00400A\",\"主動國泰動能高息\",\"47542815\",\"714458519\",\"15.12\",\"15.14\",\"14.90\",\"15.00\",\"0.0800\",\"7627\"\n\
\"1150625\",\"2330\",\"台積電\",\"1,234,567\",\"9,876,543,210\",\"1000.00\",\"1010.00\",\"995.00\",\"1005.00\",\"-5.0000\",\"50000\"\n";

    #[test]
    fn parses_csv_rows() {
        let rows = parse_stock_day_all_csv(SAMPLE).unwrap();
        assert_eq!(rows.len(), 2);

        let tsmc = &rows[1];
        assert_eq!(tsmc.stock_code, "2330");
        assert_eq!(tsmc.stock_name, "台積電");
        assert_eq!(tsmc.trade_volume, 1_234_567); // 引號內千分位需正確去除
        assert_eq!(tsmc.trade_amount, 9_876_543_210);
        assert_eq!(tsmc.close_price, "1005.00".parse::<Decimal>().unwrap());
        assert_eq!(tsmc.price_change, "-5.0000".parse::<Decimal>().unwrap());
        assert_eq!(
            tsmc.trade_date,
            NaiveDate::from_ymd_opt(2026, 6, 25).unwrap()
        );
    }

    #[test]
    fn skips_header_and_blank_lines() {
        let body = "日期,證券代號,證券名稱,成交股數,成交金額,開盤價,最高價,最低價,收盤價,漲跌價差,成交筆數\n\n";
        // 標題符合但無資料列（非交易日）→ 空陣列，非錯誤
        let rows = parse_stock_day_all_csv(body).unwrap();
        assert!(rows.is_empty());
    }

    #[test]
    fn errors_on_non_csv_body() {
        // 模擬 TWSE 改回 JSON / 回錯誤頁 → 應報錯而非靜默吞掉
        let result = parse_stock_day_all_csv("{\"stat\":\"OK\",\"data\":[]}");
        match result {
            Err(e) => assert!(e.to_string().contains("STOCK_DAY_ALL")),
            Ok(_) => panic!("非 CSV 內容應回錯誤"),
        }
    }

    #[test]
    fn parse_csv_line_handles_quoted_commas() {
        let fields = parse_csv_line("\"a\",\"1,234\",\"b\"");
        assert_eq!(fields, vec!["a", "1,234", "b"]);
    }
}
