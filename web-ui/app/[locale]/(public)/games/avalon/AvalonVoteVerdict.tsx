import { useEffect, useEffectEvent } from 'react';
import { useTranslations } from 'use-intl';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import type { VoteResultData } from './avalon-types';

const SHOW_MS = 1900; // 要和 .avalon-verdict 一致

/// 投票代幣翻開後，桌面中央蓋上票數與結果。不擋操作：下一位隊長可以直接開始挑人
export function AvalonVoteVerdict({ result, onDone }: { result: VoteResultData; onDone: () => void }) {
    const t = useTranslations('Avalon');
    const yes = result.votes.filter(v => v.approve).length;
    const close = useEffectEvent(() => onDone());
    useEffect(() => {
        const timer = setTimeout(close, SHOW_MS);
        return () => clearTimeout(timer);
    }, []);

    return (
        <div role="status" className="avalon-verdict pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className={`flex flex-col items-center gap-1 rounded-lg border-2 bg-neutral-950/95 px-5 py-2.5 text-white shadow-xl ${result.approved ? 'border-green-500' : 'border-red-500'}`}>
                <span className="text-lg font-bold">{result.approved ? t('teamApproved') : t('teamRejected')}</span>
                <span className="flex items-center gap-4 font-bold tabular-nums">
                    <span className="flex items-center gap-1.5 text-green-400"><ThumbsUp className="h-4 w-4" />{yes}</span>
                    <span className="flex items-center gap-1.5 text-red-400"><ThumbsDown className="h-4 w-4" />{result.votes.length - yes}</span>
                </span>
            </div>
        </div>
    );
}
