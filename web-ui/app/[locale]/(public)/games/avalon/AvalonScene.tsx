import type { ReactNode } from 'react';
import Image from '@/runtime/image';
import { SCENE_ART } from './role-art';

/// 整個阿瓦隆（大廳、等待房、對局）共用的燭光大廳背景。換階段時這層不重掛，背景不會閃。
/// 場景是夜裡，淺色模式也固定用深色：掛 .dark 讓裡面的共用元件（表單、聊天、彈窗、按鈕）一起變深
/// ⚠️ 不要加 isolate／z-index：結局遮罩會被關在裡面，蓋不住網站頂欄
export function AvalonScene({ children }: { children: ReactNode }) {
    return (
        <div className="dark relative mx-auto w-full max-w-5xl text-neutral-100">
            {/* 手機整頁很長，圖只鋪第一個畫面高再淡出，不拉成一整條。圖還沒到時是深色底，字照樣看得清楚 */}
            <div aria-hidden="true" className="absolute inset-0 overflow-hidden bg-neutral-950 sm:rounded-xl">
                <div className="relative h-full max-h-svh">
                    <Image src={SCENE_ART.hall} alt="" fill loading="eager" className="object-cover" />
                    <div className="absolute inset-0 bg-linear-to-b from-black/40 via-black/30 to-neutral-950 desk:to-black/50" />
                </div>
            </div>
            <div className="relative flex min-h-[calc(100svh-120px)] flex-col">{children}</div>
        </div>
    );
}

/// 大廳與等待房的內容欄：墊半透明黑底，說明小字才不會糊在背景上。手機上這欄佔滿整個畫面，墊太深等於沒有背景
export function ScenePanel({ children }: { children: ReactNode }) {
    return <div className="mx-auto w-full max-w-lg flex-1 bg-black/25 sm:bg-black/60">{children}</div>;
}
