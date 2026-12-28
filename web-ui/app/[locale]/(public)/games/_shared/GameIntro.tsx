import { useTranslations } from 'use-intl';
import { Link } from '@/i18n/navigation';

export interface GameIntroText {
    start: string[];
    faq: { q: string; a: string }[];
    guide?: string;
}

/**
 * 大廳下方的固定說明（怎麼開始／規則／常見問題）。連線中就要顯示：打包時產生的 HTML 停在連線中畫面，
 * 少了這段搜尋引擎只看得到標題。文字由各遊戲傳入，小標走 GameLobby namespace。
 */
export function GameIntro({ rules, intro, guideHref }: { rules: string[]; intro: GameIntroText; guideHref?: string }) {
    const t = useTranslations('GameLobby');
    return (
        <div className="mx-auto flex w-full max-w-lg flex-col gap-6 px-4 pt-4 pb-10 text-sm leading-relaxed text-neutral-700 dark:text-neutral-200">
            <section className="flex flex-col gap-2">
                <h2 className={heading}>{t('introStart')}</h2>
                <ol className="flex list-decimal flex-col gap-1.5 pl-5">
                    {intro.start.map((s) => <li key={s}>{s}</li>)}
                </ol>
            </section>
            <section className="flex flex-col gap-2">
                <h2 className={heading}>{t('introRules')}</h2>
                <ul className="flex list-disc flex-col gap-1.5 pl-5">
                    {rules.map((r) => <li key={r}>{r}</li>)}
                </ul>
            </section>
            <section className="flex flex-col gap-2">
                <h2 className={heading}>{t('introFaq')}</h2>
                <dl className="flex flex-col gap-3">
                    {intro.faq.map(({ q, a }) => (
                        <div key={q}>
                            <dt className="font-medium text-neutral-800 dark:text-neutral-100">{q}</dt>
                            <dd>{a}</dd>
                        </div>
                    ))}
                </dl>
            </section>
            {guideHref && intro.guide && (
                <Link href={guideHref} className="text-primary-700 underline underline-offset-4 dark:text-primary-300">{intro.guide}</Link>
            )}
        </div>
    );
}

const heading = 'text-base font-semibold text-neutral-800 dark:text-neutral-100';
