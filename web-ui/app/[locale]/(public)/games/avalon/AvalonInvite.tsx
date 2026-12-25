import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { Check, UserPlus } from 'lucide-react';

/// 邀請朋友：手機開系統分享選單（可直接選 LINE），電腦複製連結。
/// 桌機瀏覽器也有 `navigator.share`，但跳出來的系統視窗比貼上連結難用，所以看指標類型分流
export function AvalonInvite({ invite, roomName }: { invite: string; roomName: string }) {
    const t = useTranslations('Avalon');
    const [copied, setCopied] = useState(false);
    const [manual, setManual] = useState<string | null>(null); // 複製不了：把連結顯示出來自己選

    useEffect(() => {
        if (!copied) return;
        const id = setTimeout(() => setCopied(false), 2000);
        return () => clearTimeout(id);
    }, [copied]);

    const press = async () => {
        const url = `${location.origin}${location.pathname.replace(/\/+$/, '')}?room=${invite}`;
        if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
            try {
                await navigator.share({ text: t('inviteText', { room: roomName }), url });
                return;
            } catch (e) {
                if (e instanceof DOMException && e.name === 'AbortError') return; // 自己按取消
            }
        }
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
        } catch {
            setManual(url);
        }
    };

    return (
        <>
            <button type="button" onClick={() => void press()}
                className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-primary-600 px-4 font-medium text-primary-700 transition-colors hover:bg-primary-50 dark:text-primary-300 dark:hover:bg-primary-950">
                {copied ? <Check className="h-5 w-5" /> : <UserPlus className="h-5 w-5" />}
                <span aria-live="polite">{copied ? t('inviteCopied') : t('inviteFriends')}</span>
            </button>
            {manual && (
                <input readOnly value={manual} aria-label={t('inviteLink')} onFocus={e => e.currentTarget.select()}
                    className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-800 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100" />
            )}
        </>
    );
}
