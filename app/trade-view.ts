/**
 * What the Pay on Arrival page shows, decided here and drawn elsewhere.
 *
 * Every function is pure: it takes what the page knows (the contract's
 * rules, the connected wallet, one deal, the time) and answers what to show.
 * The pages and the checks in `tests/` call the same code, so a button that
 * the contract would refuse is never drawn.
 *
 *  - {@link boardState}: which of the page's six states the contract is in;
 *  - {@link roleIn}: the part a wallet plays in a deal;
 *  - {@link actionsFor}: exactly the buttons that wallet may use on it now;
 *  - {@link changeFor}: the change each button asks of the contract;
 *  - {@link stationOf} and {@link stampOf}: where a deal's money stands on
 *    its route, and the stamp on its card;
 *  - {@link dealsInOrder}: a wallet's deals, those that wait for it first;
 *  - {@link checkOpenDeal}: what a buyer typed, checked before any press
 *    reaches the network.
 */

import { descriptionFits, isOpen } from '../lib/stellar/escrow.ts';
import type { Deal, DealChange, DealState, EscrowRules, RulesReading } from '../lib/stellar/escrow.ts';
import type { Locale } from '../lib/i18n/index.js';
import { isAccountAddress } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { readAmount } from './amount-text.ts';
import type { AmountProblem } from './amount-text.ts';

/* ------------------------------------------------------------------------ */
/* The contract, as the page finds it                                       */
/* ------------------------------------------------------------------------ */

/**
 * A value the contract was published with that this app cannot work with:
 *
 *  - `referee-not-a-wallet`: the referee is not a wallet's address, so nobody
 *    could ever sign a decision;
 *  - `money-not-test-xlm`: the money is not the test XLM's own contract, so
 *    the amounts on the page would not be test XLM.
 *
 * Both come from a wrong paste on Tellop's Stellar page, and publishing again
 * with the right values is the only way out.
 */
export type RulesProblem = 'referee-not-a-wallet' | 'money-not-test-xlm';

/** What is wrong with the values in `rules`; `testMoneyContract` is the test XLM's own address, from the kit. */
export function rulesProblems(rules: EscrowRules, testMoneyContract: string): readonly RulesProblem[] {
  const problems: RulesProblem[] = [];
  if (!isAccountAddress(rules.referee)) problems.push('referee-not-a-wallet');
  if (rules.moneyContract !== testMoneyContract) problems.push('money-not-test-xlm');
  return problems;
}

/**
 * Where the contract stands for the page:
 *
 *  - `not-published`: the person has not published it yet. Nothing is asked
 *    of the network;
 *  - `reading`: published, and its rules are being read;
 *  - `cleared`: published once, and gone since: the test network was cleared;
 *  - `problem`: its rules could not be read, for the reason given;
 *  - `wrong-values`: it answers, and it was published with a value that no
 *    deal can work with. Nothing is offered;
 *  - `ready`: its rules are read, and deals can be opened.
 */
export type BoardState =
  | { readonly kind: 'not-published' }
  | { readonly kind: 'reading' }
  | { readonly kind: 'cleared' }
  | { readonly kind: 'problem'; readonly reason: StellarProblem }
  | { readonly kind: 'wrong-values'; readonly problems: readonly RulesProblem[] }
  | { readonly kind: 'ready'; readonly rules: EscrowRules };

/**
 * The page's state for the contract at `contractId` (`null`: not published)
 * and what reading its rules answered (`null`: not yet). `testMoneyContract`
 * is the test XLM's own address, from the kit.
 */
export function boardState(contractId: string | null, reading: RulesReading | null, testMoneyContract: string): BoardState {
  if (contractId === null) return { kind: 'not-published' };
  if (reading === null) return { kind: 'reading' };
  if (reading.ok) {
    const { referee, moneyContract, daysToConfirm, dealsOpened } = reading;
    const rules = { referee, moneyContract, daysToConfirm, dealsOpened };
    const problems = rulesProblems(rules, testMoneyContract);
    return problems.length > 0 ? { kind: 'wrong-values', problems } : { kind: 'ready', rules };
  }
  return reading.reason === 'contract-not-found' ? { kind: 'cleared' } : { kind: 'problem', reason: reading.reason };
}

/**
 * Whether asking the same contract again can change a reading that failed for
 * `reason`: only when the trouble was on the way to the network. Any other
 * reason stays until the contract is published again, which gives it a new
 * address that the page learns only when it is loaded again.
 */
export function worthAskingAgain(reason: StellarProblem): boolean {
  return reason === 'unreachable' || reason === 'busy' || reason === 'unexpected-answer';
}

/* ------------------------------------------------------------------------ */
/* One deal, for one wallet                                                 */
/* ------------------------------------------------------------------------ */

/** The part a wallet plays in a deal. */
export type Role = 'buyer' | 'seller' | 'referee';

/** The part `wallet` plays in `deal`, or `null` when it plays none. `referee` is the contract's one referee. */
export function roleIn(deal: Deal, wallet: string, referee: string): Role | null {
  if (wallet === deal.buyer) return 'buyer';
  if (wallet === deal.seller) return 'seller';
  if (wallet === referee) return 'referee';
  return null;
}

/** A button on a deal. The two decisions are the referee's. */
export type DealAction = 'mark-sent' | 'confirm-arrived' | 'give-back' | 'take-payment' | 'raise-dispute' | 'pay-seller' | 'pay-buyer';

const NO_ACTIONS: readonly DealAction[] = Object.freeze([]);

/**
 * The buttons `role` may use on `deal` when the clock says `now` (seconds
 * since 1970): exactly the calls the contract takes from that wallet in that
 * state. The seller's "take the payment" appears from `waitEndsAt` on, the
 * moment the contract starts to allow it.
 */
export function actionsFor(deal: Deal, role: Role | null, now: number): readonly DealAction[] {
  if (role === null) return NO_ACTIONS;
  if (deal.state === 'waiting') {
    if (role === 'buyer') return ['confirm-arrived', 'raise-dispute'];
    if (role === 'seller') return ['mark-sent', 'give-back', 'raise-dispute'];
    return NO_ACTIONS;
  }
  if (deal.state === 'sent') {
    if (role === 'buyer') return ['confirm-arrived', 'raise-dispute'];
    if (role === 'seller') return now >= deal.waitEndsAt ? ['take-payment', 'give-back', 'raise-dispute'] : ['give-back', 'raise-dispute'];
    return NO_ACTIONS;
  }
  if (deal.state === 'disputed') return role === 'referee' ? ['pay-seller', 'pay-buyer'] : NO_ACTIONS;
  return NO_ACTIONS;
}

/** The change `action` asks of the contract for deal `number`. */
export function changeFor(action: DealAction, number: number): DealChange {
  switch (action) {
    case 'pay-seller':
      return { kind: 'decide', deal: number, paySeller: true };
    case 'pay-buyer':
      return { kind: 'decide', deal: number, paySeller: false };
    default:
      return { kind: action, deal: number };
  }
}

/**
 * Whether the page asks "are you sure?" before `action`: each of these ends
 * the deal's wait for good, or hands the decision to the referee for good.
 */
export function asksFirst(action: DealAction): boolean {
  return action === 'confirm-arrived' || action === 'give-back' || action === 'raise-dispute' || action === 'pay-seller' || action === 'pay-buyer';
}

/** How far a deal has come, for the three marks on its card. */
export type DealTrack = {
  /** The seller marked the goods as sent. */
  readonly sent: boolean;
  /** The money has left the contract. */
  readonly ended: boolean;
};

export function trackOf(deal: Deal): DealTrack {
  return { sent: deal.waitEndsAt > 0, ended: !isOpen(deal.state) };
}

/** The short label on a deal's card: still open, waiting for the referee, or ended. */
export type DealStanding = 'open' | 'disputed' | 'ended';

export function standingOf(state: DealState): DealStanding {
  if (state === 'disputed') return 'disputed';
  return isOpen(state) ? 'open' : 'ended';
}

/** A station on a deal's route: the buyer's wallet, the contract that holds the money, the seller's wallet. */
export type Station = 'buyer' | 'held' | 'seller';

/**
 * The station where a deal's money stands now, for the route on its card
 * (`money-route.tsx`): held in the contract while the deal is open, with the
 * seller once it was paid out, back with the buyer once it was returned.
 */
export function stationOf(state: DealState): Station {
  if (isOpen(state)) return 'held';
  return state === 'given-back' || state === 'referee-paid-buyer' ? 'buyer' : 'seller';
}

/** The stamp on a deal's card: none while it is simply open. */
export type DealStamp = 'dispute' | 'paid' | 'returned';

/** The stamp for a deal in `state`: "in dispute" while the referee decides, then how the money left the contract. */
export function stampOf(state: DealState): DealStamp | null {
  if (state === 'disputed') return 'dispute';
  if (isOpen(state)) return null;
  return stationOf(state) === 'seller' ? 'paid' : 'returned';
}

/**
 * `deals` in the order the page lists them for `wallet`: first the deals that
 * wait for a step from this wallet (it has a button on them when the clock
 * says `now`), then the other open deals, then the ended ones. In each group
 * the newest deal comes first.
 */
export function dealsInOrder(deals: readonly Deal[], wallet: string, referee: string, now: number): readonly Deal[] {
  const group = (deal: Deal): number => {
    if (actionsFor(deal, roleIn(deal, wallet, referee), now).length > 0) return 0;
    return isOpen(deal.state) ? 1 : 2;
  };
  return [...deals].sort((one, other) => group(one) - group(other) || other.number - one.number);
}

/** Only marks that draw nothing: control marks, every kind of space, and the marks that only join letters or set their direction. */
const DRAWS_NOTHING = /^[\u0000-\u0020\u007f-\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u2064\u3000\ufeff]*$/;

/** Whether a description has nothing to read in it: somebody else wrote it, and it may hold only spaces or marks that no reader draws. */
export function isBlank(description: string): boolean {
  return DRAWS_NOTHING.test(description);
}

/* ------------------------------------------------------------------------ */
/* Opening a deal                                                           */
/* ------------------------------------------------------------------------ */

/** Why a typed seller address cannot be used. */
export type SellerProblem = 'empty' | 'not-an-address' | 'own-wallet' | 'referee';

/** Why a typed description cannot be used. */
export type DescriptionProblem = 'empty' | 'too-long';

/** What a buyer typed into the "open a deal" form. */
export type OpenDealText = { readonly seller: string; readonly amount: string; readonly description: string };

export type OpenDealCheck =
  | { readonly ok: true; readonly change: Extract<DealChange, { readonly kind: 'open' }> }
  | {
      readonly ok: false;
      readonly seller: SellerProblem | null;
      readonly amount: AmountProblem | null;
      readonly description: DescriptionProblem | null;
    };

function sellerProblem(seller: string, wallet: string, referee: string): SellerProblem | null {
  if (seller === '') return 'empty';
  if (!isAccountAddress(seller)) return 'not-an-address';
  if (seller === wallet) return 'own-wallet';
  if (seller === referee) return 'referee';
  return null;
}

function descriptionProblem(description: string): DescriptionProblem | null {
  if (description === '') return 'empty';
  return descriptionFits(description) ? null : 'too-long';
}

/**
 * What the buyer `wallet` typed, checked the way the contract will check it:
 * a seller that is a wallet address, not the buyer's own and not the
 * referee's; an amount above zero; a description of 1 to 120 bytes. Spaces
 * around each part are dropped. Every part is checked, so the form can show
 * all its problems at once.
 */
export function checkOpenDeal(typed: OpenDealText, wallet: string, referee: string, locale: Locale): OpenDealCheck {
  const seller = typed.seller.trim();
  const description = typed.description.trim();
  const amount = readAmount(typed.amount, locale);
  const problems = {
    seller: sellerProblem(seller, wallet, referee),
    amount: amount.ok ? null : amount.problem,
    description: descriptionProblem(description),
  };
  if (!amount.ok || problems.seller !== null || problems.description !== null) return { ok: false, ...problems };
  return { ok: true, change: { kind: 'open', seller, amount: amount.stroops, description } };
}
