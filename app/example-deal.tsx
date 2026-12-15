import { ArrowRight } from 'lucide-react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Deal } from '../lib/stellar/escrow.ts';

import { DealSlip } from './deal-card.tsx';
import { actionsFor, stampOf, standingOf, stationOf, trackOf } from './trade-view.ts';
import type { Role } from './trade-view.ts';
import { actionWords, stateWords } from './trade-words.ts';

/**
 * A deal the page draws by itself, so that a person sees what a deal looks
 * like before any wallet is connected and before the contract is published.
 * It asks nothing of the network, and it is labelled as an example.
 *
 * It stands where the goods are sent and the buyer has not answered yet. What
 * each side could do next comes from the same rule as a real deal's buttons
 * (`actionsFor`), and is drawn as plain lines of text, never as buttons or
 * anything shaped like one: nobody can press anything on an example.
 */

/** 25 test XLM, in stroops. */
const EXAMPLE_AMOUNT = BigInt(250_000_000);

/**
 * The example as the contract would answer it. Its two wallets are not
 * addresses: the card names them in words. Its days never end, because an
 * example has no clock.
 */
const EXAMPLE: Deal = Object.freeze({
  number: 1,
  buyer: 'buyer',
  seller: 'seller',
  amount: EXAMPLE_AMOUNT,
  description: '',
  state: 'sent',
  openedAt: 0,
  waitEndsAt: Number.MAX_SAFE_INTEGER,
});

function NextSteps({ role, heading, locale }: { readonly role: Role; readonly heading: string; readonly locale: Locale }) {
  return (
    <div className="example-next">
      <p>{heading}</p>
      <ul>
        {actionsFor(EXAMPLE, role, 0).map((action) => (
          <li key={action}>
            <ArrowRight aria-hidden="true" />
            {actionWords(action, locale)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ExampleDeal({ locale }: { readonly locale: Locale }) {
  return (
    <section aria-labelledby="example-deal-title" className="trade-section" data-trade-example="">
      <div className="trade-section-head">
        <h2 id="example-deal-title">{t('trade.exampleTitle', locale)}</h2>
        <p>{t('trade.exampleNote', locale)}</p>
      </div>
      <DealSlip
        amount={EXAMPLE.amount}
        buyer={t('trade.exampleBuyer', locale)}
        description={t('trade.exampleDescription', locale)}
        heading={t('trade.dealNumber', locale, { number: String(EXAMPLE.number) })}
        label={t('trade.exampleBadge', locale)}
        locale={locale}
        opened={null}
        seller={t('trade.exampleSeller', locale)}
        stamp={stampOf(EXAMPLE.state)}
        standing={standingOf(EXAMPLE.state)}
        stateWords={stateWords(EXAMPLE.state, locale)}
        station={stationOf(EXAMPLE.state)}
        track={trackOf(EXAMPLE)}
      >
        <div className="example-nexts">
          <NextSteps heading={t('trade.exampleBuyerCan', locale)} locale={locale} role="buyer" />
          <NextSteps heading={t('trade.exampleSellerCan', locale)} locale={locale} role="seller" />
        </div>
      </DealSlip>
    </section>
  );
}
