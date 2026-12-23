import type { AdminBlogComment } from './generated/AdminBlogComment';
import type { BlogComment } from './generated/BlogComment';
import type { PaginatedResponse } from './pagination';

export type { AdminBlogComment } from './generated/AdminBlogComment';
export type { BlogComment } from './generated/BlogComment';
export type { NewComment as NewBlogComment } from './generated/NewComment';

export type BlogCommentListResponse = PaginatedResponse<BlogComment>;

export type AdminBlogCommentListResponse = PaginatedResponse<AdminBlogComment>;
