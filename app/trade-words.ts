/**
 * The Pay on Arrival page's words for what the contract says: where a deal
 * stands, what each button is called, what a change did, and why one was
 * turned down.
 *
 * A state, a button or a refusal is never a sentence itself: this is where
 * it becomes one, in the reader's language, from `lib/i18n/locales/`. Each
 * key is written out one by one rather than built from a name, so Tellop's
 * word checks, which look for message keys written in the code, can see
 * every one of them.
 */

import { formatDate, formatDecimal, formatTime } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { MOST_DEALS_IN_A_LIST, escrowRefusal } from '../lib/stellar/escrow.ts';
import type { Deal, DealChange, DealState, EscrowRefusal } from '../lib/stellar/escrow.ts';
import { formatTestMoney } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { problemWords } from './stellar-problems.ts';
import type { DealAction, DealStamp, DealStanding, DescriptionProblem, Role, RulesProblem, SellerProblem, Station } from './trade-view.ts';

/* ------------------------------------------------------------------------ */
/* Amounts, days and times                                                  */
/* ------------------------------------------------------------------------ */

/** An amount of stroops as "12.5 test XLM", with the reader's own decimal mark. */
export function amountWords(stroops: bigint, locale: Locale): string {
  return t('stellar.testMoney', locale, { amount: formatDecimal(formatTestMoney(stroops), locale) });
}

/** A count of days, as "1 day" or "7 days". */
export function daysWords(days: number, locale: Locale): string {
  return t(days === 1 ? 'trade.dayOne' : 'trade.dayMany', locale, { count: String(days) });
}

/** A moment the contract gives (seconds since 1970) as a day and a time of day, in the reader's own zone. */
export function whenWords(seconds: number, locale: Locale): string {
  const moment = new Date(seconds * 1000);
  return t('trade.when', locale, { date: formatDate(moment, locale), time: formatTime(moment, locale) });
}

/* ------------------------------------------------------------------------ */
/* A deal                                                                   */
/* ------------------------------------------------------------------------ */

/** Where a deal stands and who has the money, as one or two sentences. */
export function stateWords(state: DealState, locale: Locale): string {
  switch (state) {
    case 'waiting':
      return t('trade.stateWaiting', locale);
    case 'sent':
      return t('trade.stateSent', locale);
    case 'disputed':
      return t('trade.stateDisputed', locale);
    case 'confirmed':
      return t('trade.stateConfirmed', locale);
    case 'time-passed':
      return t('trade.stateTimePassed', locale);
    case 'given-back':
      return t('trade.stateGivenBack', locale);
    case 'referee-paid-seller':
      return t('trade.stateRefereePaidSeller', locale);
    case 'referee-paid-buyer':
      return t('trade.stateRefereePaidBuyer', locale);
  }
}

/** The short label on a deal's card. */
export function standingWords(standing: DealStanding, locale: Locale): string {
  switch (standing) {
    case 'open':
      return t('trade.badgeOpen', locale);
    case 'disputed':
      return t('trade.badgeDisputed', locale);
    case 'ended':
      return t('trade.badgeEnded', locale);
  }
}

/** The words on a deal's stamp. */
export function stampWords(stamp: DealStamp, locale: Locale): string {
  switch (stamp) {
    case 'dispute':
      return t('trade.badgeDisputed', locale);
    case 'paid':
      return t('trade.stampPaid', locale);
    case 'returned':
      return t('trade.stampReturned', locale);
  }
}

/** The name of a station on a deal's route. */
export function stationWords(station: Station, locale: Locale): string {
  switch (station) {
    case 'buyer':
      return t('trade.buyer', locale);
    case 'held':
      return t('trade.stationHeld', locale);
    case 'seller':
      return t('trade.seller', locale);
  }
}

/** The part the connected wallet plays in a deal. */
export function roleWords(role: Role, locale: Locale): string {
  switch (role) {
    case 'buyer':
      return t('trade.roleBuyer', locale);
    case 'seller':
      return t('trade.roleSeller', locale);
    case 'referee':
      return t('trade.roleReferee', locale);
  }
}

/** The words on a deal's button. */
export function actionWords(action: DealAction, locale: Locale): string {
  switch (action) {
    case 'mark-sent':
      return t('trade.actMarkSent', locale);
    case 'confirm-arrived':
      return t('trade.actConfirm', locale);
    case 'give-back':
      return t('trade.actGiveBack', locale);
    case 'take-payment':
      return t('trade.actTake', locale);
    case 'raise-dispute':
      return t('trade.actDispute', locale);
    case 'pay-seller':
      return t('trade.actPaySeller', locale);
    case 'pay-buyer':
      return t('trade.actPayBuyer', locale);
  }
}

/**
 * What the buyer's days mean for the wallet looking at a deal whose goods are
 * sent, when the clock says `now` (seconds since 1970); `null` for any other
 * deal and for the referee. The seller may take the payment from `waitEndsAt`
 * on, so that moment already counts as "passed".
 */
export function waitWords(deal: Deal, role: Role | null, now: number, locale: Locale): string | null {
  if (deal.state !== 'sent' || (role !== 'buyer' && role !== 'seller')) return null;
  const passed = now >= deal.waitEndsAt;
  const when = { when: whenWords(deal.waitEndsAt, locale) };
  if (role === 'buyer') return passed ? t('trade.waitBuyerAfter', locale) : t('trade.waitBuyer', locale, when);
  return passed ? t('trade.waitSellerAfter', locale) : t('trade.waitSellerBefore', locale, when);
}

/**
 * What the page asks before a button that cannot be taken back
 * (`asksFirst` in `trade-view.ts`); `null` for a button that asks nothing.
 */
export function askWords(action: DealAction, amount: bigint, locale: Locale): string | null {
  const values = { amount: amountWords(amount, locale) };
  switch (action) {
    case 'confirm-arrived':
      return t('trade.askConfirm', locale, values);
    case 'give-back':
      return t('trade.askGiveBack', locale, values);
    case 'raise-dispute':
      return t('trade.askDispute', locale, values);
    case 'pay-seller':
      return t('trade.askPaySeller', locale, values);
    case 'pay-buyer':
      return t('trade.askPayBuyer', locale, values);
    default:
      return null;
  }
}

/** What a change did, once the network confirmed it. `amount` is the deal's whole amount. */
export function doneWords(change: DealChange, amount: bigint, locale: Locale): string {
  const values = { amount: amountWords(amount, locale) };
  switch (change.kind) {
    case 'open':
      return t('trade.opened', locale, values);
    case 'mark-sent':
      return t('trade.doneMarkSent', locale);
    case 'confirm-arrived':
      return t('trade.doneConfirm', locale, values);
    case 'give-back':
      return t('trade.doneGiveBack', locale, values);
    case 'take-payment':
      return t('trade.doneTake', locale, values);
    case 'raise-dispute':
      return t('trade.doneDispute', locale);
    case 'decide':
      return change.paySeller ? t('trade.donePaySeller', locale, values) : t('trade.donePayBuyer', locale, values);
  }
}

/* ------------------------------------------------------------------------ */
/* Refusals                                                                 */
/* ------------------------------------------------------------------------ */

/**
 * The contract's own refusal, by its name (`ESCROW_REFUSALS`), in words. Two
 * of them are made only while the contract is published, on Tellop's Stellar
 * page, so no press on this page can meet them: they keep the kit's general
 * words.
 */
export function refusalWords(refusal: EscrowRefusal, locale: Locale): string {
  const most = { most: String(MOST_DEALS_IN_A_LIST) };
  switch (refusal) {
    case 'days-out-of-range':
    case 'referee-is-money-contract':
      return problemWords('call-refused', locale);
    case 'amount-not-positive':
      return t('trade.refusedAmountNotPositive', locale);
    case 'description-out-of-range':
      return t('trade.refusedDescription', locale);
    case 'same-wallet':
      return t('trade.refusedSameWallet', locale);
    case 'referee-takes-no-part':
      return t('trade.refusedRefereeTakesNoPart', locale);
    case 'not-enough-test-money':
      return t('trade.refusedNotEnoughTestMoney', locale);
    case 'buyer-list-full':
      return t('trade.refusedBuyerListFull', locale, most);
    case 'seller-list-full':
      return t('trade.refusedSellerListFull', locale, most);
    case 'no-such-deal':
      return t('trade.refusedNoSuchDeal', locale);
    case 'deal-ended':
      return t('trade.refusedDealEnded', locale);
    case 'in-dispute':
      return t('trade.refusedInDispute', locale);
    case 'already-sent':
      return t('trade.refusedAlreadySent', locale);
    case 'not-sent-yet':
      return t('trade.refusedNotSentYet', locale);
    case 'too-early':
      return t('trade.refusedTooEarly', locale);
    case 'not-part-of-deal':
      return t('trade.refusedNotPartOfDeal', locale);
    case 'not-in-dispute':
      return t('trade.refusedNotInDispute', locale);
  }
}

/**
 * The test money's own numbers that a deal can meet (they are small, the
 * escrow's start at 900). 10: the wallet that pays has too little to send,
 * counting the small amount every wallet keeps. 6 and 14: the wallet that
 * would be paid has never been used on the test network.
 */
const MONEY_SHORT = 10;
const WALLET_NOT_STARTED: readonly number[] = Object.freeze([6, 14]);

/** A change that did not go ahead, as `changeDeal` in `lib/stellar/escrow.ts` answers it. */
export type ChangeProblem = { readonly reason: StellarProblem; readonly code?: number; readonly hash: string | null };

/**
 * Why a change did not go ahead, in words:
 *
 *  - the contract's own refusal (900 to 916), in its own words;
 *  - the test money's refusals a deal can meet, in the app's words;
 *  - a change the network turned down after the wallet signed it (it has a
 *    reference, `hash`): somebody else changed the contract at the same
 *    moment, so the person reads again and tries once more;
 *  - everything else in the kit's own words for its reason.
 */
export function changeProblemWords(problem: ChangeProblem, locale: Locale): string {
  if (problem.reason === 'call-refused') {
    const refusal = escrowRefusal(problem.code);
    if (refusal !== null) return refusalWords(refusal, locale);
    if (problem.code === MONEY_SHORT) return t('trade.refusedMoneyShort', locale);
    if (problem.code !== undefined && WALLET_NOT_STARTED.includes(problem.code)) return t('trade.refusedNewWallet', locale);
    if (problem.code === undefined && problem.hash !== null) return t('trade.changedMeanwhile', locale);
  }
  if (problem.reason === 'rejected' && problem.hash !== null) return t('trade.changedMeanwhile', locale);
  return problemWords(problem.reason, locale);
}

/** A value the contract was published with that no deal can work with (`rulesProblems` in `trade-view.ts`), in words. */
export function rulesProblemWords(problem: RulesProblem, locale: Locale): string {
  switch (problem) {
    case 'referee-not-a-wallet':
      return t('trade.wrongReferee', locale);
    case 'money-not-test-xlm':
      return t('trade.wrongMoney', locale);
  }
}

/* ------------------------------------------------------------------------ */
/* The "open a deal" form                                                   */
/* ------------------------------------------------------------------------ */

/** Why a typed seller address cannot be used, in words. Each says what the contract itself would say. */
export function sellerProblemWords(problem: SellerProblem, locale: Locale): string {
  switch (problem) {
    case 'empty':
      return t('trade.sellerEmpty', locale);
    case 'not-an-address':
      return problemWords('invalid-address', locale);
    case 'own-wallet':
      return refusalWords('same-wallet', locale);
    case 'referee':
      return refusalWords('referee-takes-no-part', locale);
  }
}

/** Why a typed description cannot be used, in words. `most` is the room a description has, in bytes. */
export function descriptionProblemWords(problem: DescriptionProblem, most: number, locale: Locale): string {
  switch (problem) {
    case 'empty':
      return t('trade.descriptionEmpty', locale);
    case 'too-long':
      return t('trade.descriptionTooLong', locale, { most: String(most) });
  }
}
