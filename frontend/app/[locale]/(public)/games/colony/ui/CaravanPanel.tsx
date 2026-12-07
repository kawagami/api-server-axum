"use client";

import { useTranslations } from 'next-intl';
import { Coins, Gem, Package, Truck, UserPlus } from 'lucide-react';
import { cn } from '@/libs/cn';
import { GOODS_PRICE, MAX_COLONISTS, RECRUIT_PRICE, RELIC_MAX, RELIC_PRICE, TICKS_PER_HOUR, TRADE_BUNDLE, TRADE_GOODS, TRADE_PRICE } from '../engine/defs';
import { canBuyRelic, canRecruit, canTrade } from '../engine/actions';
import type { ColonyState } from '../engine/state';
import type { ColonyActions } from '../useColony';
import { useRelicEffect } from './ExpeditionPanel';
import { amount, CARD, MUTED } from './Shared';

const BTN = 'rounded-lg border border-neutral-300 px-2.5 py-1 text-xs transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-600 dark:hover:bg-neutral-700';

/** 商隊在的時候顯示在分頁上方：每種資源一列，賣一份／買一份 */
export function CaravanPanel({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const relicEffect = useRelicEffect();
    if (!state.caravan) return null;
    const hoursLeft = Math.ceil((state.caravan.until - state.tick) / TICKS_PER_HOUR);

    return (
        <section className={cn(CARD, 'flex flex-col gap-3 border-primary-300 p-4 dark:border-primary-800')} aria-labelledby="colony-caravan">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="colony-caravan" className="flex items-center gap-1.5 font-semibold">
                    <Truck className="h-4 w-4 text-primary-700 dark:text-primary-400" aria-hidden />
                    {t('caravanTitle')}
                </h2>
                <span className={cn('text-sm', MUTED)}>{t('caravanLeaves', { n: hoursLeft })}</span>
            </div>
            <p className={cn('text-sm', MUTED)}>
                {t('caravanHint', { n: TRADE_BUNDLE })}{' '}
                <span className="inline-flex items-center gap-1 font-medium text-neutral-800 dark:text-neutral-100">
                    <Coins className="h-3.5 w-3.5" aria-hidden />{t('silverHave', { n: amount(state.resources.silver) })}
                </span>
            </p>
            <p className="flex items-start gap-1.5 text-sm">
                <Package className="mt-0.5 h-4 w-4 shrink-0 text-primary-700 dark:text-primary-400" aria-hidden />
                {t('caravanGoods', { n: Math.floor(state.resources.goods), price: GOODS_PRICE })}
            </p>
            <ul className="flex flex-col divide-y divide-neutral-100 dark:divide-neutral-700">
                {TRADE_GOODS.map(good => {
                    const price = TRADE_PRICE[good];
                    const name = t(`res.${good}`);
                    return (
                        <li key={good} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                            <span className="min-w-20 font-medium">
                                {name} <span className={cn('tabular-nums', MUTED)}>{amount(state.resources[good])}</span>
                            </span>
                            <span className="flex gap-2">
                                <button type="button" className={BTN} disabled={!canTrade(state, good, 'sell')} onClick={() => actions.trade(good, 'sell')} aria-label={t('tradeSellAria', { n: TRADE_BUNDLE, name, price: price.sell })}>
                                    {t('tradeSell', { n: TRADE_BUNDLE, price: price.sell })}
                                </button>
                                <button type="button" className={BTN} disabled={!canTrade(state, good, 'buy')} onClick={() => actions.trade(good, 'buy')} aria-label={t('tradeBuyAria', { n: TRADE_BUNDLE, name, price: price.buy })}>
                                    {t('tradeBuy', { n: TRADE_BUNDLE, price: price.buy })}
                                </button>
                            </span>
                        </li>
                    );
                })}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-3 text-sm dark:border-neutral-700">
                <span className="flex items-center gap-1.5">
                    <UserPlus className="h-4 w-4 text-primary-700 dark:text-primary-400" aria-hidden />
                    {state.caravan.recruited
                        ? t('recruitDone')
                        : state.colonists.length >= MAX_COLONISTS ? t('recruitFull', { n: MAX_COLONISTS }) : t('recruitHint')}
                </span>
                <button type="button" className={BTN} disabled={!canRecruit(state)} onClick={actions.recruit}>
                    {t('recruitButton', { price: RECRUIT_PRICE })}
                </button>
            </div>
            {state.caravan.relic && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-3 text-sm dark:border-neutral-700">
                    <span className="flex items-center gap-1.5">
                        <Gem className="h-4 w-4 text-primary-700 dark:text-primary-400" aria-hidden />
                        {t('relicOffer', {
                            name: t(`relic.${state.caravan.relic}.name`),
                            effect: relicEffect(state.caravan.relic),
                            n: state.relics[state.caravan.relic],
                            max: RELIC_MAX,
                        })}
                    </span>
                    <button type="button" className={BTN} disabled={!canBuyRelic(state)} onClick={actions.buyRelic}>
                        {t('relicBuy', { price: RELIC_PRICE })}
                    </button>
                </div>
            )}
        </section>
    );
}
