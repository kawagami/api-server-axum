import { useState, useEffect, useEffectEvent, useRef } from 'react';
import { Link, usePathname } from '@/i18n/navigation';
import ThemeButton from "@/components/theme-button";
import KawaLogo from "@/components/kawa-logo";
import { logout as logoutAction } from '@/libs/logout';
import useLogout from '@/hooks/useLogout';
import { PublicPendingButton } from '@/components/pending-button';
import { User, ChevronDown, X, Menu } from 'lucide-react';
import { useTranslations } from 'use-intl';
import LocaleSwitcher from '@/components/locale-switcher';
import { TOOLS, GAMES, MEMBER_LINKS, filterNavByFeatures } from '@/libs/site-nav';
import { isFeatureEnabled } from '@/libs/enabled-features';

import type { UserColorMode } from "@/libs/color-mode";

interface HeaderProps {
    member: { id: string } | null
    colorMode: UserColorMode
    defaultIsDark: boolean | null
    // instance 功能開關（resolveEnabledFeatures 結果，null = 全開），關閉的功能不出現在導航
    enabledFeatures: string[] | null
}

// 桌面導覽從 lg（1024）起才出現，以下用漢堡選單：md（768）就展開的話，820px 寬時語言切換被擠成「繁／中」兩行，
// 日文版在 768～1024、英文版在 768～820 整排超出畫面。
// lg～xl 每項左右只留 px-2.5，日文版在 1024 才放得下；xl 起恢復 px-4
const navLinkClass = "block px-2.5 xl:px-4 rounded-sm hover:text-primary-700 dark:hover:text-primary-300 hover:underline underline-offset-4 whitespace-nowrap";
const navTriggerClass = navLinkClass.replace('block', 'inline-flex items-center gap-1');
const activeNavClass = "text-primary-700 dark:text-primary-300 font-medium";
const dropdownItemClass = "flex items-center gap-2 px-4 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-700";
const mobileItemClass = "px-4 py-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800";

function DesktopDropdown({ isOpen, align = 'left', children }: { isOpen: boolean; align?: 'left' | 'right'; children: React.ReactNode }) {
    return (
        <div
            className={`absolute ${align === 'left' ? 'left-0' : 'right-0'} mt-1 bg-white dark:bg-neutral-800 shadow-lg rounded-md overflow-hidden z-10 min-w-30
                origin-top transition-all duration-150 ease-out motion-reduce:transition-none
                ${isOpen ? "opacity-100 translate-y-0 visible" : "opacity-0 -translate-y-1 invisible"}`}
        >
            {children}
        </div>
    );
}

/**
 * 桌面下拉：滑鼠移入開、移出關；點按鈕切換（鍵盤 Enter / 觸控）。
 * 不能用 onMouseEnter + onClick toggle：滑鼠移到按鈕上先打開，緊接著那一下 click 又切回關閉，
 * 用滑鼠「點」選單鈕反而關掉；平板（lg 以上走桌面導覽，例如橫放）點一下會先模擬 mouseenter 再 click，
 * 選單永遠打不開 —— 會員選單整顆就是按鈕，登入後的平板使用者連登出都找不到。
 * 所以只認 pointerType === 'mouse' 的移入移出，且移入剛打開時的第一下 click 保持開啟（再點才關）。
 * 行動選單裡的「工具／遊戲」展開共用同一個 open 狀態，那邊直接用 setOpen 切換。
 */
function useHoverMenu() {
    const [open, setOpen] = useState(false);
    const hoverOpened = useRef(false);
    const hoverProps = {
        onPointerEnter: (e: React.PointerEvent) => {
            if (e.pointerType !== 'mouse') return;
            hoverOpened.current = true;
            setOpen(true);
        },
        onPointerLeave: (e: React.PointerEvent) => {
            if (e.pointerType !== 'mouse') return;
            hoverOpened.current = false;
            setOpen(false);
        },
    };
    const toggle = () => {
        if (hoverOpened.current) {
            hoverOpened.current = false;
            setOpen(true);
        } else {
            setOpen(o => !o);
        }
    };
    return { open, setOpen, hoverProps, toggle };
}

export default function Header({ member, colorMode, defaultIsDark, enabledFeatures }: HeaderProps) {
    const [isOpen, setIsOpen] = useState(false);
    const resourcesMenu = useHoverMenu();
    const gamesMenu = useHoverMenu();
    const memberMenu = useHoverMenu();
    const { open: isResourcesOpen, setOpen: setIsResourcesOpen } = resourcesMenu;
    const { open: isGamesOpen, setOpen: setIsGamesOpen } = gamesMenu;
    const { open: isMemberOpen, setOpen: setIsMemberOpen } = memberMenu;
    // 點按鈕切換時先收掉另外兩個：觸控沒有「移出」，不收的話會兩個下拉疊在一起
    const toggleOnly = (menu: ReturnType<typeof useHoverMenu>) => () => {
        for (const m of [resourcesMenu, gamesMenu, memberMenu]) if (m !== menu) m.setOpen(false);
        menu.toggle();
    };
    const t = useTranslations('Header');
    const { pending: loggingOut, failed: logoutFailed, logout } = useLogout(logoutAction);
    // 登出期間撐開：滑鼠一移開選單就收掉的話，「登出中…」也跟著不見，等於沒有回饋
    const memberMenuShown = isMemberOpen || loggingOut;
    // ThemeButton 前後台共用、拿不到 intl context，文案由這裡餵進去
    const themeLabels = {
        light: t('colorModeLight'),
        dark: t('colorModeDark'),
        auto: t('colorModeAuto'),
    };
    const pathname = usePathname();
    // 瀏覽器上一頁／下一頁換頁時沒有點到選單裡的連結，不收的話新頁面會被選單蓋著
    const [menuPath, setMenuPath] = useState(pathname);
    if (menuPath !== pathname) {
        setMenuPath(pathname);
        setIsOpen(false);
    }
    const navRef = useRef<HTMLElement>(null);
    const mobileNavRef = useRef<HTMLElement>(null);
    const hamburgerRef = useRef<HTMLButtonElement>(null);

    const showBlog = isFeatureEnabled(enabledFeatures, 'blog');
    const showVocab = isFeatureEnabled(enabledFeatures, 'vocab');
    // hub 連結顯示與否跟著剩餘項目走（tools 關但 roster 開時，/tools index 仍有東西可看）
    const tools = filterNavByFeatures(TOOLS, enabledFeatures);
    const games = filterNavByFeatures(GAMES, enabledFeatures);
    const memberLinks = filterNavByFeatures(MEMBER_LINKS, enabledFeatures);

    const isBlogActive = pathname.startsWith('/blogs');
    const isVocabActive = pathname.startsWith('/vocab');
    const isAboutActive = pathname.startsWith('/about');
    const isToolsActive = pathname.startsWith('/tools');
    const isGamesActive = pathname.startsWith('/games');

    const closeAll = () => {
        setIsOpen(false);
        setIsResourcesOpen(false);
        setIsGamesOpen(false);
        setIsMemberOpen(false);
    };

    const closeDesktopDropdowns = () => {
        setIsResourcesOpen(false);
        setIsGamesOpen(false);
        setIsMemberOpen(false);
    };

    // 監聽器裡叫的關閉函式每次 render 都是新的（setter 來自 useHoverMenu），走 effect event 免得重掛監聽
    const onEscape = useEffectEvent(() => closeAll());
    const onOutside = useEffectEvent(() => closeDesktopDropdowns());

    // Escape 關閉所有選單；點桌面 nav 外部關閉下拉（行動選單有自己的 backdrop）
    useEffect(() => {
        if (!isOpen && !isResourcesOpen && !isGamesOpen && !isMemberOpen) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onEscape(); };
        const onPointerDown = (e: PointerEvent) => {
            if (isOpen) return; // 行動選單開啟時交給 backdrop 處理
            if (navRef.current && !navRef.current.contains(e.target as Node)) {
                onOutside();
            }
        };
        window.addEventListener('keydown', onKey);
        document.addEventListener('pointerdown', onPointerDown);
        return () => {
            window.removeEventListener('keydown', onKey);
            document.removeEventListener('pointerdown', onPointerDown);
        };
    }, [isOpen, isResourcesOpen, isGamesOpen, isMemberOpen]);

    // 行動選單是覆蓋整頁的 overlay，焦點必須關在裡面，否則 Tab 會跑到被遮住的頁面上
    useEffect(() => {
        const node = mobileNavRef.current;
        const hamburger = hamburgerRef.current;
        if (!isOpen || !node) return;
        const SELECTOR = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';
        const focusables = () =>
            Array.from(node.querySelectorAll<HTMLElement>(SELECTOR)).filter(el => el.offsetParent !== null);
        focusables()[0]?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Tab') return;
            const items = focusables();
            if (items.length === 0) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        };
        node.addEventListener('keydown', onKey);
        return () => {
            node.removeEventListener('keydown', onKey);
            // 關閉後把焦點還給漢堡鈕，鍵盤操作才不會掉回頁面最頂端
            hamburger?.focus();
        };
    }, [isOpen]);

    return (
        <>
            {/* sticky：全站捲動一律由 body 負責，導航必須一直在（頁面不要自己開內捲區） */}
            <header className="sticky top-0 z-50 min-h-12.5 flex items-center justify-between px-4 bg-primary-50/85 dark:bg-primary-950/85 backdrop-blur-xs">
                <div className="flex items-center shrink-0">
                    <Link href="/" className="block px-2" aria-label={t('backToHome')} onClick={closeAll}>
                        <KawaLogo width={100} height={40} />
                    </Link>
                </div>

                {/* Desktop nav */}
                <nav ref={navRef} className="hidden lg:flex items-center gap-1 xl:gap-2">
                    {showBlog && <Link href="/blogs" aria-label={t('blog')} className={`${navLinkClass} ${isBlogActive ? activeNavClass : ''}`}>{t('blog')}</Link>}
                    {showVocab && <Link href="/vocab" aria-label={t('vocab')} className={`${navLinkClass} ${isVocabActive ? activeNavClass : ''}`}>{t('vocab')}</Link>}
                    {tools.length > 0 && <div
                        className="relative"
                        {...resourcesMenu.hoverProps}
                    >
                        <span className={`${navTriggerClass} ${isToolsActive ? activeNavClass : ''}`}>
                            <Link href="/tools" aria-label={t('tools')} className="rounded-sm" onClick={closeDesktopDropdowns}>
                                {t('tools')}
                            </Link>
                            <button
                                aria-label={t('openToolsMenu')}
                                aria-expanded={isResourcesOpen}
                                onClick={toggleOnly(resourcesMenu)}
                                className="-m-1.5 rounded-sm p-1.5"
                            >
                                <ChevronDown size={14} className={`transition-transform duration-200 motion-reduce:transition-none ${isResourcesOpen ? 'rotate-180' : ''}`} />
                            </button>
                        </span>
                        <DesktopDropdown isOpen={isResourcesOpen}>
                            {tools.map(({ href, labelKey }) => (
                                <Link key={href} href={href} tabIndex={isResourcesOpen ? 0 : -1} className={dropdownItemClass} onClick={() => setIsResourcesOpen(false)}>
                                    {t(labelKey)}
                                </Link>
                            ))}
                        </DesktopDropdown>
                    </div>}
                    {games.length > 0 && <div
                        className="relative"
                        {...gamesMenu.hoverProps}
                    >
                        <span className={`${navTriggerClass} ${isGamesActive ? activeNavClass : ''}`}>
                            <Link href="/games" aria-label={t('games')} className="rounded-sm" onClick={closeDesktopDropdowns}>
                                {t('games')}
                            </Link>
                            <button
                                aria-label={t('openGamesMenu')}
                                aria-expanded={isGamesOpen}
                                onClick={toggleOnly(gamesMenu)}
                                className="-m-1.5 rounded-sm p-1.5"
                            >
                                <ChevronDown size={14} className={`transition-transform duration-200 motion-reduce:transition-none ${isGamesOpen ? 'rotate-180' : ''}`} />
                            </button>
                        </span>
                        <DesktopDropdown isOpen={isGamesOpen}>
                            {games.map(({ href, labelKey }) => (
                                <Link key={href} href={href} tabIndex={isGamesOpen ? 0 : -1} className={dropdownItemClass} onClick={() => setIsGamesOpen(false)}>
                                    {t(labelKey)}
                                </Link>
                            ))}
                        </DesktopDropdown>
                    </div>}
                    <Link href="/about" aria-label={t('about')} className={`${navLinkClass} ${isAboutActive ? activeNavClass : ''}`}>{t('about')}</Link>
                    <LocaleSwitcher />
                    <ThemeButton initialMode={colorMode} defaultIsDark={defaultIsDark} labels={themeLabels} />
                    {member ? (
                        <div
                            className="relative"
                            {...memberMenu.hoverProps}
                        >
                            <button
                                className="flex items-center gap-1 px-4 rounded-sm hover:text-primary-700 dark:hover:text-primary-300"
                                aria-label={t('openMemberMenu')}
                                aria-expanded={memberMenuShown}
                                onClick={toggleOnly(memberMenu)}
                            >
                                <User size={16} />
                                <ChevronDown size={14} className={`transition-transform duration-200 motion-reduce:transition-none ${memberMenuShown ? 'rotate-180' : ''}`} />
                            </button>
                            <DesktopDropdown isOpen={memberMenuShown} align="right">
                                {memberLinks.map(({ href, labelKey, icon: Icon }) => (
                                    <Link key={href} href={href} tabIndex={memberMenuShown ? 0 : -1} className={`${dropdownItemClass} text-sm`} onClick={() => setIsMemberOpen(false)}>
                                        <Icon size={14} />
                                        {t(labelKey)}
                                    </Link>
                                ))}
                                <PublicPendingButton
                                    onClick={logout}
                                    pending={loggingOut}
                                    pendingLabel={t('loggingOut')}
                                    tabIndex={memberMenuShown ? 0 : -1}
                                    className={`w-full ${dropdownItemClass} text-sm text-red-600 dark:text-red-400`}
                                >
                                    {t('logout')}
                                </PublicPendingButton>
                                {logoutFailed && <p role="alert" className="px-4 pb-2 text-xs text-red-600 dark:text-red-400">{t('logoutFailed')}</p>}
                            </DesktopDropdown>
                        </div>
                    ) : (
                        <Link href="/login" className={navLinkClass}>{t('login')}</Link>
                    )}
                </nav>

                {/* Mobile hamburger */}
                <button
                    ref={hamburgerRef}
                    className="lg:hidden p-2 rounded-sm"
                    onClick={() => setIsOpen(o => !o)}
                    aria-label={isOpen ? t('closeMenu') : t('openMenu')}
                    aria-expanded={isOpen}
                    aria-controls="mobile-nav"
                >
                    {isOpen ? <X size={24} /> : <Menu size={24} />}
                </button>
            </header>

            {/* Mobile nav overlay */}
            {isOpen && (
                <>
                    <div className="lg:hidden fixed inset-0 z-30 bg-black/40" onClick={closeAll} aria-hidden="true" />
                    <nav
                        id="mobile-nav"
                        ref={mobileNavRef}
                        className="lg:hidden fixed top-12.5 left-0 right-0 z-40 max-h-[calc(100svh-(--spacing(12.5)))] overflow-y-auto bg-white dark:bg-neutral-900 shadow-lg border-t border-neutral-200 dark:border-neutral-700 flex flex-col p-4 gap-1"
                    >
                        {showBlog && <Link href="/blogs" className={`${mobileItemClass} ${isBlogActive ? activeNavClass : ''}`} onClick={closeAll}>{t('blog')}</Link>}
                        {showVocab && <Link href="/vocab" className={`${mobileItemClass} ${isVocabActive ? activeNavClass : ''}`} onClick={closeAll}>{t('vocab')}</Link>}

                        {tools.length > 0 && <>
                            <div className="flex items-center">
                                <Link href="/tools" className={`${mobileItemClass} flex-1 ${isToolsActive ? activeNavClass : ''}`} onClick={closeAll}>
                                    {t('tools')}
                                </Link>
                                <button
                                    className={mobileItemClass}
                                    aria-label={t('openToolsMenu')}
                                    aria-expanded={isResourcesOpen}
                                    onClick={() => setIsResourcesOpen(o => !o)}
                                >
                                    <ChevronDown size={14} className={`transition-transform ${isResourcesOpen ? 'rotate-180' : ''}`} />
                                </button>
                            </div>
                            {isResourcesOpen && (
                                <div className="ml-4 flex flex-col gap-1">
                                    {tools.map(({ href, labelKey }) => (
                                        <Link key={href} href={href} className={`${mobileItemClass} text-sm`} onClick={closeAll}>
                                            {t(labelKey)}
                                        </Link>
                                    ))}
                                </div>
                            )}
                        </>}

                        {games.length > 0 && <>
                            <div className="flex items-center">
                                <Link href="/games" className={`${mobileItemClass} flex-1 ${isGamesActive ? activeNavClass : ''}`} onClick={closeAll}>
                                    {t('games')}
                                </Link>
                                <button
                                    className={mobileItemClass}
                                    aria-label={t('openGamesMenu')}
                                    aria-expanded={isGamesOpen}
                                    onClick={() => setIsGamesOpen(o => !o)}
                                >
                                    <ChevronDown size={14} className={`transition-transform ${isGamesOpen ? 'rotate-180' : ''}`} />
                                </button>
                            </div>
                            {isGamesOpen && (
                                <div className="ml-4 flex flex-col gap-1">
                                    {games.map(({ href, labelKey }) => (
                                        <Link key={href} href={href} className={`${mobileItemClass} text-sm`} onClick={closeAll}>
                                            {t(labelKey)}
                                        </Link>
                                    ))}
                                </div>
                            )}
                        </>}

                        <Link href="/about" className={`${mobileItemClass} ${isAboutActive ? activeNavClass : ''}`} onClick={closeAll}>{t('about')}</Link>
                        {/* 手機選單裡只有圓形圖示看不出是什麼，旁邊補一個看得到的名稱 */}
                        <div className="flex items-center gap-3 px-4 py-2">
                            <ThemeButton initialMode={colorMode} defaultIsDark={defaultIsDark} labels={themeLabels} />
                            <span aria-hidden="true" className="text-sm text-neutral-600 dark:text-neutral-300">{t('theme')}</span>
                        </div>
                        <div className="px-4 py-2">
                            <LocaleSwitcher />
                        </div>

                        {member ? (
                            <>
                                {memberLinks.map(({ href, labelKey, icon: Icon }) => (
                                    <Link key={href} href={href} className={`${mobileItemClass} flex items-center gap-2 text-sm`} onClick={closeAll}>
                                        <Icon size={14} />
                                        {t(labelKey)}
                                    </Link>
                                ))}
                                <PublicPendingButton
                                    onClick={logout}
                                    pending={loggingOut}
                                    pendingLabel={t('loggingOut')}
                                    className={`w-full ${mobileItemClass} flex items-center gap-2 text-sm text-red-600 dark:text-red-400`}
                                >
                                    {t('logout')}
                                </PublicPendingButton>
                                {logoutFailed && <p role="alert" className="px-4 text-xs text-red-600 dark:text-red-400">{t('logoutFailed')}</p>}
                            </>
                        ) : (
                            <Link href="/login" className={mobileItemClass} onClick={closeAll}>{t('login')}</Link>
                        )}
                    </nav>
                </>
            )}
        </>
    );
}
