'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type { Locale } from '../lib/i18n/index.js';
import { changeDeal, readDealsOf, readRules } from '../lib/stellar/escrow.ts';
import type { DealChange, DealChangeResult, DealsReading, RulesReading } from '../lib/stellar/escrow.ts';
import { insideTellopPreview } from '../lib/stellar/freighter.ts';

import type { ChangeOutcome } from './deal-card.tsx';
import type { DealsState } from './deals-list.tsx';
import { TradeBoard } from './trade-board.tsx';
import type { PressedAt } from './trade-board.tsx';
import { boardState } from './trade-view.ts';
import { changeProblemWords, doneWords } from './trade-words.ts';
import type { ConnectedWallet } from './wallet-card.tsx';
import type { ChangeStage } from './wallet-wait.ts';

/**
 * The working part of the Pay on Arrival page: this file finds things out, and
 * `trade-board.tsx` lays them out. `contractId` is the published contract's
 * address, or `null` before the person publishes it.
 *
 * The rules that keep the page working inside Tellop, where the app is
 * checked in a browser with no wallet at all:
 *  - As the page loads, the only question to the network is the published
 *    contract's own rules (one read, shared by React's two mounts while the
 *    app is made). Before it is published, nothing is asked at all.
 *  - A wallet's deals wait until the person connects it. After a change went
 *    through, the deals are read again once, and the wallet card reads its
 *    test XLM again once. Nothing is asked on a timer.
 *  - "Not published", "the test network was cleared", "no wallet" and "no
 *    test XLM yet" are ordinary states, shown in words and never written to
 *    the console.
 *  - The contract's address arrives from the server as the page loads. A
 *    contract that was published again has a new address, so "Load this page
 *    again" loads the whole page: asking the old address again cannot help.
 */

const UNEXPECTED_RULES: RulesReading = Object.freeze({ ok: false, reason: 'unexpected-answer' });
const UNEXPECTED_DEALS: DealsReading = Object.freeze({ ok: false, reason: 'unexpected-answer' });
const UNEXPECTED_CHANGE: DealChangeResult = Object.freeze({ ok: false, reason: 'unexpected-answer', hash: null });

/** The rules reading underway for each published contract, shared so that one read serves every mount. */
const rulesReadings = new Map<string, Promise<RulesReading>>();

function readRulesShared(contractId: string): Promise<RulesReading> {
  const underway = rulesReadings.get(contractId);
  if (underway !== undefined) return underway;
  const reading = readRules(contractId)
    .catch(() => UNEXPECTED_RULES)
    .then((answer) => {
      rulesReadings.delete(contractId);
      return answer;
    });
  rulesReadings.set(contractId, reading);
  return reading;
}

/** The last press on the page: where it was made, and how it ended. */
type Pressed = { readonly where: PressedAt; readonly outcome: ChangeOutcome };

export function TradeArea(props: {
  readonly locale: Locale;
  readonly contractId: string | null;
  readonly testMoneyContract: string;
  /** The page's introduction, drawn by `page.tsx`: the board sets it at the top of the desk. */
  readonly children?: ReactNode;
}) {
  const { locale, contractId } = props;
  const [reading, setReading] = useState<RulesReading | null>(null);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [deals, setDeals] = useState<DealsState>({ kind: 'reading' });
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const [busy, setBusy] = useState(false);
  const [walletTurn, setWalletTurn] = useState(0);
  const [outside, setOutside] = useState(false);
  const rulesTurn = useRef(0);
  const dealsTurn = useRef(0);

  useEffect(() => {
    setOutside(!insideTellopPreview());
  }, []);

  /** Reads the contract's rules: the page's one question to the network as it loads. */
  const readTheRules = useCallback(() => {
    if (contractId === null) return;
    rulesTurn.current += 1;
    const turn = rulesTurn.current;
    setReading(null);
    void readRulesShared(contractId).then((answer) => {
      if (turn === rulesTurn.current) setReading(answer);
    });
  }, [contractId]);

  useEffect(() => {
    readTheRules();
  }, [readTheRules]);

  /** Reads `address`'s deals; `keep` leaves the last list on screen meanwhile (after a change). */
  const readDeals = useCallback(
    (address: string, keep: boolean) => {
      if (contractId === null) return;
      dealsTurn.current += 1;
      const turn = dealsTurn.current;
      if (!keep) setDeals({ kind: 'reading' });
      void readDealsOf(contractId, address)
        .catch(() => UNEXPECTED_DEALS)
        .then((answer) => {
          if (turn !== dealsTurn.current) return;
          setDeals(
            answer.ok
              ? { kind: 'read', deals: answer.deals, readAt: Math.floor(Date.now() / 1000) }
              : { kind: 'problem', reason: answer.reason },
          );
        });
    },
    [contractId],
  );

  const board = boardState(contractId, reading, props.testMoneyContract);
  const address = wallet === null ? null : wallet.address;
  const ready = board.kind === 'ready';

  // Once a wallet is connected to a contract that answers: its deals, and nothing left over from another wallet.
  useEffect(() => {
    setPressed(null);
    if (address !== null && ready) readDeals(address, false);
  }, [address, ready, readDeals]);

  /** One change from start to end: prepared, approved in Varial, sent. Answers whether the network confirmed it. */
  const change = async (
    from: string,
    where: PressedAt,
    dealChange: DealChange,
    amount: bigint,
    onStage: (stage: ChangeStage) => void,
  ): Promise<boolean> => {
    if (contractId === null) return false;
    setPressed(null);
    const result = await changeDeal(contractId, from, dealChange, onStage).catch(() => UNEXPECTED_CHANGE);
    if (!result.ok) {
      setPressed({ where, outcome: { ok: false, words: changeProblemWords(result, locale), hash: result.hash } });
      return false;
    }
    setPressed({ where, outcome: { ok: true, words: doneWords(dealChange, amount, locale), hash: result.hash } });
    // What changed: the wallet's deals, and its test XLM (the amount, or the network's small fee).
    readDeals(from, true);
    setWalletTurn((turn) => turn + 1);
    return true;
  };

  return (
    <TradeBoard
      board={board}
      busy={busy}
      contractId={contractId}
      deals={deals}
      intro={props.children}
      locale={locale}
      onBusy={setBusy}
      onChange={change}
      onForgetOutcome={() => setPressed(null)}
      onLoadAgain={() => window.location.reload()}
      onReadDeals={(from) => readDeals(from, false)}
      onReadRules={readTheRules}
      onWallet={setWallet}
      outcomeAt={(where) => (pressed !== null && pressed.where === where ? pressed.outcome : null)}
      outside={outside}
      testMoneyContract={props.testMoneyContract}
      wallet={wallet}
      walletTurn={walletTurn}
    />
  );
}
