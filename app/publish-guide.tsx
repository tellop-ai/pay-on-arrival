import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { LEAST_DAYS_TO_CONFIRM, MOST_DAYS_TO_CONFIRM } from '../lib/stellar/escrow.ts';

import { CopyAddress } from './copy-address.tsx';

/**
 * What the page shows before the contract is published: the first thing a
 * person sees after they get the app. It says what goes into each of the
 * three values the contract is published with, on Tellop's Stellar page.
 *
 * Tellop empties every address in the app's values when a person gets the
 * app, the test XLM's own address too. So that address is shown here for
 * copying. It comes from the kit's own constant, handed down by `page.tsx`,
 * and is never typed into this app's files.
 *
 * Each value is named as Tellop's Stellar page labels it there: the value's
 * own name with spaces for its underscores and a capital first letter
 * (`money_contract` reads "Money contract"). Tellop shows these labels the
 * same in every language, so the three words are the same in each locale
 * file. A value renamed in the contract's constructor needs its label
 * renamed here.
 */
export function PublishGuide({ locale, testMoneyContract }: { readonly locale: Locale; readonly testMoneyContract: string }) {
  return (
    <Card className="publish-guide" data-trade-state="not-published">
      <CardHeader>
        <h2 className="trade-card-title">{t('trade.notPublishedTitle', locale)}</h2>
        <CardDescription>{t('trade.notPublishedIntro', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="trade-card-lines">
        {/* Each value is one line of the form: its name as Tellop labels it, then what goes into it. */}
        <dl className="publish-values">
          <div>
            <dt>{t('trade.valueRefereeName', locale)}</dt>
            <dd>
              <p>{t('trade.valueReferee', locale)}</p>
            </dd>
          </div>
          <div>
            <dt>{t('trade.valueMoneyName', locale)}</dt>
            <dd>
              <p>{t('trade.valueMoney', locale)}</p>
              <CopyAddress address={testMoneyContract} locale={locale} />
            </dd>
          </div>
          <div>
            <dt>{t('trade.valueDaysName', locale)}</dt>
            <dd>
              <p>{t('trade.valueDays', locale, { least: String(LEAST_DAYS_TO_CONFIRM), most: String(MOST_DAYS_TO_CONFIRM) })}</p>
            </dd>
          </div>
        </dl>
        <p className="trade-card-foot">{t('trade.threeWallets', locale)}</p>
      </CardContent>
    </Card>
  );
}
