import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';
import { TEST_MONEY_CONTRACT } from '../lib/stellar/deployment.ts';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { Stamp } from './stamp.tsx';
import { TradeArea } from './trade-area.tsx';
import { stampWords } from './trade-words.ts';

/**
 * The opening page of Pay on Arrival: a buyer's payment waits in a contract on
 * Stellar's test network until the goods arrive, and a referee decides a
 * dispute.
 *
 * From top to bottom: the desk, then how a deal goes. The desk is the working
 * part (`trade-area.tsx`): the wallet, the contract's rules, the example deal
 * or the form that opens a deal and the wallet's deals. The page hands it the
 * introduction (the name, what the app is, the line about test XLM), which it
 * sets beside them. Below the desk: what the app shows about Stellar, a deal
 * in three steps, and what happens when something goes wrong.
 *
 * `data-tellop-app-marker` is what Tellop looks for to know that the page
 * really drew. Keep it on the outermost element of the first page.
 *
 * Whether the contract is published is its record, which Tellop writes when
 * the person publishes. This page reads it on every request (it never imports
 * it: the record is not there until then) and hands only the contract's
 * address down. Until it is there, the page asks the network for nothing.
 * The test XLM's own address goes down too, from the kit's constant, for the
 * guide that says what to fill in before publishing (`publish-guide.tsx`).
 *
 * The look is in `globals.css` ("The Pay on Arrival page").
 */
export const dynamic = 'force-dynamic';

export default async function Page() {
  const locale = getLocale();
  const record = await loadContractRecord('escrow');
  const contractId = record.published ? record.contractId : null;

  return (
    <main className="trade-page" data-tellop-app-marker="ok">
      <div aria-hidden="true" className="airmail-edge" />

      <div className="trade-body">
        <TradeArea contractId={contractId} locale={locale} testMoneyContract={TEST_MONEY_CONTRACT}>
          <header className="trade-intro">
            <Badge className="trade-label" variant="outline">
              {t('stellar.testNetwork', locale)}
            </Badge>
            <h1 className="trade-title">{t('app.title', locale)}</h1>
            <p className="trade-lead">{t('app.tagline', locale)}</p>
            <p className="trade-small-print">
              {t('stellar.testMoneyApp', locale)} {t('trade.learningNote', locale)}
            </p>
          </header>
        </TradeArea>

        <section aria-labelledby="how-title" className="trade-how">
          <div className="trade-how-head">
            <h2 id="how-title">{t('trade.howTitle', locale)}</h2>
            <p>{t('trade.showsStellar', locale)}</p>
          </div>
          <ol className="trade-steps">
            <li>
              <h3>{t('trade.stepPayTitle', locale)}</h3>
              <p>{t('trade.stepPay', locale)}</p>
            </li>
            <li>
              <h3>{t('trade.stepSendTitle', locale)}</h3>
              <p>{t('trade.stepSend', locale)}</p>
            </li>
            <li>
              <h3>{t('trade.stepConfirmTitle', locale)}</h3>
              <p>{t('trade.stepConfirm', locale)}</p>
            </li>
          </ol>
          <div className="trade-ifs">
            <h3>{t('trade.ifTitle', locale)}</h3>
            <ul>
              <li>
                <Stamp kind="returned">{stampWords('returned', locale)}</Stamp>
                <p>{t('trade.ifGiveBack', locale)}</p>
              </li>
              <li>
                <Stamp kind="dispute">{stampWords('dispute', locale)}</Stamp>
                <p>{t('trade.ifDispute', locale)}</p>
              </li>
              <li>
                <Stamp kind="paid">{stampWords('paid', locale)}</Stamp>
                <p>{t('trade.ifSilent', locale)}</p>
              </li>
            </ul>
          </div>
        </section>
      </div>
    </main>
  );
}
