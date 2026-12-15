'use client';

import { Check, CircleAlert, Minus } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Deal } from '../lib/stellar/escrow.ts';
import { explorerTxUrl } from '../lib/stellar/network.ts';

import { MoneyRoute } from './money-route.tsx';
import { Stamp } from './stamp.tsx';
import { actionsFor, asksFirst, isBlank, roleIn, stampOf, standingOf, stationOf, trackOf } from './trade-view.ts';
import type { DealAction, DealStamp, DealStanding, DealTrack, Role, Station } from './trade-view.ts';
import { actionWords, askWords, roleWords, stampWords, standingWords, stateWords, waitWords, whenWords } from './trade-words.ts';
import { WaitButton, useWait } from './wallet-card.tsx';
import type { ChangeStage } from './wallet-wait.ts';

/**
 * One deal on the page: where it stands, who has the money, and only the
 * buttons the connected wallet may use on it now (`actionsFor` in
 * `trade-view.ts`).
 *
 * A deal is drawn as a label in an envelope. The envelope's edge says how the
 * deal stands (airmail stripes while it is open, red in a dispute, plain once
 * it ended), the route shows where the money is (`money-route.tsx`), and a
 * stamp says how it ended (`stamp.tsx`).
 *
 * {@link DealSlip} draws a deal from plain values, so the page's example deal
 * (`example-deal.tsx`) is drawn by the same code as a real one.
 * {@link DealCard} is a real deal for the connected wallet: it adds the
 * buyer's days, the buttons, the question before a step that cannot be taken
 * back, and the line that says how the last press ended.
 *
 * A deal's description and its two addresses come from other people. They
 * are drawn as text, never as markup, and a description with nothing to read
 * in it gets the page's own words. The two addresses are drawn whole, so the
 * buyer, the seller and the referee see exactly who is who.
 */

/** How a press ended: the words to show, and its reference on the network when it has one. */
export type ChangeOutcome = { readonly ok: boolean; readonly words: string; readonly hash: string | null };

/**
 * The buttons that carry a deal forward lead their deal: outlined in heavy ink
 * (`deal-step-main` in `globals.css`). They are not filled, so that the form's
 * "Pay into the contract" stays the one filled button in view. "Raise a
 * dispute" is in the look's red, the colour of a dispute; the others are
 * outlined.
 */
const MAIN_ACTIONS: ReadonlySet<DealAction> = new Set<DealAction>(['mark-sent', 'confirm-arrived', 'take-payment']);

/**
 * The line under a form or a deal's buttons after a press. `outside` is
 * whether the page runs outside Tellop's preview: only there a link to
 * Stellar Expert is drawn.
 */
export function OutcomeLine(props: { readonly outcome: ChangeOutcome | null; readonly outside: boolean; readonly locale: Locale }) {
  const { outcome, outside, locale } = props;
  if (outcome === null) return null;
  const link = outside && outcome.hash !== null ? explorerTxUrl(outcome.hash) : null;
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
          {outcome.words}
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

/**
 * The three marks of a deal, printed on the label like a form that was filled
 * in: the money went in, the goods were sent, the money was paid out. A done
 * step has a tick, a step not done yet a dash. They are not boxes to tick.
 */
function TrackMarks({ track, locale }: { readonly track: DealTrack; readonly locale: Locale }) {
  const marks = [
    { key: 'paid', done: true, words: t('trade.trackPaid', locale) },
    { key: 'sent', done: track.sent, words: t('trade.trackSent', locale) },
    { key: 'ended', done: track.ended, words: t('trade.trackEnded', locale) },
  ];
  return (
    <ol className="deal-track">
      {marks.map((mark) => (
        <li data-done={mark.done} key={mark.key}>
          <span aria-hidden="true" className="deal-track-mark">
            {mark.done ? <Check /> : <Minus />}
          </span>
          <span>{mark.words}</span>
          <span className="sr-only">{mark.done ? t('trade.trackDone', locale) : t('trade.trackNotYet', locale)}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * One deal drawn from plain values. `children` come below it, under a tear
 * line: the buttons of a real deal, the notes of the example.
 */
export function DealSlip(props: {
  readonly locale: Locale;
  readonly heading: string;
  /** A second small label beside the deal's number: the wallet's part in a real deal, "Example" on the example. */
  readonly label: string | null;
  readonly standing: DealStanding;
  /** Where the money stands on the route, and the stamp on the card (`stationOf` and `stampOf`). */
  readonly station: Station;
  readonly stamp: DealStamp | null;
  readonly stateWords: string;
  readonly amount: bigint;
  /** The buyer's own words; `null` when there is nothing to read in them. */
  readonly description: string | null;
  readonly buyer: ReactNode;
  readonly seller: ReactNode;
  readonly opened: string | null;
  readonly track: DealTrack;
  readonly children?: ReactNode;
}) {
  const { locale } = props;
  return (
    <div className="deal-envelope" data-standing={props.standing}>
      <Card className="deal-slip" data-standing={props.standing}>
        <CardHeader>
          <h3 className="deal-title">
            <span className="deal-number">{props.heading}</span>
            {props.description === null ? (
              <span className="deal-what" data-blank="true">
                {t('trade.noDescription', locale)}
              </span>
            ) : (
              <span className="deal-what">{props.description}</span>
            )}
          </h3>
          <CardDescription>{props.stateWords}</CardDescription>
          <CardAction className="deal-labels">
            {props.stamp === null ? (
              <Badge className="trade-label" variant="outline">
                {standingWords(props.standing, locale)}
              </Badge>
            ) : (
              <Stamp kind={props.stamp}>{stampWords(props.stamp, locale)}</Stamp>
            )}
            {props.label === null ? null : (
              <Badge className="trade-label" variant="secondary">
                {props.label}
              </Badge>
            )}
          </CardAction>
        </CardHeader>
        <CardContent className="deal-body">
          <MoneyRoute amount={props.amount} at={props.station} locale={locale} standing={props.standing} />
          <TrackMarks locale={locale} track={props.track} />
          <dl className="deal-sides">
            <dt>{t('trade.buyer', locale)}</dt>
            <dd>{props.buyer}</dd>
            <dt>{t('trade.seller', locale)}</dt>
            <dd>{props.seller}</dd>
            {props.opened === null ? null : (
              <>
                <dt>{t('trade.openedOn', locale)}</dt>
                <dd>{props.opened}</dd>
              </>
            )}
          </dl>
          {props.children === undefined ? null : <div className="deal-below">{props.children}</div>}
        </CardContent>
      </Card>
    </div>
  );
}

/** A wallet's address on a deal: whole, and marked when it is the connected wallet. */
function Side({ address, wallet, locale }: { readonly address: string; readonly wallet: string; readonly locale: Locale }) {
  return <span className="deal-address">{address === wallet ? t('trade.addressYou', locale, { address }) : address}</span>;
}

export function DealCard(props: {
  readonly locale: Locale;
  readonly deal: Deal;
  /** The connected wallet, and the contract's referee: together they give the wallet's part in the deal. */
  readonly wallet: string;
  readonly referee: string;
  /** The time the list was read at, in seconds since 1970. */
  readonly now: number;
  /** Whether the wallet can pay the network's small fee: without test XLM no button is drawn. */
  readonly canAct: boolean;
  /** A change is underway somewhere on the page: every button rests. */
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly outcome: ChangeOutcome | null;
  readonly outside: boolean;
  /** Does `action` on `deal`, reporting each step, and answers when the page has shown how it ended. */
  readonly onAct: (deal: Deal, action: DealAction, onStage: (stage: ChangeStage) => void) => Promise<void>;
}) {
  const { locale, deal, wallet, now, busy } = props;
  const role: Role | null = roleIn(deal, wallet, props.referee);
  const actions = props.canAct ? actionsFor(deal, role, now) : [];
  const wait = waitWords(deal, role, now, locale);
  const { wait: buttonWait, run } = useWait();
  const [running, setRunning] = useState<DealAction | null>(null);
  // The question stays in `asked` while its window closes, so the words do not vanish before the window does.
  const [asked, setAsked] = useState<DealAction | null>(null);
  const [asking, setAsking] = useState(false);

  const start = async (action: DealAction) => {
    setRunning(action);
    try {
      await run((onStage) => props.onAct(deal, action, onStage), props.onBusy);
    } finally {
      setRunning(null);
    }
  };

  const press = (action: DealAction) => {
    if (!asksFirst(action)) {
      void start(action);
      return;
    }
    setAsked(action);
    setAsking(true);
  };

  const goAhead = () => {
    setAsking(false);
    if (asked !== null) void start(asked);
  };

  return (
    <DealSlip
      amount={deal.amount}
      buyer={<Side address={deal.buyer} locale={locale} wallet={wallet} />}
      description={isBlank(deal.description) ? null : deal.description}
      heading={t('trade.dealNumber', locale, { number: String(deal.number) })}
      label={role === null ? null : roleWords(role, locale)}
      locale={locale}
      opened={whenWords(deal.openedAt, locale)}
      seller={<Side address={deal.seller} locale={locale} wallet={wallet} />}
      stamp={stampOf(deal.state)}
      standing={standingOf(deal.state)}
      stateWords={stateWords(deal.state, locale)}
      station={stationOf(deal.state)}
      track={trackOf(deal)}
    >
      {wait === null ? null : <p className="deal-wait">{wait}</p>}

      {actions.length === 0 ? null : (
        <div className="deal-actions">
          {actions.map((action) => (
            <WaitButton
              busy={busy}
              key={action}
              locale={locale}
              onClick={() => press(action)}
              className={MAIN_ACTIONS.has(action) ? 'deal-step-main' : undefined}
              variant={action === 'raise-dispute' ? 'destructive' : 'outline'}
              wait={running === action ? buttonWait : null}
            >
              {actionWords(action, locale)}
            </WaitButton>
          ))}
        </div>
      )}

      {/* While a press on another deal or on the form is underway, these buttons rest: say why. */}
      {actions.length > 0 && busy && running === null ? <p className="deal-wait">{t('trade.stepUnderway', locale)}</p> : null}

      <OutcomeLine locale={locale} outcome={props.outcome} outside={props.outside} />

      <AlertDialog
        onOpenChange={(open) => {
          if (!open) setAsking(false);
        }}
        open={asking}
      >
        <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('trade.askTitle', locale, { number: String(deal.number) })}</AlertDialogTitle>
            <AlertDialogDescription>{asked === null ? null : askWords(asked, deal.amount, locale)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('trade.askCancel', locale)}</AlertDialogCancel>
            <AlertDialogAction onClick={goAhead}>{asked === null ? null : actionWords(asked, locale)}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DealSlip>
  );
}
