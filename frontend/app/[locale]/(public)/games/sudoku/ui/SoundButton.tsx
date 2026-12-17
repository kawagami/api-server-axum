"use client";

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { Volume2, VolumeX } from 'lucide-react';
import { sound } from '../../_shared/sound';
import { SECONDARY_BTN } from './styles';

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

/** 靜音開關。偏好與其他遊戲、單字闖關共用；SSR 時讀不到，先當作有聲音 */
export function SoundButton() {
    const t = useTranslations('GameLobby');
    const muted = useSyncExternalStore(subscribe, () => sound.isMuted(), () => false);
    const toggle = () => {
        sound.setMuted(!muted);
        for (const l of listeners) l();
        sound.sudoku('place');
    };
    return (
        <button type="button" onClick={toggle} aria-label={t(muted ? 'soundOn' : 'soundOff')} className={SECONDARY_BTN}>
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
    );
}
