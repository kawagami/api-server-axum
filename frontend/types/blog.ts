import type { PaginatedResponse } from './pagination';

// Blog
export interface Blog {
  id: string;
  markdown: string;
  tags: string[];
  tocs: string[];
  created_at?: string;
  updated_at?: string;
  author_name?: string | null;
  /** 內文站內圖片的版位與模糊預覽（後端 BlogDetail.images，key = markdown 裡的圖片 URL）。
   *  外部圖不在其中；只有 `GET /blogs/{id}` 會帶 */
  images?: Record<string, ImagePlaceholder>;
  /** 前一篇（較舊）／下一篇（較新），全站依建立時間；只有 `GET /blogs/{id}` 會帶（後端 BlogDetail，2026-12-11 起） */
  prev?: BlogNeighbor | null;
  next?: BlogNeighbor | null;
}

/** 文章底部前後篇導覽的一筆（後端 BlogNeighbor）。title = 文章標題（tocs[0]），沒標題時 null */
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
  tocs: string[];
  tags: string[];
  excerpt: string;
  created_at: string;
  updated_at: string;
  author_name: string | null;
  /** 內文圖片數（含外部圖）。摘要為空的相簿文，卡片改顯示「N 張照片」（2026-12-11 起） */
  image_count: number;
  /** 列表縮圖：內文第一張圖且是站內上傳才有（後端 BlogCover，2026-12-01 起） */
  cover?: BlogCover | null;
}

/** 列表卡片縮圖：URL + 原圖寬高 + 模糊預覽 */
export interface BlogCover extends ImagePlaceholder {
  url: string;
}

export interface TagCount {
  tag: string;
  count: number;
}

// 後台列表的一列（`GET /admin/blogs`）。**沒有 markdown** ——
// 清單只顯示 tocs[0] / tags / 時間，帶全文等於把整站文章內容塞進 SSR payload
// （後端 structs/blogs.rs 的 AdminBlogListItem）
export interface AdminBlogListItem {
  id: string;
  tocs: string[];
  tags: string[];
  created_at: string;
  updated_at: string;
}

export type AdminBlogPaginatedResponse = PaginatedResponse<AdminBlogListItem>;

// 後端 2026-08-03 起回 `Paginated<T>`（`{ data, total }`）；原本另有 page / per_page，
// 但那兩欄只是把 request 參數回抄給 client，全站無人讀，已隨後端一起移除
export type BlogPaginatedResponse = PaginatedResponse<PublicBlogListItem>;

// PUT /admin/blogs/:id 的 body。**沒有 tocs** ——
// 標題與目錄由後端從 markdown 解析（services/blogs.rs 的 extract_toc_texts），
// 原本由編輯器自己 parse 一份送上去，等於讓 client 決定文章標題
export interface BlogInput {
  markdown: string;
  tags: string[];
}
