// 分頁回應**一律**用這個（或它的 alias），不要再 inline 一份 `{ data: T[]; total: number }`。
export type { Paginated as PaginatedResponse } from './generated/Paginated';
