import type { PaginatedResponse } from './pagination';

// Blog
export interface Blog {
  id: string;
  markdown: string;
  /** 標籤代號（見 `BlogTag`） */
  tags: string[];
  /** 文章標題（後端從 markdown 解析的第一個標題，去頭尾空白）；沒有標題時 null，顯示文字由呼叫端決定 */
  title: string | null;
  /** 隱藏中（公開端點查不到隱藏的文章，只有後台的 `GET /admin/blogs/{id}` 會是 true） */
  hidden?: boolean;
  created_at?: string;
  updated_at?: string;
  author_name?: string | null;
  /** 內文站內圖片的版位與模糊預覽（後端 BlogDetail.images，key = markdown 裡的圖片 URL）。
   *  外部圖不在其中；只有 `GET /blogs/{id}` 會帶 */
  images?: Record<string, ImagePlaceholder>;
  /** 前一篇（較舊）／下一篇（較新），全站依建立時間；只有 `GET /blogs/{id}` 會帶（後端 BlogDetail） */
  prev?: BlogNeighbor | null;
  next?: BlogNeighbor | null;
  /** 內容實際的語系：要求的語系沒有翻譯時後端回原文 */
  locale?: string;
  /** 這篇有哪些語系的版本，**原文在最前** */
  locales?: string[];
}

/** 文章底部前後篇導覽的一筆（後端 BlogNeighbor）。title 同 `Blog.title` */
export interface BlogNeighbor {
  id: string;
  title: string | null;
}

/** 後端 ImagePlaceholder：原圖寬高 + 極小 WebP 的 data URL（給 next/image placeholder="blur"） */
export interface ImagePlaceholder {
  width: number;
  height: number;
  blur_data_url: string | null;
}

// 公開列表的一列（`GET /blogs`，後端 PublicBlogListItem）。**沒有 markdown**，
// 改帶後端算好的 `excerpt`（純文字、不含標題行與整行連結、上限 120 字；只有圖片的相簿文是空字串）
export interface PublicBlogListItem {
  id: string;
  /** 文章標題（後端從 markdown 解析的第一個標題，去頭尾空白）；沒有標題時 null，顯示文字由呼叫端決定 */
  title: string | null;
  /** 標籤代號（見 `BlogTag`） */
  tags: string[];
  excerpt: string;
  created_at: string;
  updated_at: string;
  author_name: string | null;
  /** 內文圖片數（含外部圖）。摘要為空的相簿文，卡片改顯示「N 張照片」 */
  image_count: number;
  /** 列表縮圖：內文第一張圖且是站內上傳才有（後端 BlogCover） */
  cover?: BlogCover | null;
  /** 這篇有哪些語系的版本（原文在最前），sitemap 的 hreflang 用 */
  locales?: string[];
}

/** 列表卡片縮圖：URL + 原圖寬高 + 模糊預覽 */
export interface BlogCover extends ImagePlaceholder {
  url: string;
}

/** 標籤（後端 BlogTag）。文章的 `tags` 只有代號（slug），名稱一律從這裡查（`libs/blog-tags.ts` 的 `tagName`） */
export interface BlogTag {
  slug: string;
  /** 語系 → 名稱。zh-TW 一定有，其他語系沒有就顯示 zh-TW */
  labels: Partial<Record<string, string>>;
}

export interface TagCount {
  /** 標籤代號 */
  tag: string;
  count: number;
}

/** `GET /blogs/tags/counts`：`total` = 範圍內（全站或該作者）的文章總數（不是各標籤加總），
 *  `tags` 已依篇數多到少、同篇數依代號排好 */
export interface TagCounts {
  total: number;
  tags: TagCount[];
}

// 後台列表的一列（`GET /admin/blogs`）。**沒有 markdown** ——
// 清單只顯示標題 / tags / 時間，帶全文等於把整站文章內容塞進 SSR payload
// （後端 structs/blogs.rs 的 AdminBlogListItem）
export interface AdminBlogListItem {
  id: string;
  /** 文章標題（後端從 markdown 解析的第一個標題，去頭尾空白）；沒有標題時 null，顯示文字由呼叫端決定 */
  title: string | null;
  /** 標籤代號（見 `BlogTag`） */
  tags: string[];
  /** 隱藏中：前台看不到，後台照常編輯 */
  hidden: boolean;
  created_at: string;
  updated_at: string;
}

export type AdminBlogPaginatedResponse = PaginatedResponse<AdminBlogListItem>;

export type BlogPaginatedResponse = PaginatedResponse<PublicBlogListItem>;

// PUT /admin/blogs/:id 的 body。**沒有標題欄** ——
// 標題由後端從 markdown 解析（services/blogs.rs 的 extract_title），讓 client 送等於讓它決定文章標題
export interface BlogInput {
  markdown: string;
  /** 標籤名稱（任一語系）或代號；沒有的標籤後端會自動建立 */
  tags: string[];
}
