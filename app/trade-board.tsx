'use client';

import { RotateCcw, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { DealChange } from '../lib/stellar/escrow.ts';

import { CopyAddress } from './copy-address.tsx';
import type { ChangeOutcome } from './deal-card.tsx';
import { DealsList } from './deals-list.tsx';
import type { DealsState } from './deals-list.tsx';
import { ExampleDeal } from './example-deal.tsx';
import { OpenDealForm } from './open-deal-form.tsx';
import { PublishGuide } from './publish-guide.tsx';
import { RulesCard } from './rules-card.tsx';
import { problemWords } from './stellar-problems.ts';
import { changeFor, worthAskingAgain } from './trade-view.ts';
import type { BoardState } from './trade-view.ts';
import { rulesProblemWords } from './trade-words.ts';
import { WalletCard } from './wallet-card.tsx';
import type { ConnectedWallet } from './wallet-card.tsx';
import type { ChangeStage } from './wallet-wait.ts';

/**
 * The desk of the Pay on Arrival page, laid out from what `trade-area.tsx` found
 * out: the page's introduction, the wallet and the rules beside it, and the
 * working part. It decides nothing about the network: every
 * state arrives as a value, and every press leaves through a callback.
 *
 * Which part shows when:
 *  - the contract is not published: the example deal, then the guide to its
 *    three values;
 *  - it is being read, was cleared with the test network, could not be read,
 *    or was published with a wrong value: one card that says so, with the one
 *    press that can help. "Try again" asks the same contract again, so it is
 *    there only when the trouble was on the way to the network
 *    (`worthAskingAgain`). Everything else ends when the contract is
 *    published again, and the page learns the new contract's address only
 *    when it is loaded again: there the button is "Load this page again";
 *  - it answers: its rules beside the wallet card;
 *  - a wallet is connected to a contract that answers: the form that opens a
 *    deal (never for the referee, never without test XLM) and the wallet's
 *    deals;
 *  - otherwise: an example deal that the page draws by itself.
 *
 * The wallet card is always there. It is the kit's own, and it is the page's
 * one wallet flow: the hint inside Tellop's preview, no wallet, Connect,
 * another network, no test XLM.
 *
 * The order in the markup is the order on a phone and the order of the Tab
 * key. Once the contract is published: the introduction, the wallet and the
 * rules, then the working part. Before that: the introduction, the example,
 * the wallet, then the guide across the whole desk (`globals.css`, "The
 * desk"), so that a phone shows the example before anything else.
 */

/** Where on the page a press was made: the "open a deal" form, or the deal with this number. */
export type PressedAt = 'open' | number;

/** A state of the contract that needs the person's eye: its heading, its words line by line, and the one press that can help. */
function ContractNotice(props: {
  readonly state: string;
  readonly heading: string;
  readonly words: readonly string[];
  readonly action: string;
  readonly onAction: () => void;
  readonly children?: ReactNode;
}) {
  return (
    <Card className="trade-notice" data-trade-state={props.state}>
      <CardHeader>
        <h2 className="trade-card-title">
          {props.state === 'cleared' ? <RotateCcw aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}
          {props.heading}
        </h2>
      </CardHeader>
      <CardContent className="trade-card-lines">
        {props.words.map((words) => (
          <p key={words}>{words}</p>
        ))}
        {props.children}
        <Button onClick={props.onAction} variant="outline">
          {props.action}
        </Button>
      </CardContent>
    </Card>
  );
}

export function TradeBoard(props: {
  readonly locale: Locale;
  /** The published contract's address, or `null` before the person publishes it. */
  readonly contractId: string | null;
  readonly testMoneyContract: string;
  readonly board: BoardState;
  /** The page's introduction (its name, what it is, the line about test XLM), set at the top of the desk. */
  readonly intro?: ReactNode;
  readonly wallet: ConnectedWallet | null;
  readonly deals: DealsState;
  /** A change is underway somewhere on the page: every button rests. */
  readonly busy: boolean;
  /** Whether the page runs outside Tellop's preview: only there links to Stellar Expert are drawn. */
  readonly outside: boolean;
  /** A count raised after each change that went through: the wallet card reads its test XLM again. */
  readonly walletTurn: number;
  /** How the last press at `where` ended, or `null`. */
  readonly outcomeAt: (where: PressedAt) => ChangeOutcome | null;
  readonly onWallet: (wallet: ConnectedWallet | null) => void;
  readonly onBusy: (busy: boolean) => void;
  readonly onReadRules: () => void;
  /** Loads the whole page again: the only way it learns the address of a contract that was published again. */
  readonly onLoadAgain: () => void;
  /** Takes the line about the last press off the page: the person is trying again. */
  readonly onForgetOutcome: () => void;
  readonly onReadDeals: (wallet: string) => void;
  /** Makes `change` from the wallet `from`; answers whether the network confirmed it. `amount` is the deal's whole amount. */
  readonly onChange: (
    from: string,
    where: PressedAt,
    change: DealChange,
    amount: bigint,
    onStage: (stage: ChangeStage) => void,
  ) => Promise<boolean>;
}) {
  const { locale, board, wallet, busy, outside } = props;
  const rules = board.kind === 'ready' ? board.rules : null;
  const canAct = wallet !== null && (wallet.testMoney === 'some' || wallet.testMoney === 'unknown');

  const published = props.contractId !== null;

  // The wallet and the rules. Placed before the working part once the contract is published, after it before then.
  const side = (
    <div className="trade-side">
      <WalletCard locale={locale} onWallet={props.onWallet} readAgain={props.walletTurn} resting={busy} />
      {rules === null ? null : (
        <RulesCard
          contractLink={outside ? props.contractId : null}
          locale={locale}
          rules={rules}
          wallet={wallet === null ? null : wallet.address}
        />
      )}
    </div>
  );

  return (
    <section className="trade-work" data-published={published}>
      {props.intro}

      {published ? side : null}

      <div className="trade-main">
        {board.kind === 'reading' ? (
          <div className="trade-reading" data-trade-state="reading">
            <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" role={undefined} />
            <p role="status">{t('trade.reading', locale)}</p>
          </div>
        ) : null}

        {board.kind === 'cleared' ? (
          <ContractNotice
            action={t('trade.loadAgain', locale)}
            heading={t('trade.clearedTitle', locale)}
            onAction={props.onLoadAgain}
            state="cleared"
            words={[problemWords('contract-not-found', locale), t('trade.afterPublishAgain', locale)]}
          />
        ) : null}

        {board.kind === 'problem' && worthAskingAgain(board.reason) ? (
          <ContractNotice
            action={t('wallet.tryAgain', locale)}
            heading={t('trade.problemTitle', locale)}
            onAction={props.onReadRules}
            state="problem"
            words={[problemWords(board.reason, locale)]}
          />
        ) : null}

        {board.kind === 'problem' && !worthAskingAgain(board.reason) ? (
          <ContractNotice
            action={t('trade.loadAgain', locale)}
            heading={t('trade.problemTitle', locale)}
            onAction={props.onLoadAgain}
            state="problem"
            words={[problemWords(board.reason, locale), t('trade.afterPublishAgain', locale)]}
          />
        ) : null}

        {board.kind === 'wrong-values' ? (
          <ContractNotice
            action={t('trade.loadAgain', locale)}
            heading={t('trade.wrongValuesTitle', locale)}
            onAction={props.onLoadAgain}
            state="wrong-values"
            words={board.problems.map((problem) => rulesProblemWords(problem, locale))}
          >
            {board.problems.includes('money-not-test-xlm') ? <CopyAddress address={props.testMoneyContract} locale={locale} /> : null}
            <p>{t('trade.wrongValuesNext', locale)}</p>
          </ContractNotice>
        ) : null}

        {rules === null || wallet === null ? (
          <ExampleDeal locale={locale} />
        ) : (
          <>
            {wallet.address === rules.referee ? (
              <p className="trade-note" data-note="referee">
                {t('trade.youAreReferee', locale)}
              </p>
            ) : null}
            {wallet.testMoney === 'none' ? (
              <p className="trade-note" data-note="no-test-money">
                {t('trade.needsTestMoney', locale)}
              </p>
            ) : null}

            {wallet.address !== rules.referee && canAct ? (
              <OpenDealForm
                busy={busy}
                key={wallet.address}
                locale={locale}
                onBusy={props.onBusy}
                onOpen={(open, onStage) => props.onChange(wallet.address, 'open', open, open.amount, onStage)}
                onTryAgain={props.onForgetOutcome}
                outcome={props.outcomeAt('open')}
                outside={outside}
                referee={rules.referee}
                wallet={wallet.address}
              />
            ) : null}

            <DealsList
              busy={busy}
              canAct={canAct}
              deals={props.deals}
              locale={locale}
              onAct={async (deal, action, onStage) => {
                await props.onChange(wallet.address, deal.number, changeFor(action, deal.number), deal.amount, onStage);
              }}
              onBusy={props.onBusy}
              onReadAgain={() => props.onReadDeals(wallet.address)}
              outcomeFor={props.outcomeAt}
              outside={outside}
              referee={rules.referee}
              wallet={wallet.address}
            />
          </>
        )}
      </div>

      {published ? null : side}

      {board.kind === 'not-published' ? <PublishGuide locale={locale} testMoneyContract={props.testMoneyContract} /> : null}
    </section>
  );
}
