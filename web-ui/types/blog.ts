import type { AdminBlogListItem } from './generated/AdminBlogListItem';
import type { PublicBlogListItem } from './generated/PublicBlogListItem';
import type { PaginatedResponse } from './pagination';

export type { AdminBlogListItem } from './generated/AdminBlogListItem';
export type { BlogCover } from './generated/BlogCover';
export type { BlogDetail as Blog } from './generated/BlogDetail';
export type { BlogNeighbor } from './generated/BlogNeighbor';
export type { ContentLocale } from './generated/ContentLocale';
export type { BlogTag } from './generated/BlogTag';
export type { ImagePlaceholder } from './generated/ImagePlaceholder';
export type { PublicBlogListItem } from './generated/PublicBlogListItem';
export type { PutBlog as BlogInput } from './generated/PutBlog';
export type { TagCount } from './generated/TagCount';
export type { TagCounts } from './generated/TagCounts';

export type AdminBlogPaginatedResponse = PaginatedResponse<AdminBlogListItem>;

export type BlogPaginatedResponse = PaginatedResponse<PublicBlogListItem>;
