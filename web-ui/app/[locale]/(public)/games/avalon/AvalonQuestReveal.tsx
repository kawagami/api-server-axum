import { useEffect, useEffectEvent, useState, type CSSProperties } from 'react';
import { useTranslations } from 'use-intl';
import { Check, X } from 'lucide-react';
import Image from '@/runtime/image';
import { sound } from '../_shared/sound';
import { AvalonCrest } from './AvalonCrest';
import { AvalonOverlay } from './AvalonOverlay';
import { CARD_ART } from './role-art';

const FIRST_MS = 1450;  // 發牌與洗牌（.avalon-deal，1.3 秒）結束後才翻第一張
const STEP_MS = 600;    // 每張間隔
const RESULT_MS = 350;  // 最後一張翻完到顯示結果
const CLOSE_MS = 1900;  // 顯示結果後自動關閉

/// 失敗卡放在哪幾張：用輪次做確定性的打散。server 只給失敗張數（本來就匿名），
/// 這裡的順序純屬演出，每個人看到的一樣也無妨；不用 Math.random 是為了 render 保持純函式
function cardOrder(size: number, fails: number, round: number): boolean[] {
    const idx = Array.from({ length: size }, (_, i) => i)
        .sort((a, b) => ((a + 1) * 7919 + round * 104729) % 97 - ((b + 1) * 7919 + round * 104729) % 97);
    const failAt = new Set(idx.slice(0, fails));
    return Array.from({ length: size }, (_, i) => !failAt.has(i)); // true = 成功卡
}

/// 任務卡滑進來、洗牌、逐張翻開，最後揭曉成功／失敗。減少動態效果時直接全開。
/// ⚠️ 隊員紋章不能和卡片一對一排齊，也不能從紋章「出牌」：會被看成誰出了哪張
export function AvalonQuestReveal({ round, team, fails, success, onDone }: {
    round: number; team: number[]; fails: number; success: boolean; onDone: () => void;
}) {
    const t = useTranslations('Avalon');
    const size = team.length;
    const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const [shown, setShown] = useState(reduced ? size : 0);
    const [finished, setFinished] = useState(reduced);
    const cards = cardOrder(size, fails, round);

    const flip = useEffectEvent((i: number) => {
        setShown(i + 1);
        if (cards[i]) sound.cardFlip(); else sound.failCard();
    });
    const outcomeSound = useEffectEvent(() => {
        if (success) sound.questSuccess(); else sound.questFail();
    });
    const finish = useEffectEvent(() => {
        setFinished(true);
        outcomeSound();
    });
    const close = useEffectEvent(() => onDone());

    useEffect(() => {
        if (reduced) {
            outcomeSound(); // 減少動態效果：結果一開始就顯示（finished 初值為 true），只補音效
            const timer = setTimeout(close, CLOSE_MS);
            return () => clearTimeout(timer);
        }
        const timers = Array.from({ length: size }, (_, i) => setTimeout(() => flip(i), FIRST_MS + i * STEP_MS));
        const end = FIRST_MS + size * STEP_MS + RESULT_MS;
        timers.push(setTimeout(finish, end));
        timers.push(setTimeout(close, end + CLOSE_MS));
        return () => timers.forEach(clearTimeout);
    }, [reduced, size]);

    const failed = cards.findLastIndex((ok, i) => !ok && i < shown);
    return (
        <AvalonOverlay label={t('questReveal', { n: round + 1 })} onDone={onDone} className="bg-radial from-neutral-950/95 to-black">
            {/* 翻到失敗卡：整個畫面閃一下紅光。換 key 讓第二張失敗再閃一次 */}
            {failed >= 0 && !reduced && <div key={failed} aria-hidden="true" className="avalon-flash pointer-events-none absolute inset-0 bg-radial from-transparent to-red-700" />}
            <h2 className="relative text-xl font-bold">{t('questReveal', { n: round + 1 })}</h2>
            <div aria-hidden="true" className="relative flex justify-center -space-x-1.5">
                {team.map(seat => <AvalonCrest key={seat} seat={seat} className="w-9 text-amber-300 drop-shadow-md" />)}
            </div>
            <div className="relative flex justify-center gap-2 sm:gap-3">
                {cards.map((ok, i) => {
                    const open = i < shown;
                    const Mark = ok ? Check : X;
                    return (
                        <div key={i} style={{ '--to-center': (size - 1) / 2 - i, width: `min(7.5rem, 30svh, calc((100vw - 2rem - ${size - 1} * 0.75rem) / ${size}))` } as CSSProperties}
                            className="avalon-deal aspect-3/4 perspective-distant">
                            <div className={`h-full w-full ${open && !ok && !reduced ? 'fx-shake' : ''}`}>
                                <div className={`avalon-flip relative h-full w-full ${open ? 'rotate-y-180' : ''}`}>
                                    <div className="absolute inset-0 overflow-hidden rounded-lg border-2 border-amber-400/50 shadow-lg backface-hidden">
                                        <Image src={CARD_ART.back} alt="" fill loading="eager" className="object-cover" />
                                    </div>
                                    {/* 翻開前不放正面：從 DOM 或轉場殘影提早看到結果就沒意思了 */}
                                    <div className={`absolute inset-0 rotate-y-180 overflow-hidden rounded-lg border-2 bg-neutral-900 shadow-lg backface-hidden ${ok || !open ? 'border-amber-400' : 'border-red-600 shadow-red-700/70'}`}>
                                        {open && <>
                                            <Image src={ok ? CARD_ART.success : CARD_ART.fail} alt="" fill loading="eager" decoding="sync" className="object-cover" />
                                            <span className={`absolute right-1 bottom-1 flex size-6 items-center justify-center rounded-full text-white shadow-md ${ok ? 'bg-green-700' : 'bg-red-700'}`}>
                                                <Mark className="h-4 w-4" strokeWidth={3} />
                                            </span>
                                        </>}
                                    </div>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
            {/* 正面圖先抓好，翻開那一刻才不會是空的 */}
            <div aria-hidden="true" className="absolute size-px overflow-hidden opacity-0">
                <Image src={CARD_ART.success} alt="" width={1} height={1} loading="eager" />
                <Image src={CARD_ART.fail} alt="" width={1} height={1} loading="eager" />
            </div>
            <p aria-live="polite" className={`relative min-h-10 text-3xl font-bold transition-opacity ${finished ? 'opacity-100' : 'opacity-0'} ${success ? 'text-primary-300' : 'text-red-400'}`}>
                {finished && (success ? t('questSuccess') : t('questFail'))}
            </p>
        </AvalonOverlay>
    );
}
