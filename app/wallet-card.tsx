'use client';

import { Check, CircleAlert, ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { connectWallet, freighterStatus, insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { ConnectResult } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import { balanceToStroops, explorerTxUrl, formatTestMoney } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { CopyAddress } from './copy-address.tsx';
import { problemWords } from './stellar-problems.ts';
import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

/**
 * The kit's wallet card, as Pay on Arrival uses it: looking for Varial, the hint
 * inside Tellop's preview, Connect, the wallet's network, its test XLM and
 * free test XLM. It is the page's one wallet flow. The kit's "send test XLM"
 * form is not here: in this app money moves only through a deal.
 *
 * Two things were added for the deals beside it (`trade-area.tsx`):
 *  - `onWallet` tells the page which wallet is connected and whether it has
 *    test XLM, and `readAgain` asks the card to read the test XLM again after
 *    a deal changed it;
 *  - "Connect again", for a person who plays the buyer, the seller and the
 *    referee in turn: they switch the account in Varial, then press it.
 *
 * {@link useWait} and {@link WaitButton} are the kit's own, shared with the
 * deals' buttons so that every wait on Varial reads the same.
 *
 * The card is in two halves, as the working part beside it is.
 * {@link WalletCard} finds out: it looks for Varial, connects, and reads the
 * test XLM. {@link WalletFace} only draws what it is handed, so the checks in
 * `tests/` can draw every state of the card with no wallet and no network.
 */

const VARIAL_SITE = 'https://varialwallet.com/';

/** The connected wallet, as the page needs to know it. */
export type ConnectedWallet = {
  readonly address: string;
  /** `reading` while it is read, `none` before the wallet's first test XLM, `unknown` when it could not be read. */
  readonly testMoney: 'reading' | 'none' | 'some' | 'unknown';
};

/** Where the card stands with the person's wallet. */
export type Wallet =
  | { readonly kind: 'checking' }
  | { readonly kind: 'preview' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  | { readonly kind: 'connecting' }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

/** What reading the connected wallet's test XLM answered. */
export type Balance =
  | { readonly kind: 'reading' }
  | { readonly kind: 'not-funded' }
  | { readonly kind: 'funded'; readonly testMoney: string }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** What the page is told about the wallet's test XLM, for each state of the card's own reading. */
const TEST_MONEY_FOR: Readonly<Record<Balance['kind'], ConnectedWallet['testMoney']>> = Object.freeze({
  reading: 'reading',
  'not-funded': 'none',
  funded: 'some',
  problem: 'unknown',
});

/** How "Get test XLM" ended. */
export type Outcome =
  | { readonly ok: true; readonly hash: string | null; readonly words: string }
  | { readonly ok: false; readonly reason: StellarProblem; readonly hash: string | null };

function afterConnect(answer: ConnectResult): Wallet {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

function testMoneyWords(amount: string, locale: Locale): string {
  const stroops = balanceToStroops(amount);
  const readable = stroops === null ? amount : formatDecimal(formatTestMoney(stroops), locale);
  return t('stellar.testMoney', locale, { amount: readable });
}

/** One button's wait (`wallet-wait.ts`): followed while the button is on the page, ended however its work ends. */
export function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

/** A button that shows its wait: a working mark, the step in words, and where Varial is while it is awaited. */
export function WaitButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  readonly busy: boolean;
  /** The kit's look: filled (none given), outlined, or the look's red for a dispute. */
  readonly variant?: 'outline' | 'destructive';
  /** A class of the page's own on the button, such as `deal-step-main`. */
  readonly className?: string;
  readonly onClick?: () => void;
  readonly type?: 'submit';
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="flex flex-col items-start">
      <Button className={props.className} disabled={props.busy} onClick={props.onClick} type={props.type} variant={props.variant}>
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? props.children}
      </Button>
      <div aria-atomic="false" role="status">
        {view.lines.map((line) => (
          <p className="m-0 mt-2 text-sm text-muted-foreground" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/** How "Get test XLM" ended. (A deal's own line is `OutcomeLine` in `deal-card.tsx`.) */
function FundingLine({ outcome, locale }: { readonly outcome: Outcome | null; readonly locale: Locale }) {
  if (outcome === null) return null;
  const link = outcome.hash !== null && !insideTellopPreview() ? explorerTxUrl(outcome.hash) : null;
  return (
    <div className="flex flex-col items-start gap-1">
      {outcome.ok ? (
        <p className="outcome-line" data-ok="true" role="status">
          <Check aria-hidden="true" />
          {outcome.words}
        </p>
      ) : (
        <p className="outcome-line text-destructive" data-ok="false" role="alert">
          <CircleAlert aria-hidden="true" />
          {problemWords(outcome.reason, locale)}
        </p>
      )}
      {link === null ? null : (
        <a className="trade-link" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
    </div>
  );
}

export function WalletCard(props: {
  readonly locale: Locale;
  /** Told which wallet is connected and whether it has test XLM; `null` while none is. */
  readonly onWallet: (wallet: ConnectedWallet | null) => void;
  /** A count the page raises after a deal changed the wallet's test XLM: the card reads it again, once. */
  readonly readAgain: number;
  /** A deal's change is underway on the page: "Connect again" rests until it ends. */
  readonly resting: boolean;
}) {
  const { locale, onWallet, readAgain, resting } = props;
  const [wallet, setWallet] = useState<Wallet>({ kind: 'checking' });
  const [balance, setBalance] = useState<Balance>({ kind: 'reading' });
  const [fundingProblem, setFundingProblem] = useState<StellarProblem | null>(null);
  const [fundingOutcome, setFundingOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const connectWait = useWait();
  const fundingWait = useWait();
  const balanceTurn = useRef(0);

  useEffect(() => {
    if (insideTellopPreview()) {
      setWallet({ kind: 'preview' });
      return undefined;
    }
    let wanted = true;
    void freighterStatus().then((status) => {
      if (wanted) setWallet(status.available ? { kind: 'ready', problem: null } : { kind: 'missing' });
    });
    return () => {
      wanted = false;
    };
  }, []);

  const readBalance = useCallback((address: string, keep: boolean) => {
    balanceTurn.current += 1;
    const turn = balanceTurn.current;
    if (!keep) setBalance({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      if (turn !== balanceTurn.current) return;
      if (!answer.ok) setBalance({ kind: 'problem', reason: answer.reason });
      else setBalance(answer.state === 'funded' ? { kind: 'funded', testMoney: answer.testMoney } : { kind: 'not-funded' });
    });
  }, []);

  // What the page learns: the connected wallet and its test XLM, each time either changes.
  const connectedAddress = wallet.kind === 'connected' ? wallet.address : null;
  const testMoney = TEST_MONEY_FOR[balance.kind];
  useEffect(() => {
    onWallet(connectedAddress === null ? null : { address: connectedAddress, testMoney });
  }, [connectedAddress, testMoney, onWallet]);

  // After a deal changed the wallet's test XLM, read it again once; the last amount stays on screen meanwhile.
  const readAgainSeen = useRef(readAgain);
  useEffect(() => {
    if (readAgainSeen.current === readAgain) return;
    readAgainSeen.current = readAgain;
    if (connectedAddress !== null) readBalance(connectedAddress, true);
  }, [readAgain, connectedAddress, readBalance]);

  const connect = async () => {
    setFundingProblem(null);
    setFundingOutcome(null);
    setWallet(wallet.kind === 'wrong-network' ? { ...wallet, busy: true } : { kind: 'connecting' });
    const answer = await connectWait.run((onStage) => {
      onStage('connecting');
      return connectWallet();
    });
    const next = afterConnect(answer);
    setWallet(next);
    if (next.kind === 'connected') readBalance(next.address, false);
  };

  const getTestMoney = async (address: string) => {
    setFundingProblem(null);
    const answer = await fundingWait.run((onStage) => {
      onStage('funding');
      return fundWithTestMoney(address);
    }, setBusy);
    setFundingProblem(answer.ok ? null : answer.reason);
    if (!answer.ok) return;
    if (answer.state === 'funded') setFundingOutcome({ ok: true, hash: answer.hash, words: t('wallet.funded', locale) });
    readBalance(address, true);
  };

  return (
    <WalletFace
      balance={balance}
      busy={busy}
      connectWait={connectWait.wait}
      fundingOutcome={fundingOutcome}
      fundingProblem={fundingProblem}
      fundingWait={fundingWait.wait}
      locale={locale}
      onConnect={() => void connect()}
      onGetTestMoney={(address) => void getTestMoney(address)}
      onReadBalance={(address) => readBalance(address, false)}
      resting={resting}
      wallet={wallet}
    />
  );
}

/** The card as it is drawn, from what {@link WalletCard} found out. It holds no state and asks nothing of anyone. */
export function WalletFace(props: {
  readonly locale: Locale;
  readonly wallet: Wallet;
  /** The connected wallet's test XLM; read only while `wallet` is connected. */
  readonly balance: Balance;
  readonly fundingProblem: StellarProblem | null;
  readonly fundingOutcome: Outcome | null;
  /** "Get test XLM" is underway. */
  readonly busy: boolean;
  /** A deal's change is underway on the page: "Connect again" rests until it ends. */
  readonly resting: boolean;
  readonly connectWait: ChangeWait | null;
  readonly fundingWait: ChangeWait | null;
  readonly onConnect: () => void;
  readonly onGetTestMoney: (address: string) => void;
  readonly onReadBalance: (address: string) => void;
}) {
  const { locale, wallet, balance, fundingProblem, fundingOutcome, busy, resting } = props;
  return (
    <Card data-stellar-wallet-panel="">
      <CardHeader>
        <h2 className="trade-card-title">{t('wallet.title', locale)}</h2>
        {/* What connecting is for: said until a wallet is connected. */}
        {wallet.kind === 'connected' ? null : <CardDescription>{t('trade.walletIntro', locale)}</CardDescription>}
      </CardHeader>
      <CardContent className="trade-card-lines">
        {wallet.kind === 'checking' ? (
          <p className="m-0 text-muted-foreground" role="status">
            {t('wallet.checking', locale)}
          </p>
        ) : null}

        {wallet.kind === 'preview' ? <p className="m-0">{problemWords('open-in-browser', locale)}</p> : null}

        {wallet.kind === 'missing' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0">{problemWords('wallet-missing', locale)}</p>
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled>{t('wallet.connect', locale)}</Button>
              {/* The one thing to do here, so it has a button's shape. It is still a link to Varial's own site. */}
              <a
                className={buttonVariants({ variant: 'outline', className: 'trade-button-link' })}
                href={VARIAL_SITE}
                rel="noopener noreferrer"
                target="_blank"
              >
                {t('wallet.getFreighter', locale)}
                <ExternalLink aria-hidden="true" data-icon="inline-end" />
              </a>
            </div>
          </div>
        ) : null}

        {wallet.kind === 'ready' || wallet.kind === 'connecting' ? (
          <div className="flex flex-col items-start gap-3">
            {wallet.kind === 'ready' && wallet.problem !== null ? (
              <p className="outcome-line text-destructive" data-ok="false" role="alert">
                <CircleAlert aria-hidden="true" />
                {problemWords(wallet.problem, locale)}
              </p>
            ) : null}
            <WaitButton busy={wallet.kind === 'connecting'} locale={locale} onClick={props.onConnect} wait={props.connectWait}>
              {t('wallet.connect', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'wrong-network' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="wallet-caption">{t('wallet.address', locale)}:</p>
            <p className="whole-address">{wallet.address}</p>
            <p className="trade-note" data-note="wrong-network" role="alert">
              {t('wallet.wrongNetwork', locale)}
            </p>
            <WaitButton busy={wallet.busy} locale={locale} onClick={props.onConnect} variant="outline" wait={props.connectWait}>
              {t('wallet.checkAgain', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'connected' ? (
          <>
            <dl className="side-facts">
              <dt>{t('wallet.address', locale)}</dt>
              <dd>
                <CopyAddress address={wallet.address} locale={locale} />
              </dd>
              <dt>{t('wallet.balance', locale)}</dt>
              <dd className="side-figure">
                {balance.kind === 'funded' ? testMoneyWords(balance.testMoney, locale) : null}
                {balance.kind === 'not-funded' ? testMoneyWords('0', locale) : null}
                {balance.kind === 'reading' ? (
                  <span className="text-muted-foreground" role="status">
                    {t('wallet.balanceReading', locale)}
                  </span>
                ) : null}
              </dd>
            </dl>

            <FundingLine locale={locale} outcome={fundingOutcome} />

            {balance.kind === 'not-funded' ? (
              <div className="flex flex-col items-start gap-3">
                {fundingProblem === null ? null : (
                  <p className="outcome-line text-destructive" data-ok="false" role="alert">
                    <CircleAlert aria-hidden="true" />
                    {problemWords(fundingProblem, locale)}
                  </p>
                )}
                <WaitButton busy={busy} locale={locale} onClick={() => props.onGetTestMoney(wallet.address)} wait={props.fundingWait}>
                  {t('wallet.getTestMoney', locale)}
                </WaitButton>
              </div>
            ) : null}

            {balance.kind === 'problem' ? (
              <div className="flex flex-col items-start gap-3">
                <p className="outcome-line text-destructive" data-ok="false" role="alert">
                  <CircleAlert aria-hidden="true" />
                  {problemWords(balance.reason, locale)}
                </p>
                <Button onClick={() => props.onReadBalance(wallet.address)} variant="outline">
                  {t('wallet.tryAgain', locale)}
                </Button>
              </div>
            ) : null}

            <div className="flex flex-col items-start gap-2">
              <Button disabled={busy || resting} onClick={props.onConnect} size="sm" variant="outline">
                {t('trade.connectAgain', locale)}
              </Button>
              <p className="trade-card-foot">{t('trade.connectAgainHint', locale)}</p>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
