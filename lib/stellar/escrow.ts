/**
 * The app's calls to its `escrow` contract (`contracts/escrow/`): a buyer's
 * test XLM waits in the contract until the deal ends. Amounts are whole
 * stroops, counted as a `bigint`.
 *
 * Built on the three general calls of `contract.ts`, as `docs/stellar/contracts.md`
 * says ("Calling it from the page"):
 *
 *  - {@link readRules}: the referee's wallet, the test money's contract, the
 *    buyer's days to confirm and how many deals were opened. One read, nothing
 *    signed: the page's one reading as it loads, once the contract is published;
 *  - {@link readDealsOf}: the deals in one wallet's lists (at most 20 as buyer
 *    and 20 as seller; for the referee at most 20 disputes), each with
 *    everything the page shows about it. One read, after the wallet connects;
 *  - {@link readDeal}: one deal by its number;
 *  - {@link prepareDealChange}: one change ({@link DealChange}) prepared for
 *    the connected wallet to sign. A refusal the contract would make is found
 *    here, before the person signs anything;
 *  - {@link changeDeal}: prepared, signed in the wallet (`signWithWallet`) and
 *    sent (`sendCall`), each step reported through `onStage` so the page can
 *    say what it waits for.
 *
 * Every answer is `{ ok: true, ... }` or `{ ok: false, reason, code? }`, where
 * `reason` is one of `STELLAR_PROBLEMS` and `code` is the contract's own number
 * when it said no (`call-refused`): {@link escrowRefusal} names it. Every
 * answer the network gives is checked for its shape before use.
 *
 * The contract's address comes from its record, through
 * `loadContractRecord('escrow')` on the server; never written here.
 */

import { prepareCall, readContract, sendCall } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { signWithWallet } from './freighter.ts';
import { isRecord } from './http.ts';
import { MAX_STROOPS, isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/* ------------------------------------------------------------------------ */
/* The contract's own limits, states and refusals                           */
/* ------------------------------------------------------------------------ */

/** The longest description of a deal, in bytes: a letter such as "ş" is two (`MOST_DESCRIPTION_BYTES` in the contract). */
export const MOST_DESCRIPTION_BYTES = 120;

/**
 * The most deals one list holds (`MOST_DEALS_IN_A_LIST` in the contract). A
 * wallet has two lists, its deals as buyer and its deals as seller; the
 * referee has one, the disputes.
 */
export const MOST_DEALS_IN_A_LIST = 20;

/** The most deals the contract answers for one wallet: both of its lists, full. */
const MOST_DEALS_OF_A_WALLET = 2 * MOST_DEALS_IN_A_LIST;

/** The fewest and the most days a buyer may be given to confirm (the contract's publish value `days_to_confirm`). */
export const LEAST_DAYS_TO_CONFIRM = 1;
export const MOST_DAYS_TO_CONFIRM = 30;

/** The largest deal number the contract can give (a `u32`). */
const MOST_DEAL_NUMBER = 4_294_967_295;

/**
 * Where a deal stands, in the order of the contract's own numbers for it (0 to
 * 7, `DealState`). The first three are open: the money is in the contract. The
 * last five say how the deal ended and who has the money.
 */
export const DEAL_STATES = Object.freeze([
  /** The money waits; the seller has not marked the goods as sent. */
  'waiting',
  /** The seller marked the goods as sent; the buyer's days to confirm run. */
  'sent',
  /** A dispute was raised; only the referee decides. */
  'disputed',
  /** The buyer confirmed that the goods arrived: the seller was paid. */
  'confirmed',
  /** The buyer's days passed with no answer: the seller took the payment. */
  'time-passed',
  /** The seller gave the money back to the buyer. */
  'given-back',
  /** The referee decided the dispute for the seller: the seller was paid. */
  'referee-paid-seller',
  /** The referee decided the dispute for the buyer: the buyer has the money again. */
  'referee-paid-buyer',
] as const);

export type DealState = (typeof DEAL_STATES)[number];

/** Whether the deal's money is still in the contract. */
export function isOpen(state: DealState): boolean {
  return state === 'waiting' || state === 'sent' || state === 'disputed';
}

/** The contract's own refusals, by their number (`Error` in the contract). */
export const ESCROW_REFUSALS = Object.freeze({
  900: 'days-out-of-range',
  901: 'amount-not-positive',
  902: 'description-out-of-range',
  903: 'same-wallet',
  904: 'referee-takes-no-part',
  905: 'not-enough-test-money',
  906: 'buyer-list-full',
  907: 'seller-list-full',
  908: 'no-such-deal',
  909: 'deal-ended',
  910: 'in-dispute',
  911: 'already-sent',
  912: 'not-sent-yet',
  913: 'too-early',
  914: 'not-part-of-deal',
  915: 'not-in-dispute',
  916: 'referee-is-money-contract',
} as const);

export type EscrowRefusal = (typeof ESCROW_REFUSALS)[keyof typeof ESCROW_REFUSALS];

/** The contract's refusal with the number `code`, or `null` for a number that is not one of its own. */
export function escrowRefusal(code: number | undefined): EscrowRefusal | null {
  if (code === undefined || !Object.hasOwn(ESCROW_REFUSALS, code)) return null;
  return ESCROW_REFUSALS[code as keyof typeof ESCROW_REFUSALS];
}

/** Whether a deal's description fits the contract: from 1 to 120 bytes. */
export function descriptionFits(description: string): boolean {
  const bytes = new TextEncoder().encode(description).length;
  return bytes >= 1 && bytes <= MOST_DESCRIPTION_BYTES;
}

/* ------------------------------------------------------------------------ */
/* What the calls answer                                                    */
/* ------------------------------------------------------------------------ */

/** A call that did not go ahead, and why. `code` is the contract's own number when it refused. */
export type EscrowProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

/**
 * The values the contract was published with, and how many deals it has seen.
 * The two addresses are whatever the person filled in before publishing: the
 * page checks that the referee is a wallet and that the money is the test
 * XLM's own contract before it offers anything (`rulesProblems` in
 * `app/trade-view.ts`).
 */
export type EscrowRules = {
  /** The one address that decides disputes. It is never a deal's buyer or seller. */
  readonly referee: string;
  /** The contract that holds every deal's amount for this contract: the test XLM's own, when the values were filled in right. */
  readonly moneyContract: string;
  /** How many days a buyer has, after the goods are marked as sent, before the seller may take the payment. */
  readonly daysToConfirm: number;
  /** How many deals were opened so far: also the newest deal's number. */
  readonly dealsOpened: number;
};

/** One deal, as the contract keeps it. */
export type Deal = {
  /** The deal's number: 1 for the first deal, then 2, 3 and so on. */
  readonly number: number;
  readonly buyer: string;
  readonly seller: string;
  /** The test XLM held for this deal, in stroops. */
  readonly amount: bigint;
  /**
   * The buyer's short description. Anyone can open a deal, so it is somebody
   * else's text: show it only as plain text, and expect anything in it. It can
   * read as empty too (a mark that no reader draws), so the page has words of
   * its own for a blank one.
   */
  readonly description: string;
  readonly state: DealState;
  /** When the buyer opened the deal, in seconds since 1970 (the network's own clock). */
  readonly openedAt: number;
  /** From when the seller may take the payment, in seconds since 1970; 0 until the goods are marked as sent. */
  readonly waitEndsAt: number;
};

export type RulesReading = ({ readonly ok: true } & EscrowRules) | EscrowProblem;

export type DealReading = { readonly ok: true; readonly deal: Deal } | EscrowProblem;

/** `deals` is oldest first, by the deals' numbers. */
export type DealsReading = { readonly ok: true; readonly deals: readonly Deal[] } | EscrowProblem;

const UNEXPECTED: EscrowProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });
const INVALID_VALUE: EscrowProblem = Object.freeze({ ok: false, reason: 'invalid-value' });
const INVALID_ADDRESS: EscrowProblem = Object.freeze({ ok: false, reason: 'invalid-address' });

function problemOf(answer: { readonly reason: StellarProblem; readonly code?: number }): EscrowProblem {
  return answer.code === undefined ? { ok: false, reason: answer.reason } : { ok: false, reason: answer.reason, code: answer.code };
}

/* ------------------------------------------------------------------------ */
/* Checking an answer's shape                                               */
/* ------------------------------------------------------------------------ */

function isWholeNumber(value: unknown, least: number, most: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= least && value <= most;
}

function isDealNumber(value: unknown): value is number {
  return isWholeNumber(value, 1, MOST_DEAL_NUMBER);
}

/** A wallet's address or, for a deal another contract takes part in, a contract's. */
function isAnyAddress(value: unknown): value is string {
  return isAccountAddress(value) || isContractAddress(value);
}

/** A time the contract answers (a `u64` of seconds) as a number, or `null` when it is not one. */
function secondsOf(value: unknown): number | null {
  if (typeof value !== 'bigint' || value < BigInt(0) || value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(value);
}

/** The contract's `Deal` as this library's {@link Deal}, or `null` when any part of it is not as the contract writes it. */
function dealOf(value: unknown): Deal | null {
  if (!isRecord(value)) return null;
  const { number, buyer, seller, amount, description, state } = value;
  if (!isDealNumber(number) || !isAnyAddress(buyer) || !isAnyAddress(seller)) return null;
  if (typeof amount !== 'bigint' || amount <= BigInt(0) || amount > MAX_STROOPS) return null;
  // Somebody else wrote the description, so a deal is never refused for what it says: only for a shape the
  // contract cannot give. Text the network gives back is never longer in characters than in bytes.
  if (typeof description !== 'string' || description.length > MOST_DESCRIPTION_BYTES) return null;
  if (!isWholeNumber(state, 0, DEAL_STATES.length - 1)) return null;
  const openedAt = secondsOf(value.opened_at);
  const waitEndsAt = secondsOf(value.wait_ends_at);
  if (openedAt === null || waitEndsAt === null) return null;
  return { number, buyer, seller, amount, description, state: DEAL_STATES[state], openedAt, waitEndsAt };
}

/* ------------------------------------------------------------------------ */
/* Reading                                                                  */
/* ------------------------------------------------------------------------ */

/** The contract's published values and its count of deals: one read, nothing signed. */
export async function readRules(contractId: string, endpoints?: Endpoints): Promise<RulesReading> {
  const reading = await readContract(contractId, 'rules', [], endpoints);
  if (!reading.ok) return problemOf(reading);
  const rules = reading.value;
  if (!isRecord(rules)) return UNEXPECTED;
  const { referee, money_contract: moneyContract, days_to_confirm: daysToConfirm, deals_opened: dealsOpened } = rules;
  if (!isAnyAddress(referee) || !isAnyAddress(moneyContract)) return UNEXPECTED;
  if (!isWholeNumber(daysToConfirm, LEAST_DAYS_TO_CONFIRM, MOST_DAYS_TO_CONFIRM)) return UNEXPECTED;
  if (!isWholeNumber(dealsOpened, 0, MOST_DEAL_NUMBER)) return UNEXPECTED;
  return { ok: true, referee, moneyContract, daysToConfirm, dealsOpened };
}

/**
 * The deals in `wallet`'s lists, oldest first: at most 20 as buyer and 20 as
 * seller, or for the referee at most 20 disputes. One read, nothing signed.
 */
export async function readDealsOf(contractId: string, wallet: string, endpoints?: Endpoints): Promise<DealsReading> {
  if (!isAccountAddress(wallet)) return INVALID_ADDRESS;
  const reading = await readContract(contractId, 'deals_of', [{ type: 'address', value: wallet }], endpoints);
  if (!reading.ok) return problemOf(reading);
  if (!Array.isArray(reading.value) || reading.value.length > MOST_DEALS_OF_A_WALLET) return UNEXPECTED;
  const deals: Deal[] = [];
  for (const value of reading.value) {
    const deal = dealOf(value);
    if (deal === null) return UNEXPECTED;
    deals.push(deal);
  }
  // The contract answers one list after the other; a deal's number says how old it is.
  deals.sort((one, other) => one.number - other.number);
  return { ok: true, deals };
}

/** Deal `number` as it stands now: one read, nothing signed. A number no deal has is `call-refused` with code 908. */
export async function readDeal(contractId: string, number: number, endpoints?: Endpoints): Promise<DealReading> {
  if (!isDealNumber(number)) return INVALID_VALUE;
  const reading = await readContract(contractId, 'deal', [{ type: 'u32', value: BigInt(number) }], endpoints);
  if (!reading.ok) return problemOf(reading);
  const deal = dealOf(reading.value);
  return deal === null || deal.number !== number ? UNEXPECTED : { ok: true, deal };
}

/* ------------------------------------------------------------------------ */
/* Changing a deal                                                          */
/* ------------------------------------------------------------------------ */

/**
 * One change a wallet asks of the contract. The wallet that sends it is the
 * one that acts, and the contract refuses any other:
 *
 *  - `open`: the wallet, as buyer, opens a deal with `seller`; `amount` stroops
 *    move from the wallet into the contract;
 *  - `mark-sent`: the seller marks the goods as sent; the buyer's days start;
 *  - `confirm-arrived`: the buyer confirms; the seller is paid;
 *  - `give-back`: the seller gives the money back to the buyer;
 *  - `take-payment`: the seller takes the payment after the buyer's days;
 *  - `raise-dispute`: the buyer or the seller hands the decision to the referee;
 *  - `decide`: the referee pays the seller (`paySeller` true) or gives the
 *    money back to the buyer (`paySeller` false).
 */
export type DealChange =
  | { readonly kind: 'open'; readonly seller: string; readonly amount: bigint; readonly description: string }
  | { readonly kind: 'mark-sent' | 'confirm-arrived' | 'give-back' | 'take-payment' | 'raise-dispute'; readonly deal: number }
  | { readonly kind: 'decide'; readonly deal: number; readonly paySeller: boolean };

export type PreparedDealChange = { readonly ok: true; readonly xdr: string } | EscrowProblem;

/** How a change ended. `hash` is set when it is, or may be, on the network. */
export type DealChangeResult = { readonly ok: true; readonly hash: string } | (EscrowProblem & { readonly hash: string | null });

/** The steps of a change, in order. */
export type DealChangeStage = 'preparing' | 'approving' | 'sending';

type ContractCall = { readonly method: string; readonly args: readonly ContractArgument[] };

const address = (value: string): ContractArgument => ({ type: 'address', value });
const dealNumber = (value: number): ContractArgument => ({ type: 'u32', value: BigInt(value) });

/** The contract's call for `change` sent by `wallet`, or the problem with what was handed in. */
function callFor(wallet: string, change: DealChange): ContractCall | EscrowProblem {
  if (change.kind === 'open') {
    if (!isAccountAddress(change.seller)) return INVALID_ADDRESS;
    if (typeof change.amount !== 'bigint' || typeof change.description !== 'string') return INVALID_VALUE;
    return {
      method: 'open_deal',
      args: [address(wallet), address(change.seller), { type: 'i128', value: change.amount }, { type: 'string', value: change.description }],
    };
  }
  if (!isDealNumber(change.deal)) return INVALID_VALUE;
  switch (change.kind) {
    case 'mark-sent':
      return { method: 'mark_sent', args: [dealNumber(change.deal)] };
    case 'confirm-arrived':
      return { method: 'confirm_arrived', args: [dealNumber(change.deal)] };
    case 'give-back':
      return { method: 'give_back', args: [dealNumber(change.deal)] };
    case 'take-payment':
      return { method: 'take_payment', args: [dealNumber(change.deal)] };
    case 'raise-dispute':
      return { method: 'raise_dispute', args: [address(wallet), dealNumber(change.deal)] };
    case 'decide':
      if (typeof change.paySeller !== 'boolean') return INVALID_VALUE;
      return { method: 'decide', args: [dealNumber(change.deal), { type: 'bool', value: change.paySeller }] };
    default:
      return INVALID_VALUE;
  }
}

/**
 * `change`, prepared for the connected wallet `wallet` (`G...`) to sign. The
 * contract's own refusal comes back here with its number, and a change only
 * another wallet may make is `needs-another-signature`: nothing is signed.
 */
export async function prepareDealChange(
  contractId: string,
  wallet: string,
  change: DealChange,
  endpoints?: Endpoints,
): Promise<PreparedDealChange> {
  if (!isAccountAddress(wallet)) return INVALID_ADDRESS;
  const call = callFor(wallet, change);
  if ('ok' in call) return call;
  const prepared = await prepareCall(contractId, call.method, call.args, wallet, endpoints);
  return prepared.ok ? { ok: true, xdr: prepared.xdr } : problemOf(prepared);
}

/**
 * Sends what the wallet signed and waits a bounded time. One that may still go
 * through is `still-pending` with its `hash`; one refused on the network keeps
 * its `hash` too (it is on the explorer). One the network never took has none.
 */
export async function sendSignedChange(signedXdr: string, endpoints?: Endpoints): Promise<DealChangeResult> {
  const sent = await sendCall(signedXdr, endpoints);
  if (sent.ok) return { ok: true, hash: sent.hash };
  const hash = sent.hash ?? null;
  if (sent.status === 'pending') return { ok: false, reason: 'still-pending', hash };
  return { ...problemOf(sent), hash: sent.status === 'failed' ? hash : null };
}

const NO_STAGES = (): void => {};

/**
 * `change` from start to end: prepared, signed in `wallet` and sent. After it
 * succeeds, read the wallet's deals again once ({@link readDealsOf}).
 */
export async function changeDeal(
  contractId: string,
  wallet: string,
  change: DealChange,
  onStage: (stage: DealChangeStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<DealChangeResult> {
  onStage('preparing');
  const prepared = await prepareDealChange(contractId, wallet, change, endpoints);
  if (!prepared.ok) return { ...prepared, hash: null };
  onStage('approving');
  const signed = await signWithWallet(prepared.xdr, wallet);
  if (!signed.ok) return { ok: false, reason: signed.reason, hash: null };
  onStage('sending');
  return sendSignedChange(signed.signedXdr, endpoints);
}
