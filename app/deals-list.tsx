'use client';

import { RefreshCw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { MOST_DEALS_IN_A_LIST } from '../lib/stellar/escrow.ts';
import type { Deal } from '../lib/stellar/escrow.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { DealCard } from './deal-card.tsx';
import { MoneyRoute } from './money-route.tsx';
import type { ChangeOutcome } from './deal-card.tsx';
import { problemWords } from './stellar-problems.ts';
import { dealsInOrder } from './trade-view.ts';
import type { DealAction } from './trade-view.ts';
import type { ChangeStage } from './wallet-wait.ts';

/**
 * The connected wallet's deals: its deals as buyer and as seller, or for the
 * referee the disputes. The deals that wait for a step from this wallet come
 * first (`dealsInOrder` in `trade-view.ts`). The contract keeps the lists (at
 * most 20 deals in each: as buyer, as seller, the referee's disputes), so
 * every wallet sees the same deals from any browser.
 *
 * The list is read once after the wallet connects and once after each change
 * that went through. "Read the list again" is the person's own press for
 * what the other side did meanwhile: the page never asks on a timer.
 */

/** The list as the page has it: being read, read at a moment, or not readable for a reason. */
export type DealsState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'read'; readonly deals: readonly Deal[]; readonly readAt: number }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

export function DealsList(props: {
  readonly locale: Locale;
  readonly deals: DealsState;
  readonly wallet: string;
  readonly referee: string;
  readonly canAct: boolean;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  /** How the last press on deal `number` ended, or `null`. */
  readonly outcomeFor: (number: number) => ChangeOutcome | null;
  readonly outside: boolean;
  readonly onAct: (deal: Deal, action: DealAction, onStage: (stage: ChangeStage) => void) => Promise<void>;
  readonly onReadAgain: () => void;
}) {
  const { locale, deals, wallet, referee, busy } = props;
  const isReferee = wallet === referee;
  return (
    <section aria-labelledby="deals-title" className="trade-section" data-trade-deals={deals.kind}>
      <div className="trade-section-row">
        <h2 id="deals-title">{isReferee ? t('trade.disputesTitle', locale) : t('trade.dealsTitle', locale)}</h2>
        {deals.kind === 'reading' ? null : (
          <Button disabled={busy} onClick={props.onReadAgain} size="sm" variant="outline">
            <RefreshCw aria-hidden="true" data-icon="inline-start" />
            {t('trade.readAgain', locale)}
          </Button>
        )}
      </div>

      {deals.kind === 'reading' ? (
        <div className="trade-reading">
          <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" role={undefined} />
          <p role="status">{t('trade.dealsReading', locale)}</p>
        </div>
      ) : null}

      {deals.kind === 'problem' ? (
        <p className="trade-note" data-note="problem">
          {problemWords(deals.reason, locale)}
        </p>
      ) : null}

      {deals.kind === 'read' && deals.deals.length === 0 ? (
        <div className="deals-empty">
          <MoneyRoute amount={null} at={null} locale={locale} standing={null} />
          <p>{isReferee ? t('trade.noDisputes', locale) : t('trade.noDeals', locale)}</p>
        </div>
      ) : null}

      {deals.kind === 'read' && deals.deals.length > 0 ? (
        <>
          {dealsInOrder(deals.deals, wallet, referee, deals.readAt).map((deal) => (
            <DealCard
              busy={busy}
              canAct={props.canAct}
              deal={deal}
              key={deal.number}
              locale={locale}
              now={deals.readAt}
              onAct={props.onAct}
              onBusy={props.onBusy}
              outcome={props.outcomeFor(deal.number)}
              outside={props.outside}
              referee={referee}
              wallet={wallet}
            />
          ))}
          <p className="trade-card-foot">
            {t(isReferee ? 'trade.listLimitReferee' : 'trade.listLimit', locale, { most: String(MOST_DEALS_IN_A_LIST) })}
          </p>
        </>
      ) : null}
    </section>
  );
}
