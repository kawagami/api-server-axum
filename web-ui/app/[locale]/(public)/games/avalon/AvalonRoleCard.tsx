import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { Fingerprint } from 'lucide-react';
import Modal from '@/components/modal';
import Image from '@/runtime/image';
import { sound } from '../_shared/sound';
import { EVIL_ROLES, type AvalonRole } from './avalon-types';
import { CARD_ART, ROLE_ART, SCENE_ART } from './role-art';

/// 角色卡正面：立繪鋪滿，字壓在下方的暗色漸層上。好人金框、壞人紅框
function RoleFace({ role, knownHint, compact = false }: { role: AvalonRole; knownHint: string; compact?: boolean }) {
    const t = useTranslations('Avalon');
    const evil = EVIL_ROLES.has(role);
    return (
        <div className={`relative flex h-full w-full flex-col justify-end overflow-hidden rounded-xl border-2 bg-neutral-950 text-center text-white shadow-lg ${evil
            ? 'border-red-700 shadow-red-950/50' : 'border-amber-400/80 shadow-amber-950/40'}`}>
            <Image src={ROLE_ART[role].portrait} alt="" fill loading="eager" draggable={false} className="object-cover object-top" />
            <div className={`relative bg-linear-to-t from-black via-black/75 to-transparent ${compact ? 'px-1.5 pt-6 pb-1.5' : 'px-4 pt-14 pb-4'}`}>
                <p className={`font-bold ${compact ? 'text-base leading-tight' : 'text-2xl'}`}>{t(`role_${role}`)}</p>
                <p className={`text-xs font-medium ${evil ? 'text-red-300' : 'text-amber-200'}`}>{evil ? t('sideEvil') : t('sideGood')}</p>
                <p className={compact ? 'text-xs leading-tight' : 'mt-1 text-sm'}>{knownHint}</p>
            </div>
        </div>
    );
}

/// 角色卡背面（蓋著）
function RoleBack({ label, compact = false }: { label: string; compact?: boolean }) {
    return (
        <div className="relative flex h-full w-full flex-col justify-end overflow-hidden rounded-xl border-2 border-amber-400/50 bg-neutral-950 text-amber-100 shadow-lg shadow-amber-950/40">
            <Image src={CARD_ART.back} alt="" fill loading="eager" draggable={false} className="object-cover" />
            <p className={`relative flex items-center justify-center gap-1 bg-linear-to-t from-black via-black/75 to-transparent font-medium ${compact ? 'px-1.5 pt-6 pb-2 text-xs' : 'px-4 pt-12 pb-4 text-base'}`}>
                <Fingerprint className={`flex-none ${compact ? 'h-4 w-4' : 'h-5 w-5'}`} />{label}
            </p>
        </div>
    );
}

/// 開局揭示：先蓋著，點一下翻開，看完按「記住了」關掉
export function RoleIntro({ role, knownHint, onDone }: { role: AvalonRole; knownHint: string; onDone: () => void }) {
    const t = useTranslations('Avalon');
    const [open, setOpen] = useState(false);
    return (
        <Modal label={t('youAre')} onClose={onDone} surface="public" backdrop="blur" className="flex flex-col items-center gap-4 p-5">
            <h2 className="text-lg font-bold text-neutral-800 dark:text-neutral-100">{t('introTitle')}</h2>
            <button type="button"
                onClick={() => { if (!open) { sound.warmup(); sound.cardFlip(); setOpen(true); } }}
                className="aspect-3/4 h-[min(24rem,58svh)]" aria-label={open ? t(`role_${role}`) : t('tapToReveal')}>
                {open
                    ? <div key="face" className="piece-flip h-full w-full"><RoleFace role={role} knownHint={knownHint} /></div>
                    : <RoleBack label={t('tapToReveal')} />}
            </button>
            <button type="button" onClick={onDone} disabled={!open}
                className="rounded-lg bg-primary-700 px-6 py-2 font-medium text-white transition-colors hover:bg-primary-800 disabled:opacity-40">
                {t('gotIt')}
            </button>
        </Modal>
    );
}

/// 對局中的小角色卡：平常蓋著，按住才翻開（面對面玩不怕被旁邊的人瞄到）。鍵盤按住 Space / Enter 也可以
export function RolePeek({ role, knownHint }: { role: AvalonRole; knownHint: string }) {
    const t = useTranslations('Avalon');
    const [peek, setPeek] = useState(false);
    const show = () => setPeek(true);
    const hide = () => setPeek(false);
    // 先下載：不然第一次翻開會閃一下空白。這個元件整局都在，開局揭示與接回座位都涵蓋到
    useEffect(() => {
        for (const src of [ROLE_ART[role].portrait, CARD_ART.success, CARD_ART.fail, SCENE_ART.good, SCENE_ART.evil]) new window.Image().src = src;
    }, [role]);
    return (
        <button type="button"
            onPointerDown={show} onPointerUp={hide} onPointerLeave={hide} onPointerCancel={hide}
            onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); show(); } }}
            onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') hide(); }}
            onBlur={hide}
            onContextMenu={e => e.preventDefault()}
            aria-label={t('holdToPeek')}
            className="h-40 w-28 flex-none touch-none select-none sm:h-44 sm:w-36">
            {peek ? <RoleFace role={role} knownHint={knownHint} compact /> : <RoleBack label={t('holdToPeek')} compact />}
        </button>
    );
}
