import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
import useDialog from '@/hooks/useDialog';
import Image from '@/runtime/image';
import { sound } from '../_shared/sound';
import { EVIL_ROLES, type AvalonRole } from './avalon-types';
import { CARD_ART, ROLE_ART } from './role-art';

const THROW_MS = 900;   // 燭光熄滅後才出手
const HIT_MS = 1250;    // 匕首飛行時間要和 .avalon-dagger 一致（350ms）
const FLIP_MS = 2300;   // 刺中後停一拍再翻身分
const CLOSE_MS = 4400;

type Step = 'dark' | 'throw' | 'hit' | 'reveal';

/// 刺殺演出：全場變暗 → 匕首飛向目標 → 停一拍 → 翻出真實身分，播完才出結局遮罩。
/// 純演出，勝負早已由後端決定；點畫面、按鈕或 Esc 都能跳過。減少動態效果時呼叫端直接不掛它
export function AvalonStrike({ name, seat, role, onDone }: {
    name: string; seat: number; role: AvalonRole; onDone: () => void;
}) {
    const t = useTranslations('Avalon');
    const [step, setStep] = useState<Step>('dark');
    const ref = useDialog<HTMLDivElement>(true, onDone);
    const hit = role === 'merlin';
    const revealed = step === 'reveal';

    const go = useEffectEvent((next: Step) => {
        setStep(next);
        if (next === 'throw') sound.daggerThrow();
        else if (next === 'hit') sound.daggerHit();
        else sound.cardFlip();
    });
    const close = useEffectEvent(() => onDone());
    useEffect(() => {
        const timers = [
            setTimeout(() => go('throw'), THROW_MS),
            setTimeout(() => go('hit'), HIT_MS),
            setTimeout(() => go('reveal'), FLIP_MS),
            setTimeout(close, CLOSE_MS),
        ];
        return () => timers.forEach(clearTimeout);
    }, []);

    return (
        // 出手前點畫面不算跳過：刺客剛按完「確認刺殺」，連點兩下會把整段略過
        <div ref={ref} role="dialog" aria-modal="true" aria-label={t('strikeAt', { name })}
            onClick={() => { if (step !== 'dark') onDone(); }}
            className="avalon-dark fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 overflow-hidden bg-radial from-neutral-900 to-black p-4 text-white">
            <div className={step === 'hit' ? 'fx-shake' : undefined}>
                <div className="relative aspect-3/4 h-[min(22rem,52svh)] perspective-distant">
                    <div className={`avalon-flip relative h-full w-full ${revealed ? 'rotate-y-180' : ''}`}>
                        <div className="absolute inset-0 overflow-hidden rounded-xl border-2 border-amber-400/60 shadow-2xl backface-hidden">
                            <Image src={CARD_ART.back} alt="" fill loading="eager" className="object-cover" />
                            <span className="absolute inset-0 m-auto flex size-16 items-center justify-center rounded-full border-2 border-amber-300 bg-neutral-950/85 text-3xl font-bold text-amber-100">{seat + 1}</span>
                        </div>
                        <div className={`absolute inset-0 rotate-y-180 overflow-hidden rounded-xl border-2 shadow-2xl backface-hidden ${hit ? 'border-red-500 shadow-red-700/70' : 'border-amber-400'}`}>
                            {/* sync：背面朝外時瀏覽器不會先解碼，翻到一半會是空框 */}
                            <Image src={ROLE_ART[role].portrait} alt="" fill loading="eager" decoding="sync" className="object-cover" />
                        </div>
                    </div>
                    {step !== 'dark' && <Dagger dropped={revealed && !hit} />}
                </div>
            </div>
            <div aria-live="polite" className="flex min-h-20 flex-col items-center gap-1 text-center">
                <p className="max-w-[90vw] truncate text-lg text-neutral-200">{t('strikeAt', { name })}</p>
                {revealed && (
                    <p className={`animate-fade-in text-3xl font-bold ${EVIL_ROLES.has(role) || hit ? 'text-red-400' : 'text-amber-300'}`}>{t(`role_${role}`)}</p>
                )}
            </div>
            <button type="button" onClick={onDone} className="min-h-11 rounded-lg px-4 text-sm text-neutral-300 transition-colors hover:text-white">
                {t('strikeSkip')}
            </button>
        </div>
    );
}

/// 匕首尖端固定在牌面右上；沒刺中梅林時翻牌後掉下去
function Dagger({ dropped }: { dropped: boolean }) {
    return (
        <div aria-hidden="true" className={`absolute top-[-5%] right-[-6%] h-[52%] rotate-28 transition-[translate,opacity] duration-700 ease-in ${dropped ? 'translate-y-[60svh] opacity-0' : ''}`}>
            <svg viewBox="0 0 60 200" className="avalon-dagger h-full drop-shadow-lg">
                <circle cx="30" cy="10" r="9" fill="#b45309" stroke="#fcd34d" strokeWidth="2" />
                <rect x="24" y="18" width="12" height="46" rx="3" fill="#3f1d0b" />
                <path d="M24 28h12M24 38h12M24 48h12" stroke="#a16207" strokeWidth="2.5" />
                <path d="M4 62q26-8 52 0l-3 11q-23-6-46 0z" fill="#b45309" stroke="#fcd34d" strokeWidth="1.5" />
                <path d="M20 72h10v124z" fill="#e5e7eb" />
                <path d="M40 72h-10v124z" fill="#94a3b8" />
            </svg>
        </div>
    );
}
