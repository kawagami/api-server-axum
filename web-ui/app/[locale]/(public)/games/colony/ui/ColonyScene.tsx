import { useEffect, useRef, type PointerEvent } from 'react';
import { useTranslations } from 'use-intl';
import type { ColonyState } from '../engine/state';
import { SCENE_H, SCENE_W, sceneModel } from './scene';
import { SceneRenderer } from './SceneRenderer';

/**
 * 殖民地全景（純裝飾，內容與下方清單相同）：建築依數量畫出來、殖民者走到正在做事的地方，
 * 天色跟著時間、地面跟著季節。只讀狀態，不改任何東西。
 */
export function ColonyScene({ state }: { state: ColonyState }) {
    const t = useTranslations('Colony');
    const canvas = useRef<HTMLCanvasElement>(null);
    const renderer = useRef<SceneRenderer | null>(null);

    useEffect(() => {
        if (!canvas.current) return;
        const r = new SceneRenderer(canvas.current);
        renderer.current = r;
        return () => {
            r.dispose();
            renderer.current = null;
        };
    }, []);

    // 要排在建立 renderer 的 effect 後面，第一次才有東西可畫
    useEffect(() => {
        renderer.current?.setModel(sceneModel(state));
    }, [state]);

    const point = (e: PointerEvent<HTMLCanvasElement>) => {
        const box = e.currentTarget.getBoundingClientRect();
        renderer.current?.point({ x: e.clientX - box.left, y: e.clientY - box.top });
    };

    return (
        <canvas
            ref={canvas}
            width={SCENE_W}
            height={SCENE_H}
            style={{ aspectRatio: `${SCENE_W} / ${SCENE_H}` }}
            className="block w-full rounded-xl border border-neutral-200 dark:border-neutral-700"
            role="img"
            aria-label={t('sceneLabel')}
            onPointerMove={point}
            onPointerDown={point}
            onPointerLeave={e => { if (e.pointerType === 'mouse') renderer.current?.point(null); }}
        />
    );
}
