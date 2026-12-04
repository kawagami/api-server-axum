import type { PaginatedResponse } from './pagination';

// blog 留言(對應後端 backend/src/structs/blog_comments.rs 的 BlogComment / NewComment)
// is_member=true 為會員留言(author_name/avatar_url 取自 members 表);false 為訪客(author_name 為自填名,可能為 null)
export interface BlogComment {
    id: number;
    blog_id: string;
    content: string;
    created_at: string;
    is_member: boolean;
    author_name: string | null;
    avatar_url: string | null;
}

export interface NewBlogComment {
    content: string;
    name?: string;
}

export type BlogCommentListResponse = PaginatedResponse<BlogComment>;

// 後台全站留言列表的一列(對應後端 AdminBlogComment):多帶所屬文章標題,文章沒有標題時為 null
export interface AdminBlogComment extends BlogComment {
    blog_title: string | null;
}

export type AdminBlogCommentListResponse = PaginatedResponse<AdminBlogComment>;
