import { useState, useRef, useEffect, useDeferredValue, useMemo } from 'react';
import { Link, useRouter } from '@/runtime/router';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { ExternalLink, Loader2, Bold, Italic, Code, Link2, Heading2, Quote, List, Plus, X } from 'lucide-react';
import 'highlight.js/styles/github-dark.css';
import { putBlog } from '@/api/blogs.actions';
import { callAction } from '@/libs/api-error';
import { summarizeUpload, uploadProgressLabel, type UploadProgress } from '@/libs/upload-limits';
import { compressAndUploadEach } from '@/libs/client-image';
import { uploadImageFile } from '@/libs/upload-image';
import { useMarkdownTextarea } from '@/hooks/useMarkdownTextarea';
import { useBlogDraft, type EditableBlog } from './useBlogDraft';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { BreadcrumbLabel } from '@/components/admin/admin-breadcrumb';
import ConfirmDialog from '@/components/confirm-dialog';
import { navigateWithProgress } from '@/components/navigation-progress';
import TagEditorModal from './tag-editor-modal';
import MarkdownImage from './markdown-image';
import { extractHeadings, rehypeBlogTidy } from '@/libs/blog-markdown';
import type { ImageCompressConfig } from '@/libs/image-config';

interface Props {
    id: string;
    blog: EditableBlog;
    allTags: string[];
    compressConfig: ImageCompressConfig;
}

/** 文章標題（第一個標題是 h1 才有）：給 rehypeBlogTidy 換掉空泛的圖片 alt，讓預覽與前台一致 */
function previewTitle(markdown: string): string | undefined {
    const first = extractHeadings(markdown)[0];
    return first?.level === 1 ? first.text : undefined;
}

export default function BlogComponent({ id, blog, allTags, compressConfig }: Props) {
    const router = useRouter();
    const { markdown, setMarkdown, tags, setTags, draftRestored, dirty, markSaved } = useBlogDraft(id, blog);
    const [isSaving, setIsSaving] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    // 最近一次存檔成功的時間；有未存檔變更時不顯示
    const [savedAt, setSavedAt] = useState<Date | null>(null);
    const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [uploadNotice, setUploadNotice] = useState<string | null>(null);
    // 上一批失敗的原檔，給「重試」鈕重送（重送時會重新壓縮）
    const [failedFiles, setFailedFiles] = useState<File[]>([]);
    const [showTagModal, setShowTagModal] = useState(false);
    // 有未存檔變更時被攔下的站內導頁目的地（開確認框）
    const [leaveTo, setLeaveTo] = useState<string | null>(null);
    useLeaveGuard(dirty, setLeaveTo);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const previewRef = useRef<HTMLDivElement>(null);
    const { ref: textareaRef, handlers: editorHandlers, insert: insertAtCursor, wrap, prefix } = useMarkdownTextarea(
        markdown,
        setMarkdown,
        { onImageUpload: handleImageUpload },
    );

    const handleSave = async () => {
        if (isSaving) return;
        // 空白內容不送：否則會直接建出一篇「未命名文章」（新增文章按存檔就中，清單裡多一筆空殼）
        if (!markdown.trim()) {
            setSaveError('內容是空的，寫點東西再存檔');
            textareaRef.current?.focus();
            return;
        }
        setIsSaving(true);
        setSaveError(null);
        try {
            // 文章標題由後端從 markdown 解析，這裡只送 markdown 與 tags。
            // 存完留在編輯器（寫到一半想先存一下不該被帶回列表）；
            // refresh 讓麵包屑標題、圖片清單等伺服器資料跟上，編輯中的內容是 client state 不受影響
            const sent = { markdown, tags };
            const res = await callAction(() => putBlog(id, sent));
            if (!res.ok) {
                setSaveError(res.message ?? '存檔失敗，請再試一次');
                return;
            }
            markSaved(sent);
            setSavedAt(new Date());
            router.refresh();
        } finally {
            setIsSaving(false);
        }
    };

    // Ctrl/⌘+S 存檔：掛在 window，焦點在預覽或標籤按鈕上也能存，且一律擋掉瀏覽器的「另存網頁」
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
                e.preventDefault();
                void handleSave();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    async function handleImageUpload(files: File | FileList | File[] | null) {
        if (!files || isUploading) return;
        const fileArray = files instanceof File ? [files] : Array.from(files);
        if (!fileArray.length) return;
        setIsUploading(true);
        setUploadError(null);
        setUploadNotice(null);
        try {
            // 一張一請求逐張上傳(邊傳邊壓下一張),每張完成即插入 markdown。
            // 一張失敗不中斷整批，失敗的留在 failedFiles 給重試鈕
            const report = await compressAndUploadEach(fileArray, {
                upload: uploadImageFile,
                onProgress: setUploadProgress,
                onUploaded: (image) => insertAtCursor(`![image](${image.url})\n`),
                config: compressConfig,
            });
            const { error, notice } = summarizeUpload(report, fileArray.length);
            setUploadError(error);
            setUploadNotice(notice);
            setFailedFiles(report.failures.map(f => f.file));
        } finally {
            // 沒有 catch：失敗都收在 report 裡；401 由 libs/backend.ts 直接離開頁面，不會丟錯
            setIsUploading(false);
            setUploadProgress(null);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    }

    // Sync preview scroll position to the editor's.
    const handleEditorScroll = () => {
        const ta = textareaRef.current;
        const pv = previewRef.current;
        if (!ta || !pv) return;
        const ratio = ta.scrollTop / (ta.scrollHeight - ta.clientHeight || 1);
        pv.scrollTop = ratio * (pv.scrollHeight - pv.clientHeight);
    };

    // 預覽用延後的值：整份重新解析＋上色的時間隨文章長度變長，跟著每個按鍵同步重畫的話，長文打字會卡。
    // 只延後值不夠，元素也要 memo —— 不然打字那次 render 還是會把（沒變的）預覽整個重畫一次
    const previewMarkdown = useDeferredValue(markdown);
    const title = useMemo(() => previewTitle(previewMarkdown), [previewMarkdown]);
    const preview = useMemo(() => (
        <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            rehypePlugins={[rehypeHighlight, [rehypeBlogTidy, { title }]]}
            urlTransform={(url) => url.startsWith('blob:') || url.startsWith('https://') || url.startsWith('http://') || url.startsWith('/') ? url : ''}
            components={{
                img: ({ src, alt }) => <MarkdownImage src={src} alt={alt} images={blog.images} />,
                // 頁面已有 h1「編輯文章」：預覽的文章標題外觀照舊，語意降一級，整頁才只有一個 h1
                h1: ({ children }) => (
                    <p role="heading" aria-level={2} className="text-[2.25em] font-extrabold leading-[1.11] mt-0 mb-[0.89em] text-neutral-900 dark:text-white">
                        {children}
                    </p>
                ),
            }}
        >
            {previewMarkdown}
        </ReactMarkdown>
    ), [previewMarkdown, title, blog.images]);

    const toolBtn = "p-2 rounded-sm text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors";

    return (
        <>
            <BreadcrumbLabel label={title || (blog.markdown ? '未命名文章' : '新文章')} />
            <div className="lg:h-[calc(100svh-224px)] w-full flex flex-col">
                {draftRestored && (
                    <p className="text-primary-700 dark:text-primary-400 text-sm text-center mt-2">已從本機草稿復原未存檔內容</p>
                )}
                {saveError && <p role="alert" className="text-red-600 dark:text-red-400 text-sm text-center mt-2">{saveError}</p>}
                {uploadError && <p className="text-red-600 dark:text-red-400 text-sm text-center mt-2">{uploadError}</p>}
                {uploadNotice && <p className="text-amber-700 dark:text-amber-400 text-sm text-center mt-2">{uploadNotice}</p>}
                <div className="flex flex-wrap items-center m-4 gap-2">
                    <button
                        onClick={handleSave}
                        disabled={isSaving}
                        title="Ctrl+S"
                        className={`px-6 py-2 font-semibold rounded-lg shadow-md transition-colors ${isSaving
                            ? 'bg-neutral-400 text-neutral-700 cursor-not-allowed'
                            : 'bg-primary-700 text-white hover:bg-primary-800'}`}
                    >
                        {isSaving ? (
                            <span className="flex items-center gap-1"><Loader2 className="w-4 h-4 animate-spin" />存檔中…</span>
                        ) : '存檔'}
                    </button>
                    <button
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isSaving || isUploading}
                        className="px-6 py-2 font-semibold border border-primary-600 text-primary-700 dark:text-primary-300 rounded-lg hover:bg-primary-50 dark:hover:bg-primary-900/30 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 transition-colors"
                    >
                        {isUploading && <Loader2 className="w-4 h-4 animate-spin" />}
                        {isUploading ? uploadProgressLabel(uploadProgress) : '上傳圖片'}
                    </button>
                    {failedFiles.length > 0 && !isUploading && (
                        <button
                            onClick={() => handleImageUpload(failedFiles)}
                            disabled={isSaving}
                            className="px-6 py-2 font-semibold border border-primary-600 text-primary-700 dark:text-primary-300 rounded-lg hover:bg-primary-50 dark:hover:bg-primary-900/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                        >
                            重試失敗的 {failedFiles.length} 張
                        </button>
                    )}
                    {/* 還沒存過的新文章、隱藏的文章沒有公開頁 */}
                    {blog.markdown && !blog.hidden && (
                        <Link
                            href={`/zh-TW/blogs/${id}`}
                            target="_blank"
                            title="在新分頁看公開頁（已存檔的版本）"
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm text-primary-700 dark:text-primary-300 hover:underline"
                        >
                            <ExternalLink className="w-4 h-4" />
                            看公開頁
                        </Link>
                    )}
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => handleImageUpload(e.target.files)}
                    />
                    <span role="status" className="ml-auto text-sm text-neutral-500 dark:text-neutral-400">
                        {dirty
                            ? '有未存檔的變更'
                            : savedAt && `已存檔 ${savedAt.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`}
                    </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 px-4 mb-2">
                    {tags.map((tag) => (
                        <span
                            key={tag}
                            className="flex items-center gap-1 bg-primary-50 dark:bg-primary-900/40 border border-primary-200 dark:border-primary-800 rounded-lg pl-2.5 pr-1 py-0.5 text-sm text-neutral-700 dark:text-neutral-200"
                        >
                            {tag}
                            <button
                                onClick={() => setTags(tags.filter((t) => t !== tag))}
                                aria-label={`移除 ${tag}`}
                                className="p-1.5 rounded-sm text-neutral-500 dark:text-neutral-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                            >
                                <X size={14} />
                            </button>
                        </span>
                    ))}
                    <button
                        onClick={() => setShowTagModal(true)}
                        className="flex items-center gap-1 px-2.5 py-0.5 text-sm rounded-lg border border-dashed border-neutral-300 dark:border-neutral-600 text-neutral-500 dark:text-neutral-400 hover:border-primary-400 hover:text-primary-700 dark:hover:text-primary-300 transition-colors"
                    >
                        <Plus size={14} /> 編輯標籤
                    </button>
                </div>

                <div className="flex flex-wrap items-center gap-1 px-4 mb-2 border-b border-neutral-200 dark:border-neutral-700 pb-2">
                    <button type="button" title="粗體" className={toolBtn} onClick={() => wrap('**', '**', '粗體')}><Bold className="w-4 h-4" /></button>
                    <button type="button" title="斜體" className={toolBtn} onClick={() => wrap('*', '*', '斜體')}><Italic className="w-4 h-4" /></button>
                    <button type="button" title="行內碼" className={toolBtn} onClick={() => wrap('`', '`', 'code')}><Code className="w-4 h-4" /></button>
                    <button type="button" title="連結" className={toolBtn} onClick={() => wrap('[', '](url)', '文字')}><Link2 className="w-4 h-4" /></button>
                    <button type="button" title="標題" className={toolBtn} onClick={() => prefix('## ')}><Heading2 className="w-4 h-4" /></button>
                    <button type="button" title="引用" className={toolBtn} onClick={() => prefix('> ')}><Quote className="w-4 h-4" /></button>
                    <button type="button" title="清單" className={toolBtn} onClick={() => prefix('- ')}><List className="w-4 h-4" /></button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 px-4 flex-1 min-h-0">
                    <div className="relative h-full min-h-75">
                        <textarea
                            ref={textareaRef}
                            value={markdown}
                            onChange={(e) => setMarkdown(e.target.value)}
                            onScroll={handleEditorScroll}
                            {...editorHandlers}
                            className="w-full h-full p-4 rounded-sm border border-neutral-300 font-mono resize-none dark:bg-neutral-800 dark:text-white dark:border-neutral-600"
                            aria-label="Markdown 內容"
                            placeholder="輸入 Markdown 內容…"
                        />
                    </div>
                    <div ref={previewRef} className="p-4 h-full min-h-75 overflow-auto border border-neutral-300 bg-white dark:bg-neutral-800 dark:text-white rounded-sm prose max-w-none dark:prose-invert prose-code:before:content-none prose-code:after:content-none">
                        {preview}
                    </div>
                </div>
            </div>

            {leaveTo && (
                <ConfirmDialog
                    title="離開編輯器？"
                    confirmLabel="離開"
                    onConfirm={() => {
                        setLeaveTo(null);
                        navigateWithProgress(() => router.push(leaveTo));
                    }}
                    onClose={() => setLeaveTo(null)}
                >
                    {blog.markdown
                        ? '還有未存檔的變更。離開後下次打開這篇會從本機草稿復原，但不會送到伺服器。'
                        : '這篇新文章還沒存檔過，離開後內容會遺失。'}
                </ConfirmDialog>
            )}

            {showTagModal && (
                <TagEditorModal
                    tags={tags}
                    allTags={allTags}
                    onTagsChange={setTags}
                    onClose={() => setShowTagModal(false)}
                />
            )}
        </>
    );
}
