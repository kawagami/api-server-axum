// 後端分頁回應的共用形狀（Rust 側是 structs/pagination.rs 的 `Paginated<T>`）
//
// `total` 是套用篩選後、未套 limit/offset 的總筆數。
// 分頁回應**一律**用這個（或它的 alias），不要再 inline 一份 `{ data: T[]; total: number }`。
export interface PaginatedResponse<T> {
    data: T[];
    total: number;
}
