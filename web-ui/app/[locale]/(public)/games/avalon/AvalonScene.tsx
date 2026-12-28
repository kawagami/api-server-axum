import type { ReactNode } from 'react';
import Image from '@/runtime/image';
import { SCENE_ART } from './role-art';

// 背景圖裡蠟燭的位置（圖寬高的 %）與光暈大小（圖寬的 %）。換 hall.webp 要重新量
const CANDLES = [
    [10.9, 45.6, 11], [13.9, 60, 15], [29.5, 53.3, 8], [40.4, 63, 8], [45.8, 53.5, 9],
    [66.7, 53, 9], [70, 63, 8], [76, 52.6, 8], [86.8, 59.5, 15], [89.2, 42.3, 11],
] as const;
// 灰塵：左邊起點 %、起點高度 %、秒數。寫死而不是亂數，預先產生的 HTML 與瀏覽器畫的才會一樣
const DUST = [
    [6, 88, 19], [15, 60, 23], [24, 95, 17], [33, 72, 26], [42, 90, 21], [51, 55, 24],
    [59, 82, 18], [68, 98, 25], [76, 66, 20], [84, 92, 22], [91, 74, 27], [97, 58, 19],
] as const;
// 任務每失敗一次大廳暗一階（第 3 次就結束了）
const DARKNESS = ['opacity-0', 'opacity-35', 'opacity-60', 'opacity-60'];

/// 整個阿瓦隆（大廳、等待房、對局）共用的燭光大廳背景。換階段時這層不重掛，背景不會閃。
/// 場景是夜裡，淺色模式也固定用深色：掛 .dark 讓裡面的共用元件（表單、聊天、彈窗、按鈕）一起變深
/// ⚠️ 不要加 isolate／z-index：結局遮罩會被關在裡面，蓋不住網站頂欄
/// 燭火與灰塵整局都在跑：只准動 opacity／transform（不重畫、交給合成器），不用 canvas 或計時器；
/// 分頁在背景時瀏覽器自己會停，減少動態效果時由 globals.css 關掉
export function AvalonScene({ fails = 0, children }: { fails?: number; children: ReactNode }) {
    return (
        <div className="hide-theme-background dark relative mx-auto w-full max-w-5xl text-neutral-100">
            {/* 手機整頁很長，圖只鋪第一個畫面高再淡出，不拉成一整條。圖還沒到時是深色底，字照樣看得清楚 */}
            <div aria-hidden="true" className="absolute inset-0 overflow-hidden bg-neutral-950 sm:rounded-xl">
                <div className="@container-size relative h-full max-h-svh overflow-hidden">
                    {/* 自己算 cover 的大小（圖是 16:9）而不是 object-cover：光暈才能用圖的 % 對準蠟燭 */}
                    <div className="absolute top-1/2 left-1/2 aspect-video w-[max(100cqw,177.78cqh)] -translate-x-1/2 -translate-y-1/2">
                        <Image src={SCENE_ART.hall} alt="" fill loading="eager" />
                        {CANDLES.map(([x, y, size], i) => (
                            <span key={i} style={{ left: `${x}%`, top: `${y}%`, width: `${size}%`, animationDuration: `${2.6 + (i % 4) * 0.7}s`, animationDelay: `${i * -0.9}s` }}
                                className="avalon-candle absolute aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full" />
                        ))}
                    </div>
                    {DUST.map(([x, y, sec], i) => (
                        <span key={i} style={{ left: `${x}%`, top: `${y}%`, animationDuration: `${sec}s`, animationDelay: `${i * -3.7}s` }}
                            className="avalon-dust absolute size-1 rounded-full bg-amber-200" />
                    ))}
                    {/* 失敗後等任務卡翻完才變暗，不搶先透露結果 */}
                    <div className={`absolute inset-0 bg-black transition-opacity duration-2000 ${fails ? 'delay-5000' : ''} ${DARKNESS[fails] ?? DARKNESS[3]}`} />
                    <div className="absolute inset-0 bg-linear-to-b from-black/40 via-black/30 to-neutral-950 desk:to-black/50" />
                </div>
                {/* 桌機的大廳有說明文字，比一屏長：圖的最後 120px 淡出，不然底下會切一條線。一屏高的對局畫面碰不到這段 */}
                <div className="absolute inset-x-0 top-[calc(100svh-120px)] h-30 bg-linear-to-b from-transparent to-neutral-950" />
            </div>
            <div className="relative flex min-h-[calc(100svh-120px)] flex-col">{children}</div>
        </div>
    );
}

/// 大廳與等待房的內容欄：墊半透明黑底，說明小字才不會糊在背景上。手機上這欄佔滿整個畫面，墊太深等於沒有背景
export function ScenePanel({ children }: { children: ReactNode }) {
    return <div className="mx-auto w-full max-w-lg flex-1 bg-black/25 sm:bg-black/60">{children}</div>;
}
