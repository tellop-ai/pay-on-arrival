import { Card, CardContent, CardHeader } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { EscrowRules } from '../lib/stellar/escrow.ts';
import { explorerContractUrl } from '../lib/stellar/network.ts';

import { CopyAddress } from './copy-address.tsx';
import { daysWords } from './trade-words.ts';

/**
 * The published contract's own rules, as the page read them from the test
 * network: which wallet is the referee, and how many days a buyer has to
 * answer. The referee's address is drawn whole, so both sides of a deal see
 * exactly who decides. `wallet` is the connected wallet (`null`: none), so
 * the card can say when the referee is the person looking. `contractLink` is
 * the contract's address when the page runs outside Tellop's preview: only
 * there a link to Stellar Expert is drawn.
 */
export function RulesCard(props: {
  readonly locale: Locale;
  readonly rules: EscrowRules;
  readonly wallet: string | null;
  readonly contractLink: string | null;
}) {
  const { locale, rules } = props;
  const link = props.contractLink === null ? null : explorerContractUrl(props.contractLink);
  return (
    <Card data-trade-state="ready">
      <CardHeader>
        <h2 className="trade-card-title">{t('trade.rulesTitle', locale)}</h2>
      </CardHeader>
      <CardContent className="trade-card-lines">
        <dl className="side-facts">
          <dt>{rules.referee === props.wallet ? t('trade.rulesRefereeYou', locale) : t('trade.rulesReferee', locale)}</dt>
          <dd>
            <CopyAddress address={rules.referee} locale={locale} />
          </dd>
          <dt>{t('trade.rulesDays', locale)}</dt>
          <dd className="side-figure">{daysWords(rules.daysToConfirm, locale)}</dd>
        </dl>
        <p className="trade-card-foot">{t('trade.rulesFixed', locale)}</p>
        {link === null ? null : (
          <a className="trade-link" href={link} rel="noopener noreferrer" target="_blank">
            {t('trade.seeContract', locale)}
          </a>
        )}
      </CardContent>
    </Card>
  );
}
