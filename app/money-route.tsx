import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import type { DealStanding, Station } from './trade-view.ts';
import { amountWords, stationWords } from './trade-words.ts';

/**
 * A deal's route: three stations on one rail, Buyer, Held, Seller, with the
 * deal's amount standing over the station where the money is now.
 *
 * It only draws what it is handed. `at` is the station (`stationOf` in
 * `trade-view.ts`), `standing` says whether the deal is open, in dispute or
 * ended, and `amount` is the deal's whole amount. With no amount and no
 * station it draws the empty rail, for a list that holds no deal yet.
 *
 * Nothing here is positioned by code: the stylesheet moves the amount and
 * fills the rail from `data-at` and `data-standing` (`globals.css`, "A deal's
 * route").
 */

const STATIONS: readonly Station[] = Object.freeze(['buyer', 'held', 'seller']);

export function MoneyRoute(props: {
  readonly locale: Locale;
  /** The deal's whole amount; `null` draws the empty rail. */
  readonly amount: bigint | null;
  /** Where the money stands; `null` on the empty rail. */
  readonly at: Station | null;
  readonly standing: DealStanding | null;
}) {
  const { locale, amount, at } = props;
  return (
    <div className="money-route" data-at={at ?? 'nowhere'} data-standing={props.standing ?? 'none'}>
      {amount === null ? null : <p className="money-route-amount">{amountWords(amount, locale)}</p>}
      <ol className="money-route-rail">
        {STATIONS.map((station) => (
          <li data-here={station === at} data-station={station} key={station}>
            <span aria-hidden="true" className="money-route-stop" />
            <span>{stationWords(station, locale)}</span>
            {station === at ? <span className="sr-only">{t('trade.trackHere', locale)}</span> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
