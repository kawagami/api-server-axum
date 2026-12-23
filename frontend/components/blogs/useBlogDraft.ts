"use client";

import { useState, useEffect } from 'react';
import type { Blog } from '@/types';

/** 編輯器需要的欄位。新文章還不在後端，只有空的 markdown / tags */
export type EditableBlog = Pick<Blog, 'markdown' | 'tags'> & Partial<Pick<Blog, 'images' | 'hidden'>>;

// localStorage 草稿：掛載時 restore、dirty 時 debounce 自動存、離頁前警告未存檔
export function useBlogDraft(id: string, blog: EditableBlog) {
    const draftKey = `blog-draft:${id}`;
    const [markdown, setMarkdown] = useState(blog.markdown);
    const [tags, setTags] = useState<string[]>(blog.tags);
    const [draftRestored, setDraftRestored] = useState(false);
    // 「已存檔」的基準：一開始是伺服器版本，存檔後換成剛送出的內容（存完留在編輯器，不再跳回列表）
    const [saved, setSaved] = useState(() => ({ markdown: blog.markdown, tags: blog.tags }));

    const dirty = markdown !== saved.markdown
        || JSON.stringify(tags) !== JSON.stringify(saved.tags);

    // Restore a local draft on mount if it diverges from the saved blog.
    useEffect(() => {
        const raw = localStorage.getItem(draftKey);
        if (!raw) return;
        try {
            const d = JSON.parse(raw);
            if (typeof d.markdown === 'string' && d.markdown !== blog.markdown) {
                /* eslint-disable react-hooks/set-state-in-effect */
                setMarkdown(d.markdown);
                setTags(Array.isArray(d.tags) ? d.tags : blog.tags);
                setDraftRestored(true);
                /* eslint-enable react-hooks/set-state-in-effect */
            }
        } catch { /* ignore corrupt draft */ }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Persist a debounced draft while dirty; clear it once clean.
    useEffect(() => {
        if (!dirty) {
            localStorage.removeItem(draftKey);
            return;
        }
        const t = setTimeout(() => {
            localStorage.setItem(draftKey, JSON.stringify({ markdown, tags }));
        }, 500);
        return () => clearTimeout(t);
    }, [markdown, tags, dirty, draftKey]);

    // Warn before leaving with unsaved changes.
    useEffect(() => {
        if (!dirty) return;
        const handler = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, [dirty]);

    /** 存檔成功後呼叫：以送出的內容當新基準（存檔期間又改的字仍算未存檔）；
     *  基準一致後 dirty 轉 false，上面的 effect 會自己清掉本機草稿 */
    const markSaved = (sent: { markdown: string; tags: string[] }) => {
        setSaved(sent);
        setDraftRestored(false);
    };

    return { markdown, setMarkdown, tags, setTags, draftRestored, dirty, markSaved };
}
