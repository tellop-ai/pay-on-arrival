/**
 * What the Pay on Arrival page decides and what it says, with nothing drawn.
 *
 * `app/trade-view.ts` decides: the contract's state for the page, the part a
 * wallet plays in a deal, exactly the buttons it may use, the change each
 * button asks for, and whether what a buyer typed can open a deal.
 * `app/trade-words.ts` turns states, buttons, results and refusals into
 * sentences. Both are pure, so every edge is tried here: each side of the
 * moment the buyer's days end, a description of exactly 120 bytes and of 121,
 * a Turkish letter that takes the room of two, the decimal mark of each
 * language, every one of the contract's refusals.
 *
 * It also holds the app's own words (`trade.*`, `app.title`, `app.tagline` in
 * `lib/i18n/locales/`) to what the store asks of them: English and Turkish
 * both there, every word used by the page and every word the page uses
 * written, amounts read "test XLM", and nothing that calls the contract
 * checked or offers the main network.
 *
 * Every locale is passed in by the test. Nothing here reaches the network or
 * writes a file.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import { BENEFICIARY, CONTRACT_ID, FRIEND, WALLET, testAccount } from './fixtures/stellar/fake-network.mjs';

import { problemWords } from '../app/stellar-problems.ts';
import {
  actionsFor,
  asksFirst,
  boardState,
  changeFor,
  checkOpenDeal,
  dealsInOrder,
  isBlank,
  roleIn,
  rulesProblems,
  stampOf,
  standingOf,
  stationOf,
  trackOf,
  worthAskingAgain,
} from '../app/trade-view.ts';
import {
  actionWords,
  amountWords,
  askWords,
  changeProblemWords,
  daysWords,
  descriptionProblemWords,
  doneWords,
  refusalWords,
  roleWords,
  rulesProblemWords,
  sellerProblemWords,
  stampWords,
  standingWords,
  stateWords,
  stationWords,
  waitWords,
  whenWords,
} from '../app/trade-words.ts';
import { MESSAGES, t } from '../lib/i18n/index.js';
import { TEST_MONEY_CONTRACT } from '../lib/stellar/deployment.ts';
import {
  DEAL_STATES,
  ESCROW_REFUSALS,
  LEAST_DAYS_TO_CONFIRM,
  MOST_DAYS_TO_CONFIRM,
  MOST_DEALS_IN_A_LIST,
  MOST_DESCRIPTION_BYTES,
  isOpen,
} from '../lib/stellar/escrow.ts';
import { STELLAR_PROBLEMS } from '../lib/stellar/network.ts';

const LANGUAGES = ['en', 'tr'];

const BUYER = WALLET.publicKey();
const SELLER = FRIEND.publicKey();
const REFEREE = BENEFICIARY.publicKey();
const STRANGER = testAccount(4).publicKey();

const ROLES = ['buyer', 'seller', 'referee'];
const ACTIONS = ['mark-sent', 'confirm-arrived', 'give-back', 'take-payment', 'raise-dispute', 'pay-seller', 'pay-buyer'];

/** The moment the buyer's days end in the deals below, in seconds since 1970. */
const WAIT_ENDS_AT = 1_800_000_000;

/** A change's reference on the network, made here so that it is nobody's. */
const REFERENCE = 'ab'.repeat(32);

function deal(overrides = {}) {
  return {
    number: 3,
    buyer: BUYER,
    seller: SELLER,
    amount: 250_000_000n,
    description: 'A used bicycle',
    state: 'waiting',
    openedAt: WAIT_ENDS_AT - 86_400,
    waitEndsAt: 0,
    ...overrides,
  };
}

/** `count` values that are all different, as a check that none of them shares its words with another. */
function assertAllDifferent(values, label) {
  assert.equal(new Set(values).size, values.length, `${label}: two of them read the same`);
  for (const value of values) assert.ok(typeof value === 'string' && value.trim().length > 0, `${label}: one is empty`);
}

/* ------------------------------------------------------------------------ */
/* The contract, as the page finds it                                       */
/* ------------------------------------------------------------------------ */

const RULES = Object.freeze({ referee: REFEREE, moneyContract: TEST_MONEY_CONTRACT, daysToConfirm: 7, dealsOpened: 2 });

test('the contract is "not published" without an address, "reading" until it answers, and "ready" with its rules', () => {
  const rules = { ...RULES };
  assert.deepEqual(boardState(null, null, TEST_MONEY_CONTRACT), { kind: 'not-published' });
  // With no address nothing was asked, so an answer left over from another address is not shown.
  assert.deepEqual(boardState(null, { ok: true, ...rules }, TEST_MONEY_CONTRACT), { kind: 'not-published' });
  assert.deepEqual(boardState(CONTRACT_ID, null, TEST_MONEY_CONTRACT), { kind: 'reading' });
  assert.deepEqual(boardState(CONTRACT_ID, { ok: true, ...rules }, TEST_MONEY_CONTRACT), { kind: 'ready', rules });
});

test('a contract that is gone is "the test network was cleared"; every other reason is a problem that keeps its reason', () => {
  assert.deepEqual(boardState(CONTRACT_ID, { ok: false, reason: 'contract-not-found' }, TEST_MONEY_CONTRACT), { kind: 'cleared' });
  for (const reason of STELLAR_PROBLEMS) {
    if (reason === 'contract-not-found') continue;
    assert.deepEqual(boardState(CONTRACT_ID, { ok: false, reason }, TEST_MONEY_CONTRACT), { kind: 'problem', reason }, reason);
  }
  // A refusal's number changes nothing here: the page shows the reason's words.
  assert.deepEqual(boardState(CONTRACT_ID, { ok: false, reason: 'call-refused', code: 900 }, TEST_MONEY_CONTRACT), {
    kind: 'problem',
    reason: 'call-refused',
  });
});

test('a contract published with a referee that is no wallet, or with money that is not test XLM, is never "ready"', () => {
  // The likely paste mistakes on Tellop's Stellar page: the test XLM's address as the referee, a wallet as the money.
  const cases = [
    [{ referee: TEST_MONEY_CONTRACT }, ['referee-not-a-wallet']],
    [{ referee: CONTRACT_ID }, ['referee-not-a-wallet']],
    [{ moneyContract: BUYER }, ['money-not-test-xlm']],
    [{ moneyContract: CONTRACT_ID }, ['money-not-test-xlm']],
    [{ referee: CONTRACT_ID, moneyContract: REFEREE }, ['referee-not-a-wallet', 'money-not-test-xlm']],
  ];
  for (const [wrong, problems] of cases) {
    const rules = { ...RULES, ...wrong };
    assert.deepEqual(rulesProblems(rules, TEST_MONEY_CONTRACT), problems, JSON.stringify(wrong));
    assert.deepEqual(boardState(CONTRACT_ID, { ok: true, ...rules }, TEST_MONEY_CONTRACT), { kind: 'wrong-values', problems });
  }
  assert.deepEqual(rulesProblems(RULES, TEST_MONEY_CONTRACT), []);
  // Each wrong value has its own words, which name the value as Tellop's Stellar page labels it.
  for (const locale of LANGUAGES) {
    const referee = rulesProblemWords('referee-not-a-wallet', locale);
    const money = rulesProblemWords('money-not-test-xlm', locale);
    assert.notEqual(referee, money);
    assert.ok(referee.includes(t('trade.valueRefereeName', locale)), referee);
    assert.ok(money.includes(t('trade.valueMoneyName', locale)), money);
  }
});

test('asking the same contract again is offered only when the trouble was on the way to the network', () => {
  const again = STELLAR_PROBLEMS.filter((reason) => worthAskingAgain(reason));
  assert.deepEqual(again, ['unreachable', 'busy', 'unexpected-answer']);
  // A contract that is gone, that is not this app's, or whose record ran out stays so at its old address.
  for (const reason of ['contract-not-found', 'no-such-call', 'contract-archived', 'invalid-contract-id']) {
    assert.ok(STELLAR_PROBLEMS.includes(reason), reason);
    assert.equal(worthAskingAgain(reason), false, reason);
  }
});

/* ------------------------------------------------------------------------ */
/* One deal, for one wallet                                                 */
/* ------------------------------------------------------------------------ */

test('a wallet is the buyer, the seller, the referee, or plays no part', () => {
  assert.equal(roleIn(deal(), BUYER, REFEREE), 'buyer');
  assert.equal(roleIn(deal(), SELLER, REFEREE), 'seller');
  assert.equal(roleIn(deal(), REFEREE, REFEREE), 'referee');
  assert.equal(roleIn(deal(), STRANGER, REFEREE), null);
  assert.equal(roleIn(deal(), '', REFEREE), null);
});

test('the buttons are exactly the calls the contract takes: every state, every part, each side of the end of the days', () => {
  const moments = [0, WAIT_ENDS_AT - 1, WAIT_ENDS_AT, WAIT_ENDS_AT + 1, Number.MAX_SAFE_INTEGER];
  /** What the contract takes, written out by hand from its own rules (`contracts/escrow/src/lib.rs`). */
  function allowed(state, role, now) {
    if (state === 'waiting' && role === 'buyer') return ['confirm-arrived', 'raise-dispute'];
    if (state === 'waiting' && role === 'seller') return ['mark-sent', 'give-back', 'raise-dispute'];
    if (state === 'sent' && role === 'buyer') return ['confirm-arrived', 'raise-dispute'];
    if (state === 'sent' && role === 'seller') return now >= WAIT_ENDS_AT ? ['take-payment', 'give-back', 'raise-dispute'] : ['give-back', 'raise-dispute'];
    if (state === 'disputed' && role === 'referee') return ['pay-seller', 'pay-buyer'];
    return [];
  }
  const seen = new Set();
  let tried = 0;
  for (const state of DEAL_STATES) {
    for (const role of [...ROLES, null]) {
      for (const now of moments) {
        const theDeal = deal({ state, waitEndsAt: state === 'waiting' ? 0 : WAIT_ENDS_AT });
        const actions = actionsFor(theDeal, role, now);
        assert.deepEqual(actions, allowed(state, role, now), `${state} ${role} at ${now}`);
        for (const action of actions) seen.add(action);
        tried += 1;
      }
    }
  }
  assert.equal(tried, 8 * 4 * 5);
  // Every button the page knows is reachable, so none of them is dead code.
  assert.deepEqual([...seen].sort(), [...ACTIONS].sort());

  // The one line that depends on the clock, on its exact second.
  const sent = deal({ state: 'sent', waitEndsAt: WAIT_ENDS_AT });
  assert.ok(!actionsFor(sent, 'seller', WAIT_ENDS_AT - 1).includes('take-payment'));
  assert.ok(actionsFor(sent, 'seller', WAIT_ENDS_AT).includes('take-payment'));
  // The buyer's buttons do not change when the days end: the buyer may still confirm or dispute.
  assert.deepEqual(actionsFor(sent, 'buyer', WAIT_ENDS_AT - 1), actionsFor(sent, 'buyer', WAIT_ENDS_AT + 1));
  // A deal whose money has left the contract has no button for anybody.
  for (const state of DEAL_STATES.filter((one) => !isOpen(one))) {
    for (const role of ROLES) assert.deepEqual(actionsFor(deal({ state, waitEndsAt: WAIT_ENDS_AT }), role, Number.MAX_SAFE_INTEGER), [], `${state} ${role}`);
  }
});

test('each button asks the contract for its own change on its own deal', () => {
  assert.deepEqual(changeFor('mark-sent', 7), { kind: 'mark-sent', deal: 7 });
  assert.deepEqual(changeFor('confirm-arrived', 7), { kind: 'confirm-arrived', deal: 7 });
  assert.deepEqual(changeFor('give-back', 7), { kind: 'give-back', deal: 7 });
  assert.deepEqual(changeFor('take-payment', 7), { kind: 'take-payment', deal: 7 });
  assert.deepEqual(changeFor('raise-dispute', 7), { kind: 'raise-dispute', deal: 7 });
  assert.deepEqual(changeFor('pay-seller', 7), { kind: 'decide', deal: 7, paySeller: true });
  assert.deepEqual(changeFor('pay-buyer', 7), { kind: 'decide', deal: 7, paySeller: false });
  // The two decisions are told apart by nothing but `paySeller`: they must never be the same change.
  assert.notDeepEqual(changeFor('pay-seller', 7), changeFor('pay-buyer', 7));
  assert.deepEqual(changeFor('mark-sent', 0), { kind: 'mark-sent', deal: 0 });
});

test('the page asks first before each step that cannot be taken back, and has a question for exactly those', () => {
  const asks = ACTIONS.filter((action) => asksFirst(action));
  assert.deepEqual(asks, ['confirm-arrived', 'give-back', 'raise-dispute', 'pay-seller', 'pay-buyer']);
  for (const locale of LANGUAGES) {
    const amount = amountWords(250_000_000n, locale);
    const questions = [];
    for (const action of ACTIONS) {
      const question = askWords(action, 250_000_000n, locale);
      if (!asksFirst(action)) {
        assert.equal(question, null, `${locale} ${action}`);
        continue;
      }
      assert.ok(question.includes(amount), `${locale} ${action}: the question does not name the amount`);
      assert.ok(!/[{}]/.test(question), `${locale} ${action}: a blank was left unfilled`);
      questions.push(question);
    }
    assertAllDifferent(questions, `${locale} questions`);
  }
});

test('a deal’s marks and its short label follow its state, for all eight states', () => {
  const expected = {
    waiting: ['open', false],
    sent: ['open', false],
    disputed: ['disputed', false],
    confirmed: ['ended', true],
    'time-passed': ['ended', true],
    'given-back': ['ended', true],
    'referee-paid-seller': ['ended', true],
    'referee-paid-buyer': ['ended', true],
  };
  assert.deepEqual(Object.keys(expected), [...DEAL_STATES]);
  for (const state of DEAL_STATES) {
    const [standing, ended] = expected[state];
    assert.equal(standingOf(state), standing, state);
    assert.deepEqual(trackOf(deal({ state, waitEndsAt: 0 })), { sent: false, ended }, state);
    assert.deepEqual(trackOf(deal({ state, waitEndsAt: WAIT_ENDS_AT })), { sent: true, ended }, state);
  }
  // "Sent" is the moment the buyer's days were set, from its first second on.
  assert.equal(trackOf(deal({ state: 'sent', waitEndsAt: 1 })).sent, true);
});

test('a deal’s money stands at its station on the route, and its stamp says how it ended, for all eight states', () => {
  const expected = {
    waiting: ['held', null],
    sent: ['held', null],
    disputed: ['held', 'dispute'],
    confirmed: ['seller', 'paid'],
    'time-passed': ['seller', 'paid'],
    'given-back': ['buyer', 'returned'],
    'referee-paid-seller': ['seller', 'paid'],
    'referee-paid-buyer': ['buyer', 'returned'],
  };
  assert.deepEqual(Object.keys(expected), [...DEAL_STATES]);
  for (const state of DEAL_STATES) {
    const [station, stamp] = expected[state];
    assert.equal(stationOf(state), station, state);
    assert.equal(stampOf(state), stamp, state);
    // The money is "held" exactly while it is still in the contract, and only an open deal that nobody disputes has no stamp.
    assert.equal(stationOf(state) === 'held', isOpen(state), state);
    assert.equal(stampOf(state) === null, isOpen(state) && state !== 'disputed', state);
  }
});

test('each station and each stamp has its own words, in both languages', () => {
  const byLanguage = {};
  for (const locale of LANGUAGES) {
    const stations = ['buyer', 'held', 'seller'].map((station) => stationWords(station, locale));
    const stamps = ['dispute', 'paid', 'returned'].map((stamp) => stampWords(stamp, locale));
    assertAllDifferent(stations, `${locale} stations`);
    assertAllDifferent(stamps, `${locale} stamps`);
    // The two ends of the route are named as the deal's two sides are, and "in dispute" reads as the deal's label does.
    assert.deepEqual([stations[0], stations[2]], [t('trade.buyer', locale), t('trade.seller', locale)], locale);
    assert.equal(stamps[0], standingWords('disputed', locale), locale);
    byLanguage[locale] = [...stations, ...stamps];
    for (const words of byLanguage[locale]) assert.ok(!/^trade\./.test(words) && !/[{}]/.test(words), `${locale}: ${words}`);
  }
  byLanguage.en.forEach((english, at) => assert.notEqual(byLanguage.tr[at], english, english));
});

test('the deals that wait for the wallet come first, then the other open ones, then the ended ones, each newest first', () => {
  const now = WAIT_ENDS_AT;
  const given = Object.freeze([
    deal({ number: 2, state: 'confirmed' }),
    deal({ number: 3, state: 'waiting' }),
    deal({ number: 5, state: 'disputed' }),
    deal({ number: 8, state: 'given-back' }),
    deal({ number: 9, state: 'sent', waitEndsAt: now + 1 }),
    deal({ number: 11, state: 'disputed' }),
  ]);
  const order = (wallet) => dealsInOrder(given, wallet, REFEREE, now).map((one) => one.number);
  // The buyer and the seller have a button on every open deal but a disputed one, which waits for the referee.
  assert.deepEqual(order(BUYER), [9, 3, 11, 5, 8, 2]);
  assert.deepEqual(order(SELLER), [9, 3, 11, 5, 8, 2]);
  // The referee has a button on the disputed ones only.
  assert.deepEqual(order(REFEREE), [11, 5, 9, 3, 8, 2]);
  // A wallet that plays no part has no button anywhere: open first, then ended.
  assert.deepEqual(order(STRANGER), [11, 9, 5, 3, 8, 2]);
  assert.deepEqual(given.map((one) => one.number), [2, 3, 5, 8, 9, 11], 'the list it was given is left as it was');
  assert.deepEqual(dealsInOrder([], BUYER, REFEREE, now), []);
});

test('a description with nothing to read in it is blank: empty, spaces only, or only marks that no reader draws', () => {
  const blanks = ['', ' ', '   ', '\t\n', '\ufeff', ' \ufeff ', '\u0000', '\u0000\u0000 ', '\u00a0', '\u200b', '\u202e\u2060', '\u3000'];
  for (const blank of blanks) assert.equal(isBlank(blank), true, JSON.stringify(blank));
  for (const words of ['a', ' a ', '0', 'ş', '\ufffd', '\u0000a', '\u200bş\u200b', '.', '-']) assert.equal(isBlank(words), false, JSON.stringify(words));
});

/* ------------------------------------------------------------------------ */
/* Opening a deal                                                           */
/* ------------------------------------------------------------------------ */

test('what a buyer typed opens a deal when the contract would take it, with the spaces around it dropped', () => {
  const check = checkOpenDeal({ seller: `  ${SELLER}\n`, amount: ' 25 ', description: '  A used bicycle  ' }, BUYER, REFEREE, 'en');
  assert.deepEqual(check, { ok: true, change: { kind: 'open', seller: SELLER, amount: 250_000_000n, description: 'A used bicycle' } });
});

test('an amount is read with the decimal mark of the reader’s language', () => {
  const typed = (amount) => ({ seller: SELLER, amount, description: 'A used bicycle' });
  const english = checkOpenDeal(typed('12.5'), BUYER, REFEREE, 'en');
  const turkish = checkOpenDeal(typed('12,5'), BUYER, REFEREE, 'tr');
  assert.equal(english.ok && english.change.amount, 125_000_000n);
  assert.equal(turkish.ok && turkish.change.amount, 125_000_000n);
  // The smallest amount there is, and one digit too many.
  const least = checkOpenDeal(typed('0.0000001'), BUYER, REFEREE, 'en');
  assert.equal(least.ok && least.change.amount, 1n);
  assert.deepEqual(checkOpenDeal(typed('0.00000001'), BUYER, REFEREE, 'en'), { ok: false, seller: null, amount: 'too-many-decimals', description: null });
  // "1.000" is a thousand to a Turkish reader: it is asked again rather than read as 1.
  assert.deepEqual(checkOpenDeal(typed('1.000'), BUYER, REFEREE, 'tr'), { ok: false, seller: null, amount: 'thousands', description: null });
  assert.deepEqual(checkOpenDeal(typed('1,000'), BUYER, REFEREE, 'en'), { ok: false, seller: null, amount: 'thousands', description: null });
  for (const [amount, problem] of [['', 'empty'], ['   ', 'empty'], ['0', 'not-positive'], ['0,00', 'not-positive'], ['-5', 'not-positive'], ['five', 'not-a-number'], ['1e3', 'not-a-number']]) {
    assert.deepEqual(checkOpenDeal(typed(amount), BUYER, REFEREE, 'tr'), { ok: false, seller: null, amount: problem, description: null }, `"${amount}"`);
  }
});

test('a description has room for 120 bytes: 120 opens a deal, 121 does not, and "ş" takes the room of two', () => {
  const typed = (description) => ({ seller: SELLER, amount: '1', description });
  const bytes = (text) => new TextEncoder().encode(text).length;
  assert.equal(MOST_DESCRIPTION_BYTES, 120);

  const full = 'a'.repeat(120);
  const fullCheck = checkOpenDeal(typed(full), BUYER, REFEREE, 'en');
  assert.equal(fullCheck.ok && fullCheck.change.description, full);
  assert.deepEqual(checkOpenDeal(typed('a'.repeat(121)), BUYER, REFEREE, 'en'), { ok: false, seller: null, amount: null, description: 'too-long' });

  // Sixty of "ş" fill it; one more letter of any kind is too many.
  const turkish = 'ş'.repeat(60);
  assert.equal(bytes(turkish), 120);
  assert.equal(checkOpenDeal(typed(turkish), BUYER, REFEREE, 'tr').ok, true);
  assert.equal(bytes(`${'a'.repeat(119)}ş`), 121);
  assert.deepEqual(checkOpenDeal(typed(`${'a'.repeat(119)}ş`), BUYER, REFEREE, 'tr'), { ok: false, seller: null, amount: null, description: 'too-long' });
  assert.deepEqual(checkOpenDeal(typed('ş'.repeat(61)), BUYER, REFEREE, 'tr'), { ok: false, seller: null, amount: null, description: 'too-long' });

  // The spaces around it do not count, and a description of spaces alone is empty.
  assert.equal(checkOpenDeal(typed(`  ${full}  `), BUYER, REFEREE, 'en').ok, true);
  assert.equal(checkOpenDeal(typed('x'), BUYER, REFEREE, 'en').ok, true);
  for (const empty of ['', '   ', '\n\t']) {
    assert.deepEqual(checkOpenDeal(typed(empty), BUYER, REFEREE, 'en'), { ok: false, seller: null, amount: null, description: 'empty' }, JSON.stringify(empty));
  }
});

test('the seller is a wallet address that is neither the buyer’s own nor the referee’s', () => {
  const typed = (seller) => ({ seller, amount: '1', description: 'A used bicycle' });
  const problem = (seller) => {
    const check = checkOpenDeal(typed(seller), BUYER, REFEREE, 'en');
    return check.ok ? null : check.seller;
  };
  assert.equal(problem(SELLER), null);
  assert.equal(problem(''), 'empty');
  assert.equal(problem('   '), 'empty');
  assert.equal(problem('the seller'), 'not-an-address');
  // A contract's address is not a wallet, and neither is an address with one character changed.
  assert.equal(problem(CONTRACT_ID), 'not-an-address');
  assert.equal(problem(TEST_MONEY_CONTRACT), 'not-an-address');
  assert.equal(problem(`${SELLER.slice(0, -1)}${SELLER.endsWith('A') ? 'B' : 'A'}`), 'not-an-address');
  assert.equal(problem(SELLER.toLowerCase()), 'not-an-address');
  assert.equal(problem(SELLER.slice(0, 55)), 'not-an-address');
  assert.equal(problem(BUYER), 'own-wallet');
  assert.equal(problem(` ${BUYER} `), 'own-wallet');
  assert.equal(problem(REFEREE), 'referee');
});

test('every part of the form is checked, so all its problems show at once', () => {
  assert.deepEqual(checkOpenDeal({ seller: '', amount: '', description: '' }, BUYER, REFEREE, 'en'), {
    ok: false,
    seller: 'empty',
    amount: 'empty',
    description: 'empty',
  });
  assert.deepEqual(checkOpenDeal({ seller: BUYER, amount: '0', description: 'a'.repeat(121) }, BUYER, REFEREE, 'tr'), {
    ok: false,
    seller: 'own-wallet',
    amount: 'not-positive',
    description: 'too-long',
  });
  // One problem alone is enough to stop the press.
  assert.equal(checkOpenDeal({ seller: REFEREE, amount: '1', description: 'x' }, BUYER, REFEREE, 'en').ok, false);
});

test('each problem of the form has its own words, in both languages', () => {
  for (const locale of LANGUAGES) {
    const seller = ['empty', 'not-an-address', 'own-wallet', 'referee'].map((problem) => sellerProblemWords(problem, locale));
    assertAllDifferent(seller, `${locale} seller problems`);
    // The form says beforehand what the contract itself would answer.
    assert.equal(sellerProblemWords('own-wallet', locale), refusalWords('same-wallet', locale));
    assert.equal(sellerProblemWords('referee', locale), refusalWords('referee-takes-no-part', locale));
    assert.equal(sellerProblemWords('not-an-address', locale), problemWords('invalid-address', locale));

    const description = ['empty', 'too-long'].map((problem) => descriptionProblemWords(problem, MOST_DESCRIPTION_BYTES, locale));
    assertAllDifferent(description, `${locale} description problems`);
    assert.ok(description[1].includes('120') && !/[{}]/.test(description[1]), locale);
  }
});

/* ------------------------------------------------------------------------ */
/* Words for a deal                                                         */
/* ------------------------------------------------------------------------ */

test('an amount reads "test XLM" with the reader’s own decimal mark, and days read as days', () => {
  assert.equal(amountWords(125_000_000n, 'en'), '12.5 test XLM');
  assert.equal(amountWords(125_000_000n, 'tr'), '12,5 test XLM');
  assert.equal(amountWords(250_000_000n, 'en'), '25 test XLM');
  assert.equal(amountWords(1n, 'en'), '0.0000001 test XLM');
  assert.equal(amountWords(1n, 'tr'), '0,0000001 test XLM');

  assert.equal(daysWords(1, 'en'), '1 day');
  assert.equal(daysWords(2, 'en'), '2 days');
  assert.equal(daysWords(30, 'en'), '30 days');
  // Turkish does not change the word after a number.
  assert.equal(daysWords(1, 'tr'), '1 gün');
  assert.equal(daysWords(7, 'tr'), '7 gün');
});

test('every state, label, part and button has its own words, in both languages', () => {
  const byLanguage = {};
  for (const locale of LANGUAGES) {
    const states = DEAL_STATES.map((state) => stateWords(state, locale));
    const standings = ['open', 'disputed', 'ended'].map((standing) => standingWords(standing, locale));
    const roles = ROLES.map((role) => roleWords(role, locale));
    const actions = ACTIONS.map((action) => actionWords(action, locale));
    assertAllDifferent(states, `${locale} states`);
    assertAllDifferent(standings, `${locale} labels`);
    assertAllDifferent(roles, `${locale} parts`);
    assertAllDifferent(actions, `${locale} buttons`);
    byLanguage[locale] = [...states, ...standings, ...roles, ...actions];
    for (const words of byLanguage[locale]) assert.ok(!/^trade\./.test(words) && !/[{}]/.test(words), `${locale}: ${words}`);
  }
  // Turkish is written, not English shown in its place.
  byLanguage.en.forEach((english, at) => assert.notEqual(byLanguage.tr[at], english, english));
});

test('what a change did is said for every change, with the deal’s amount where money moved', () => {
  const changes = [
    [{ kind: 'open', seller: SELLER, amount: 250_000_000n, description: 'x' }, true],
    [{ kind: 'mark-sent', deal: 3 }, false],
    [{ kind: 'confirm-arrived', deal: 3 }, true],
    [{ kind: 'give-back', deal: 3 }, true],
    [{ kind: 'take-payment', deal: 3 }, true],
    [{ kind: 'raise-dispute', deal: 3 }, false],
    [{ kind: 'decide', deal: 3, paySeller: true }, true],
    [{ kind: 'decide', deal: 3, paySeller: false }, true],
  ];
  for (const locale of LANGUAGES) {
    const amount = amountWords(250_000_000n, locale);
    const all = changes.map(([change, movesMoney]) => {
      const words = doneWords(change, 250_000_000n, locale);
      assert.equal(words.includes(amount), movesMoney, `${locale} ${change.kind}`);
      assert.ok(!/[{}]/.test(words), `${locale} ${change.kind}: a blank was left unfilled`);
      return words;
    });
    assertAllDifferent(all, `${locale} results`);
  }
});

test('the buyer’s days are said to the buyer and to the seller, and change on the second they end', () => {
  const sent = deal({ state: 'sent', waitEndsAt: WAIT_ENDS_AT });
  for (const locale of LANGUAGES) {
    const when = whenWords(WAIT_ENDS_AT, locale);
    assert.ok(when.length > 0 && !/[{}]/.test(when), locale);

    assert.equal(waitWords(sent, 'buyer', WAIT_ENDS_AT - 1, locale), t('trade.waitBuyer', locale, { when }));
    assert.equal(waitWords(sent, 'buyer', WAIT_ENDS_AT, locale), t('trade.waitBuyerAfter', locale));
    assert.equal(waitWords(sent, 'buyer', WAIT_ENDS_AT + 1, locale), t('trade.waitBuyerAfter', locale));
    assert.equal(waitWords(sent, 'seller', WAIT_ENDS_AT - 1, locale), t('trade.waitSellerBefore', locale, { when }));
    assert.equal(waitWords(sent, 'seller', WAIT_ENDS_AT, locale), t('trade.waitSellerAfter', locale));
    assert.equal(waitWords(sent, 'seller', WAIT_ENDS_AT + 1, locale), t('trade.waitSellerAfter', locale));
    // Before the days end, both lines name the moment they end.
    assert.ok(waitWords(sent, 'buyer', 0, locale).includes(when), locale);
    assert.ok(waitWords(sent, 'seller', 0, locale).includes(when), locale);

    // Nothing is said to the referee or to a stranger, nor on a deal whose days do not run.
    assert.equal(waitWords(sent, 'referee', 0, locale), null);
    assert.equal(waitWords(sent, null, 0, locale), null);
    for (const state of DEAL_STATES.filter((one) => one !== 'sent')) {
      for (const role of ROLES) assert.equal(waitWords(deal({ state, waitEndsAt: WAIT_ENDS_AT }), role, 0, locale), null, `${state} ${role}`);
    }
  }
  // The words change on the same second as the seller's button does.
  for (const now of [WAIT_ENDS_AT - 1, WAIT_ENDS_AT, WAIT_ENDS_AT + 1]) {
    const mayTake = actionsFor(sent, 'seller', now).includes('take-payment');
    assert.equal(waitWords(sent, 'seller', now, 'en') === t('trade.waitSellerAfter', 'en'), mayTake, String(now));
  }
});

/* ------------------------------------------------------------------------ */
/* Refusals                                                                 */
/* ------------------------------------------------------------------------ */

/** The refusals the contract makes only while it is published, on Tellop's Stellar page: no press on the page meets them. */
const AT_PUBLISH_ONLY = Object.freeze([900, 916]);

test('each refusal a press can meet, 901 to 915, has its own words in both languages', () => {
  const codes = Object.keys(ESCROW_REFUSALS).map(Number);
  assert.deepEqual(codes, Array.from({ length: 17 }, (_, at) => 900 + at));
  assert.deepEqual(AT_PUBLISH_ONLY.map((code) => ESCROW_REFUSALS[code]), ['days-out-of-range', 'referee-is-money-contract']);
  const met = codes.filter((code) => !AT_PUBLISH_ONLY.includes(code));
  for (const locale of LANGUAGES) {
    const general = problemWords('call-refused', locale);
    const all = met.map((code) => {
      const words = changeProblemWords({ reason: 'call-refused', code, hash: null }, locale);
      assert.equal(words, refusalWords(ESCROW_REFUSALS[code], locale), `${locale} ${code}`);
      assert.notEqual(words, general, `${locale} ${code}: the refusal reads as the general words`);
      assert.ok(!/[{}]/.test(words) && !/^trade\./.test(words), `${locale} ${code}: ${words}`);
      // A refusal is said in words: its number is never shown.
      assert.ok(!words.includes(String(code)), `${locale} ${code}: the number is shown`);
      return words;
    });
    assertAllDifferent(all, `${locale} refusals`);
    // The two "list is full" refusals say how many deals a list holds.
    for (const code of [906, 907]) assert.ok(all[met.indexOf(code)].includes(String(MOST_DEALS_IN_A_LIST)), `${locale} ${code}`);
    // The two that only a publish can meet keep the kit's general words, so no line here names a limit that could go stale.
    for (const code of AT_PUBLISH_ONLY) assert.equal(changeProblemWords({ reason: 'call-refused', code, hash: null }, locale), general, `${locale} ${code}`);
  }
  const english = met.map((code) => changeProblemWords({ reason: 'call-refused', code, hash: null }, 'en'));
  const turkish = met.map((code) => changeProblemWords({ reason: 'call-refused', code, hash: null }, 'tr'));
  english.forEach((words, at) => assert.notEqual(turkish[at], words, words));
  // The words are the same whether the contract refused before or after the wallet signed.
  assert.equal(changeProblemWords({ reason: 'call-refused', code: 913, hash: REFERENCE }, 'en'), english[met.indexOf(913)]);
});

test('the test XLM’s own refusals that a deal can meet are said in the app’s words', () => {
  for (const locale of LANGUAGES) {
    const short = changeProblemWords({ reason: 'call-refused', code: 10, hash: null }, locale);
    assert.equal(short, t('trade.refusedMoneyShort', locale));
    for (const code of [6, 14]) {
      assert.equal(changeProblemWords({ reason: 'call-refused', code, hash: null }, locale), t('trade.refusedNewWallet', locale), `${locale} ${code}`);
    }
    assert.notEqual(short, t('trade.refusedNewWallet', locale));
    // A number that is nobody's here keeps the kit's general words, on each side of the known ones.
    for (const code of [0, 5, 7, 9, 11, 13, 15, 899, 917, 4_294_967_295]) {
      assert.equal(changeProblemWords({ reason: 'call-refused', code, hash: null }, locale), problemWords('call-refused', locale), `${locale} ${code}`);
    }
  }
});

test('a change the network turned down after the wallet signed it says to read again and try once more', () => {
  for (const locale of LANGUAGES) {
    const meanwhile = t('trade.changedMeanwhile', locale);
    assert.equal(changeProblemWords({ reason: 'call-refused', hash: REFERENCE }, locale), meanwhile);
    assert.equal(changeProblemWords({ reason: 'rejected', hash: REFERENCE }, locale), meanwhile);
    // With no reference nothing was sent, so the kit's words for the reason stand.
    assert.equal(changeProblemWords({ reason: 'call-refused', hash: null }, locale), problemWords('call-refused', locale));
    assert.equal(changeProblemWords({ reason: 'rejected', hash: null }, locale), problemWords('rejected', locale));
    assert.notEqual(meanwhile, problemWords('call-refused', locale));
    assert.notEqual(meanwhile, problemWords('rejected', locale));
  }
});

test('every other reason keeps the kit’s own words, with or without a reference', () => {
  for (const locale of LANGUAGES) {
    for (const reason of STELLAR_PROBLEMS) {
      if (reason === 'call-refused' || reason === 'rejected') continue;
      for (const hash of [null, REFERENCE]) {
        assert.equal(changeProblemWords({ reason, hash }, locale), problemWords(reason, locale), `${locale} ${reason}`);
      }
      // A number beside another reason is not the contract's refusal, and is not read as one.
      assert.equal(changeProblemWords({ reason, code: 913, hash: null }, locale), problemWords(reason, locale), `${locale} ${reason} with a number`);
    }
  }
});

/* ------------------------------------------------------------------------ */
/* The app's own words                                                      */
/* ------------------------------------------------------------------------ */

/** The app's own words in a language: everything under `trade.`, and its name and opening lines. */
function ownWords(locale) {
  return Object.entries(MESSAGES[locale]).filter(([key]) => key.startsWith('trade.') || key === 'app.title' || key === 'app.tagline');
}

/** Every `trade.` key written out in the app's own code. */
function keysInCode() {
  const folder = new URL('../app/', import.meta.url);
  const found = new Set();
  for (const name of readdirSync(folder)) {
    if (!/\.(?:ts|tsx|js|jsx)$/.test(name)) continue;
    const source = readFileSync(new URL(name, folder), 'utf8');
    for (const match of source.matchAll(/'(trade\.[A-Za-z0-9]+)'/g)) found.add(match[1]);
  }
  return found;
}

test('every word of the app is written in English and in Turkish, and each language has the same words', () => {
  const english = ownWords('en');
  const turkish = new Map(ownWords('tr'));
  assert.ok(english.length > 100, 'the app’s words were not found, so nothing here was measured');
  assert.deepEqual([...turkish.keys()].sort(), english.map(([key]) => key).sort());
  for (const [key, words] of english) {
    const inTurkish = turkish.get(key);
    assert.ok(words.trim().length > 0 && inTurkish.trim().length > 0, key);
    // Each blank a line has is the same in both languages, so none is left unfilled in one of them.
    const blanks = (line) => [...line.matchAll(/\{([a-z]+)\}/g)].map((match) => match[1]).sort();
    assert.deepEqual(blanks(inTurkish), blanks(words), key);
  }
  // Only what is the same in both on purpose reads the same: a line of blanks alone, and the three values' names,
  // which Tellop's Stellar page shows the same in every language.
  const same = english.filter(([key, words]) => turkish.get(key) === words).map(([key]) => key);
  assert.deepEqual(same.sort(), ['trade.valueDaysName', 'trade.valueMoneyName', 'trade.valueRefereeName', 'trade.when']);
});

/**
 * A value's name as Tellop's Stellar page labels it: spaces for its underscores, and a capital first letter
 * ("money_contract" reads "Money contract").
 */
function labelOnStellarPage(name) {
  const words = name.replaceAll('_', ' ').trim().toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

test('the guide names each value as Tellop’s Stellar page labels it, never by its name in the code', () => {
  const values = JSON.parse(readFileSync(new URL('../stellar/contracts/escrow.values.json', import.meta.url), 'utf8'));
  const names = Object.keys(values);
  assert.deepEqual(names, ['referee', 'money_contract', 'days_to_confirm']);
  for (const locale of LANGUAGES) {
    const labels = [t('trade.valueRefereeName', locale), t('trade.valueMoneyName', locale), t('trade.valueDaysName', locale)];
    assert.deepEqual(labels, names.map(labelOnStellarPage), locale);
    assert.deepEqual(labels, ['Referee', 'Money contract', 'Days to confirm'], locale);
  }
  // No word of the app shows a value's name as the code writes it.
  for (const locale of LANGUAGES) {
    for (const [key, words] of ownWords(locale)) assert.ok(!/[a-z]_[a-z]/.test(words), `${locale} ${key}: ${words}`);
  }
});

test('the page uses every word of the app, and every word it names is written', () => {
  const written = new Set(Object.keys(MESSAGES.en).filter((key) => key.startsWith('trade.')));
  const named = keysInCode();
  assert.ok(named.size > 100, 'no keys were found in the code, so nothing here was measured');
  assert.deepEqual([...written].filter((key) => !named.has(key)), [], 'written, and named nowhere in app/');
  assert.deepEqual([...named].filter((key) => !written.has(key)), [], 'named in app/, and not written');
});

test('a language the app has no words for shows English, never a bare key', () => {
  const others = Object.keys(MESSAGES).filter((locale) => !LANGUAGES.includes(locale));
  assert.ok(others.length > 0);
  for (const locale of others) {
    assert.deepEqual(ownWords(locale), [], `${locale} holds words of the app that nobody translated on purpose`);
    assert.equal(t('trade.howTitle', locale), MESSAGES.en['trade.howTitle'], locale);
    assert.equal(t('app.title', locale), 'Pay on Arrival', locale);
    assert.equal(stateWords('waiting', locale), stateWords('waiting', 'en'), locale);
  }
});

/** What the store asks no word of a store app to say. Each entry: what it is, and how it is found in a line. */
const NOT_SAID = Object.freeze([
  ['a word for the machinery', /\b(?:hash|xdr|smart contract|token|tokens|jeton|wasm|ledger|blockchain|blok ?zinciri|soroban|stroop|stroops|kontrat)\b/i],
  ['the main network', /main ?net|main network|public network|ana ağ|gerçek ağ/i],
  ['a currency other than test XLM', /[$€£₺]|\b(?:usd|usdc|eur|dollar|dollars|dolar|lira|euro)\b/i],
  ['XLM that is not called test XLM', /(?<!test )XLM/i],
  ['a promise that the contract is checked or safe', /\b(?:secure|secured|safely|verified|certified|approved|reviewed|guaranteed|guarantee|risk-free)\b|güvence|garanti|onaylı|doğrulanmış|risksiz|emniyet/i],
]);

function notSaidIn(line) {
  return NOT_SAID.filter(([, shape]) => shape.test(line)).map(([what]) => what);
}

test('the app’s words name no machinery, no other currency and no main network, and promise nothing about the contract', () => {
  const found = [];
  for (const locale of LANGUAGES) {
    for (const [key, words] of ownWords(locale)) {
      for (const what of notSaidIn(words)) found.push(`${locale} ${key}: ${what}`);
    }
  }
  assert.deepEqual(found, []);

  // No word says "safe", the name neither (the app is called Pay on Arrival since 2026-12-05); "audited" only where the page says that nobody has.
  for (const [locale, safe, audited] of [['en', /\bsafe\b/i, /audit/i], ['tr', /güvenli\b/i, /denetle/i]]) {
    const words = ownWords(locale);
    assert.deepEqual(words.filter(([, line]) => safe.test(line)).map(([key]) => key), [], locale);
    assert.deepEqual(words.filter(([, line]) => audited.test(line)).map(([key]) => key), ['trade.learningNote'], locale);
  }
  assert.match(MESSAGES.en['trade.learningNote'], /Nobody has audited/);
  assert.match(MESSAGES.tr['trade.learningNote'], /kimse denetlemedi/);
});

test('the check on the app’s words does catch what it looks for', () => {
  // Without this, a check that could never fire would pass as well as one that works.
  assert.deepEqual(notSaidIn('Your token is in the hash list.'), ['a word for the machinery']);
  assert.deepEqual(notSaidIn('Later you can move to mainnet.'), ['the main network']);
  assert.deepEqual(notSaidIn('Sonra ana ağa geçebilirsin.'), ['the main network']);
  assert.deepEqual(notSaidIn('It costs $5.'), ['a currency other than test XLM']);
  assert.deepEqual(notSaidIn('Send 5 XLM.'), ['XLM that is not called test XLM']);
  assert.deepEqual(notSaidIn('This contract is verified.'), ['a promise that the contract is checked or safe']);
  assert.deepEqual(notSaidIn('Send 5 test XLM to the seller.'), []);
  assert.deepEqual(notSaidIn('5 test XLM satıcıya ödendi.'), []);
});
