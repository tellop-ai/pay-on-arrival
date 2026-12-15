/**
 * Pay on Arrival's page drawn by React itself, on the server, from the real
 * components and the real locale files, in English and in Turkish.
 *
 * Held here:
 *  - the first page before the contract is published, which is what a person
 *    sees first: what the app is, the wallet, an example deal that is labelled
 *    as one and has no button, the guide to the contract's three values with
 *    the test XLM's own address to copy, then what the app shows about Stellar
 *    and how it works;
 *  - the first page once the contract is published: it says that it reads the
 *    contract, and it asks the network for nothing while it draws;
 *  - a record that cannot be read is "not published", an ordinary state;
 *  - each state of the wallet card, the page's one wallet flow: looking for
 *    the wallet, inside Tellop's preview, no wallet found, not connected,
 *    another network, no test XLM, some test XLM, and each wait;
 *  - each state of the working part: the test network was cleared, the
 *    contract could not be read, the rules with no wallet, a buyer or seller
 *    with deals, the referee with disputes, a wallet with no test XLM, a list
 *    that is being read, that could not be read, and that is empty;
 *  - a deal shows exactly the buttons its wallet may use, in every state, for
 *    each part, on each side of the moment the buyer's days end;
 *  - a description is drawn as text, whatever it holds;
 *  - a link to Stellar Expert is drawn only outside Tellop's preview;
 *  - every control is a kit piece, no bare message key reaches the page, and
 *    nothing is written to the console or asked of the network.
 *
 * The `.tsx` and `.jsx` files are turned into plain JavaScript here with
 * Next's own compiler, as `tests/chart.test.mjs` does.
 *
 * The first page takes the project's language (`getLocale()`). It draws here
 * in a language this file pins, English and then Turkish, never the one in
 * `lib/i18n/language.json`: Tellop writes "tr" there for a person who reads
 * Turkish. It also reads the contract's record from the folder the app runs
 * from, so each draw runs from a folder of its own in the system's temporary
 * folder: a person's own published record never changes what is tested.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { BENEFICIARY, CONTRACT_ID, FRIEND, WALLET, captureConsole, installFakeNetwork, testAccount } from './fixtures/stellar/fake-network.mjs';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const swc = require('next/dist/build/swc/index.js');
await swc.loadBindings();

/** The project's language as `lib/i18n/index.js` reads it, in this file only: `inLanguage` sets it; English otherwise. */
const PINNED_LANGUAGE = `data:text/javascript,${encodeURIComponent(
  `export { readWords } from ${JSON.stringify(new URL('../lib/i18n/language.node.js', import.meta.url).href)};
   export function readLanguage() { return JSON.stringify({ language: globalThis.safeTradeTestLanguage ?? 'en' }); }`,
)}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '#project-language') return { url: PINNED_LANGUAGE, shortCircuit: true };
    // `@/` is the app's own folder; the kit's pieces are `.jsx`, its plain modules `.js`.
    if (specifier.startsWith('@/')) {
      for (const ending of ['.jsx', '.js', '/index.js']) {
        const candidate = new URL(`${specifier.slice(2)}${ending}`, root);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const typed = url.endsWith('.tsx');
    if (!typed && !url.endsWith('.jsx')) return nextLoad(url, context);
    const { code } = swc.transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      filename: fileURLToPath(url),
      jsc: {
        parser: typed ? { syntax: 'typescript', tsx: true } : { syntax: 'ecmascript', jsx: true },
        transform: { react: { runtime: 'automatic' } },
        target: 'es2022',
      },
      module: { type: 'es6' },
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { default: Page } = await import('../app/page.tsx');
const { TradeBoard } = await import('../app/trade-board.tsx');
const { DealCard, OutcomeLine } = await import('../app/deal-card.tsx');
const { OpenDealForm } = await import('../app/open-deal-form.tsx');
const { WaitButton, WalletFace } = await import('../app/wallet-card.tsx');
const { actionsFor } = await import('../app/trade-view.ts');
const { actionWords, amountWords, daysWords, roleWords, stampWords, standingWords, stateWords, stationWords, waitWords } = await import('../app/trade-words.ts');
const { problemWords } = await import('../app/stellar-problems.ts');
const { MESSAGES, getLocale, t } = await import('../lib/i18n/index.js');
const { TEST_MONEY_CONTRACT } = await import('../lib/stellar/deployment.ts');
const { DEAL_STATES } = await import('../lib/stellar/escrow.ts');

const LANGUAGES = ['en', 'tr'];
const OTHER = { en: 'tr', tr: 'en' };

const BUYER = WALLET.publicKey();
const SELLER = FRIEND.publicKey();
const REFEREE = BENEFICIARY.publicKey();
const STRANGER = testAccount(4).publicKey();
const RULES = Object.freeze({ referee: REFEREE, moneyContract: TEST_MONEY_CONTRACT, daysToConfirm: 7, dealsOpened: 12 });

/** The clock the deals below are read at, and the moment the buyer's days end, in seconds. */
const NOW = 1_800_000_000;
const WAIT_ENDS_AT = NOW + 3 * 86_400;

/** A change's reference, 64 hexadecimal characters, made here so that it is nobody's. */
const REFERENCE = 'ab'.repeat(32);

function deal(overrides = {}) {
  return {
    number: 3,
    buyer: BUYER,
    seller: SELLER,
    amount: 250_000_000n,
    description: 'A used bicycle',
    state: 'waiting',
    openedAt: NOW - 3600,
    waitEndsAt: 0,
    ...overrides,
  };
}

/* ------------------------------------------------------------------------ */
/* Drawing and reading what was drawn                                       */
/* ------------------------------------------------------------------------ */

/** Runs `work` with the project's language pinned to `locale`. */
async function inLanguage(locale, work) {
  globalThis.safeTradeTestLanguage = locale;
  try {
    return await work();
  } finally {
    delete globalThis.safeTradeTestLanguage;
  }
}

/** Draws `element` with the network and the console watched: neither may be touched. */
function draw(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return renderToString(element);
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual(quiet.seen, [], 'something was written to the console');
    assert.deepEqual(network.requests, [], 'the network was asked something');
  }
}

const folders = [];
after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A folder to run the app from, in the system's temporary folder, with `record` as the contract's record (`null`: none). */
function appFolder(record) {
  const folder = mkdtempSync(path.join(tmpdir(), 'pay-on-arrival-page-'));
  folders.push(folder);
  if (record !== null) {
    mkdirSync(path.join(folder, 'stellar', 'contracts'), { recursive: true });
    writeFileSync(path.join(folder, 'stellar', 'contracts', 'escrow.json'), record);
  }
  return folder;
}

/** The record Tellop writes when the person publishes the contract. */
const PUBLISHED = JSON.stringify({ contractId: CONTRACT_ID, publishedAt: '2026-01-05T10:00:00Z', wasmSha256: 'cd'.repeat(32), checked: false });

/** The first page in `locale`, run from a folder that holds `record`. */
async function drawPage(locale, record) {
  const from = process.cwd();
  process.chdir(appFolder(record));
  try {
    return draw(await inLanguage(locale, () => Page()));
  } finally {
    process.chdir(from);
  }
}

const NOTHING = () => {};

/** The working part in `locale`, with the contract answering and no wallet unless `overrides` say otherwise. */
function drawBoard(locale, overrides = {}) {
  return draw(
    createElement(TradeBoard, {
      locale,
      contractId: CONTRACT_ID,
      testMoneyContract: TEST_MONEY_CONTRACT,
      board: { kind: 'ready', rules: RULES },
      wallet: null,
      deals: { kind: 'reading' },
      busy: false,
      outside: false,
      walletTurn: 0,
      outcomeAt: () => null,
      onWallet: NOTHING,
      onBusy: NOTHING,
      onReadRules: NOTHING,
      onLoadAgain: NOTHING,
      onForgetOutcome: NOTHING,
      onReadDeals: NOTHING,
      onChange: async () => false,
      ...overrides,
    }),
  );
}

/** One deal's card in `locale` for `wallet`, with test XLM and no press underway unless `overrides` say otherwise. */
function drawDeal(locale, theDeal, wallet, overrides = {}) {
  return draw(
    createElement(DealCard, {
      locale,
      deal: theDeal,
      wallet,
      referee: REFEREE,
      now: NOW,
      canAct: true,
      busy: false,
      onBusy: NOTHING,
      outcome: null,
      outside: false,
      onAct: async () => {},
      ...overrides,
    }),
  );
}

/** HTML text with its tags and entities taken out, for looking for words. */
function text(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, '\'')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** The words on each button of `html`, in the order they are drawn. */
function buttons(html) {
  return [...html.matchAll(/<button\b[^>]*>(.*?)<\/button>/gs)].map((match) => text(match[1]).trim());
}

/** Message keys that reached the page as they are, because no word was found for them. */
function bareKeys(html) {
  return Object.keys(MESSAGES.en).filter((key) => html.includes(key));
}

/** Controls that are not the kit's pieces (a kit piece carries `data-slot`). */
function plainControls(html) {
  return [...html.matchAll(/<(?:button|input|select|textarea)\b[^>]*>/g)].map((match) => match[0]).filter((tag) => !/data-slot=/.test(tag));
}

/** What every drawn page must hold to, whatever it shows. */
function assertSound(html, label) {
  assert.deepEqual(bareKeys(html), [], `${label}: a message key reached the page`);
  assert.deepEqual(plainControls(html), [], `${label}: a control is not a kit piece`);
  assert.ok(!/main network|mainnet|ana ağ/i.test(text(html)), `${label}: the page names the main network`);
}

/** The part of `html` from the first element that carries `marker` to the end. */
function from(html, marker) {
  const at = html.indexOf(marker);
  assert.ok(at >= 0, `${marker} is not on the page`);
  return html.slice(at);
}

/** The part of `html` from the first element that carries `marker` up to the first one after it that carries `next`. */
function between(html, marker, next) {
  const part = from(html, marker);
  const end = part.indexOf(next);
  assert.ok(end > 0, `${next} does not come after ${marker}`);
  return part.slice(0, end);
}

test('the pinned language is the one the page reads, whatever language.json holds', async () => {
  assert.equal(getLocale(), 'en');
  assert.equal(await inLanguage('tr', () => getLocale()), 'tr');
  assert.equal(getLocale(), 'en');
});

/* ------------------------------------------------------------------------ */
/* The first page                                                           */
/* ------------------------------------------------------------------------ */

test('before the contract is published, the first page says what the app is, shows an example, says what to fill in and how it works', async () => {
  const values = JSON.parse(readFileSync(new URL('../stellar/contracts/escrow.values.json', import.meta.url), 'utf8'));
  for (const locale of LANGUAGES) {
    const html = await drawPage(locale, null);
    const words = text(html);
    assertSound(html, locale);

    // Tellop looks for the marker on the page's outermost element.
    assert.match(html, /^<main\b[^>]*data-tellop-app-marker="ok"/, locale);

    // What the app is, with the line about test XLM; the example; the wallet; the guide; then what the app shows
    // about Stellar and how it works: in that order. It is the order on a phone and the order of the Tab key.
    const order = [
      t('stellar.testNetwork', locale),
      t('app.title', locale),
      t('app.tagline', locale),
      t('stellar.testMoneyApp', locale),
      t('trade.learningNote', locale),
      t('trade.exampleTitle', locale),
      t('wallet.title', locale),
      t('trade.notPublishedTitle', locale),
      t('trade.howTitle', locale),
      t('trade.showsStellar', locale),
      t('trade.stepPayTitle', locale),
      t('trade.stepPay', locale),
      t('trade.stepSendTitle', locale),
      t('trade.stepSend', locale),
      t('trade.stepConfirmTitle', locale),
      t('trade.stepConfirm', locale),
      t('trade.ifTitle', locale),
      t('trade.ifGiveBack', locale),
      t('trade.ifDispute', locale),
      t('trade.ifSilent', locale),
    ];
    let last = -1;
    for (const line of order) {
      const at = words.indexOf(line, last + 1);
      assert.ok(at > last, `${locale}: "${line}" is missing or out of its place`);
      last = at;
    }

    // The guide names exactly the values the contract is published with, and says what goes into each.
    assert.match(html, /data-published="false"/, locale);
    assert.ok(words.includes(t('trade.notPublishedIntro', locale)), locale);
    const guide = from(html, 'data-trade-state="not-published"');
    const named = [...guide.matchAll(/<dt>([^<]*)<\/dt>/g)].map((match) => match[1]);
    // Each value is named as Tellop's Stellar page labels it, the same in every language, never by its name in the code.
    assert.deepEqual(Object.keys(values), ['referee', 'money_contract', 'days_to_confirm']);
    assert.deepEqual(named.slice(0, 3), ['Referee', 'Money contract', 'Days to confirm'], locale);
    for (const name of Object.keys(values).filter((key) => key.includes('_'))) assert.ok(!words.includes(name), `${locale}: the page shows ${name}`);
    for (const key of ['trade.valueReferee', 'trade.valueMoney', 'trade.threeWallets']) assert.ok(words.includes(t(key, locale)), `${locale} ${key}`);
    assert.ok(words.includes(t('trade.valueDays', locale, { least: '1', most: '30' })), locale);

    // The test XLM's own address is the kit's constant, shown whole for copying.
    assert.ok(words.includes(TEST_MONEY_CONTRACT), locale);
    assert.ok(buttons(guide).includes(t('trade.copyAddress', locale)), locale);

    // The example deal is labelled as one, needs no network, and nobody can press anything on it. It stands before the
    // wallet and the guide.
    const example = between(html, 'data-trade-example', 'data-stellar-wallet-panel');
    const exampleWords = text(example);
    for (const key of ['trade.exampleTitle', 'trade.exampleNote', 'trade.exampleBadge', 'trade.exampleDescription', 'trade.exampleBuyer', 'trade.exampleSeller']) {
      assert.ok(exampleWords.includes(t(key, locale)), `${locale} ${key}`);
    }
    assert.ok(exampleWords.includes(amountWords(250_000_000n, locale)), locale);
    assert.ok(exampleWords.includes(stateWords('sent', locale)), locale);
    for (const action of ['confirm-arrived', 'give-back', 'raise-dispute']) assert.ok(exampleWords.includes(actionWords(action, locale)), `${locale} ${action}`);
    assert.deepEqual(buttons(example), [], `${locale}: the example has a button`);
    // Its money stands at "Held" on the route, and it carries no stamp: the goods are sent and the buyer has not answered.
    assert.match(example, /data-at="held"/, locale);
    assert.ok(exampleWords.includes(`${t('trade.stationHeld', locale)} ${t('trade.trackHere', locale)}`), locale);
    assert.ok(!example.includes('class="stamp"'), locale);

    // The wallet card is the kit's: at first paint it has not looked for a wallet yet.
    assert.ok(words.includes(t('wallet.title', locale)), locale);
    assert.ok(words.includes(t('trade.walletIntro', locale)), locale);
    assert.ok(words.includes(t('wallet.checking', locale)), locale);

    // No deal can be opened yet, and no link leaves the page on a first paint.
    assert.ok(!words.includes(t('trade.openTitle', locale)), locale);
    assert.ok(!html.includes('stellar.expert'), locale);

    // The page is in its own language: the other language's lines are not on it.
    for (const key of ['app.tagline', 'trade.howTitle', 'trade.notPublishedTitle', 'trade.exampleNote']) {
      assert.ok(!words.includes(t(key, OTHER[locale])), `${locale}: the page shows ${key} in the other language`);
    }
  }
});

test('once the contract is published, the first page says that it reads it, and asks the network for nothing as it draws', async () => {
  for (const locale of LANGUAGES) {
    const html = await drawPage(locale, PUBLISHED);
    const words = text(html);
    assertSound(html, locale);
    assert.match(html, /data-published="true"/, locale);
    assert.ok(words.includes(t('trade.reading', locale)), locale);
    assert.ok(!words.includes(t('trade.notPublishedTitle', locale)), locale);
    assert.ok(!words.includes(TEST_MONEY_CONTRACT), locale);
    // Until the rules are read and a wallet is connected, the example stands in for the deals.
    assert.ok(words.includes(t('trade.exampleTitle', locale)), locale);
    // Once the contract is published, the wallet comes first: after the introduction, before the working part.
    const at = (line) => words.indexOf(line);
    assert.ok(at(t('app.tagline', locale)) < at(t('wallet.title', locale)), locale);
    assert.ok(at(t('wallet.title', locale)) < at(t('trade.reading', locale)), locale);
    assert.ok(at(t('trade.reading', locale)) < at(t('trade.exampleTitle', locale)), locale);
    assert.ok(!html.includes('stellar.expert'), locale);
  }
});

test('a record that cannot be read as one is "not published", an ordinary state', async () => {
  const broken = [
    '{',
    '[]',
    JSON.stringify({ contractId: 'not-an-address', publishedAt: '2026-01-05T10:00:00Z', wasmSha256: 'cd'.repeat(32), checked: false }),
  ];
  for (const record of broken) {
    const html = await drawPage('en', record);
    assert.ok(text(html).includes(t('trade.notPublishedTitle', 'en')), record);
    assert.match(html, /data-published="false"/, record);
  }
});

/* ------------------------------------------------------------------------ */
/* The working part, state by state                                         */
/* ------------------------------------------------------------------------ */

test('a cleared test network and a contract that could not be read are said in words, each with the one press that can help', () => {
  for (const locale of LANGUAGES) {
    const tryAgain = t('wallet.tryAgain', locale);
    const loadAgain = t('trade.loadAgain', locale);
    const publishAgain = t('trade.afterPublishAgain', locale);
    assert.notEqual(tryAgain, loadAgain);

    // A cleared contract never comes back at its old address, so asking it again is not offered: the page is loaded again.
    const cleared = drawBoard(locale, { board: { kind: 'cleared' } });
    assertSound(cleared, locale);
    const clearedWords = text(cleared);
    assert.ok(clearedWords.includes(t('trade.clearedTitle', locale)), locale);
    assert.ok(clearedWords.includes(problemWords('contract-not-found', locale)), locale);
    assert.ok(clearedWords.includes(publishAgain), locale);
    assert.deepEqual(buttons(from(cleared, 'data-trade-state="cleared"')).slice(0, 1), [loadAgain], locale);
    assert.ok(!buttons(cleared).includes(tryAgain), locale);
    // An ordinary state: nothing on the page is drawn as an alarm.
    assert.ok(!cleared.includes('role="alert"'), locale);
    assert.ok(clearedWords.includes(t('trade.exampleTitle', locale)), locale);

    // Trouble on the way to the network: the same contract is asked again.
    for (const reason of ['unreachable', 'busy', 'unexpected-answer']) {
      const problem = drawBoard(locale, { board: { kind: 'problem', reason } });
      assertSound(problem, `${locale} ${reason}`);
      const problemText = text(problem);
      assert.ok(problemText.includes(t('trade.problemTitle', locale)), `${locale} ${reason}`);
      assert.ok(problemText.includes(problemWords(reason, locale)), `${locale} ${reason}`);
      assert.ok(!problemText.includes(publishAgain), `${locale} ${reason}`);
      assert.deepEqual(buttons(from(problem, 'data-trade-state="problem"')).slice(0, 1), [tryAgain], `${locale} ${reason}`);
      assert.ok(!buttons(problem).includes(loadAgain), `${locale} ${reason}`);
      assert.ok(!problemText.includes(t('trade.openTitle', locale)), `${locale} ${reason}`);
    }

    // A contract that stays as it is at this address: only one published again helps, and the page must be loaded again for it.
    for (const reason of ['no-such-call', 'contract-archived', 'invalid-contract-id']) {
      const problem = drawBoard(locale, { board: { kind: 'problem', reason } });
      assertSound(problem, `${locale} ${reason}`);
      const problemText = text(problem);
      assert.ok(problemText.includes(t('trade.problemTitle', locale)), `${locale} ${reason}`);
      assert.ok(problemText.includes(problemWords(reason, locale)), `${locale} ${reason}`);
      assert.ok(problemText.includes(publishAgain), `${locale} ${reason}`);
      assert.deepEqual(buttons(from(problem, 'data-trade-state="problem"')).slice(0, 1), [loadAgain], `${locale} ${reason}`);
      assert.ok(!buttons(problem).includes(tryAgain), `${locale} ${reason}`);
    }
  }
});

test('a contract published with a wrong value says which value it is, and offers no deal', () => {
  for (const locale of LANGUAGES) {
    const cases = [
      [['referee-not-a-wallet'], ['trade.wrongReferee'], ['trade.wrongMoney']],
      [['money-not-test-xlm'], ['trade.wrongMoney'], ['trade.wrongReferee']],
      [['referee-not-a-wallet', 'money-not-test-xlm'], ['trade.wrongReferee', 'trade.wrongMoney'], []],
    ];
    for (const [problems, said, notSaid] of cases) {
      const label = `${locale} ${problems.join('+')}`;
      const html = drawBoard(locale, { board: { kind: 'wrong-values', problems }, wallet: { address: BUYER, testMoney: 'some' } });
      assertSound(html, label);
      const notice = from(html, 'data-trade-state="wrong-values"');
      const words = text(notice);
      assert.ok(words.includes(t('trade.wrongValuesTitle', locale)), label);
      assert.ok(words.includes(t('trade.wrongValuesNext', locale)), label);
      for (const key of said) assert.ok(words.includes(t(key, locale)), `${label} ${key}`);
      for (const key of notSaid) assert.ok(!words.includes(t(key, locale)), `${label} ${key}`);
      // The test XLM's own address is there to copy exactly when the money value is the wrong one.
      const wrongMoney = problems.includes('money-not-test-xlm');
      assert.equal(words.includes(TEST_MONEY_CONTRACT), wrongMoney, label);
      const expected = wrongMoney ? [t('trade.copyAddress', locale), t('trade.loadAgain', locale)] : [t('trade.loadAgain', locale)];
      assert.deepEqual(buttons(notice).slice(0, expected.length), expected, label);
      // No rules, no form and no deals, even with a wallet connected: the example stands in their place.
      const all = text(html);
      assert.ok(!html.includes('data-trade-state="ready"'), label);
      assert.ok(!all.includes(t('trade.openTitle', locale)) && !all.includes(t('trade.dealsTitle', locale)), label);
      assert.ok(all.includes(t('trade.exampleTitle', locale)), label);
    }
  }
});

test('a contract that answers shows its rules, and with no wallet the example in place of deals', () => {
  for (const locale of LANGUAGES) {
    const html = drawBoard(locale);
    assertSound(html, locale);
    const words = text(html);
    const rules = text(from(html, 'data-trade-state="ready"'));
    assert.ok(rules.includes(t('trade.rulesTitle', locale)), locale);
    // The referee's whole address is on the page, to read and to copy: both sides see exactly who decides.
    assert.ok(rules.includes(t('trade.rulesReferee', locale)) && !rules.includes(t('trade.rulesRefereeYou', locale)), locale);
    assert.ok(rules.includes(REFEREE), locale);
    assert.ok(buttons(from(html, 'data-trade-state="ready"')).includes(t('trade.copyAddress', locale)), locale);
    assert.ok(rules.includes(daysWords(7, locale)), locale);
    assert.ok(rules.includes(t('trade.rulesFixed', locale)), locale);
    // No address is hidden behind a shortened one that only a mouse can open.
    assert.ok(!html.includes('title="G') && !words.includes(`${REFEREE.slice(0, 4)}…`), locale);
    assert.ok(words.includes(t('trade.exampleTitle', locale)), locale);
    assert.ok(!words.includes(t('trade.openTitle', locale)), locale);
    assert.ok(!words.includes(t('trade.dealsTitle', locale)), locale);
  }
});

test('a link to Stellar Expert is drawn only outside Tellop’s preview', () => {
  const inside = drawBoard('en', { outside: false });
  assert.ok(!inside.includes('stellar.expert'));
  const outside = drawBoard('en', { outside: true });
  assert.ok(outside.includes(`https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`));
  assert.ok(text(outside).includes(t('trade.seeContract', 'en')));

  for (const locale of LANGUAGES) {
    const done = { ok: true, words: t('trade.doneMarkSent', locale), hash: REFERENCE };
    const shownInside = draw(createElement(OutcomeLine, { outcome: done, outside: false, locale }));
    assert.ok(shownInside.includes('role="status"') && !shownInside.includes('<a '), locale);
    const shownOutside = draw(createElement(OutcomeLine, { outcome: done, outside: true, locale }));
    assert.ok(shownOutside.includes(`https://stellar.expert/explorer/testnet/tx/${REFERENCE}`), locale);
    assert.ok(text(shownOutside).includes(t('wallet.seeOnExplorer', locale)), locale);
    // A press that did not go through is an alert, and has a link only when it has a reference.
    const refused = draw(createElement(OutcomeLine, { outcome: { ok: false, words: t('trade.refusedTooEarly', locale), hash: null }, outside: true, locale }));
    assert.ok(refused.includes('role="alert"') && !refused.includes('<a '), locale);
    assert.ok(text(refused).includes(t('trade.refusedTooEarly', locale)), locale);
  }
  assert.equal(draw(createElement(OutcomeLine, { outcome: null, outside: true, locale: 'en' })), '');
});

test('a connected buyer or seller sees the form that opens a deal and their deals, those that wait for a step first', () => {
  const deals = { kind: 'read', readAt: NOW, deals: [deal({ number: 3 }), deal({ number: 5, state: 'sent', waitEndsAt: WAIT_ENDS_AT }), deal({ number: 8, state: 'confirmed' })] };
  for (const locale of LANGUAGES) {
    for (const wallet of [BUYER, SELLER]) {
      const html = drawBoard(locale, { wallet: { address: wallet, testMoney: 'some' }, deals });
      assertSound(html, locale);
      const words = text(html);
      for (const key of ['trade.openTitle', 'trade.openIntro', 'trade.sellerLabel', 'trade.sellerHint', 'trade.amountLabel', 'trade.descriptionLabel', 'trade.descriptionHint', 'trade.dealsTitle']) {
        assert.ok(words.includes(t(key, locale)), `${locale} ${key}`);
      }
      assert.ok(buttons(html).includes(t('trade.openAction', locale)), locale);
      assert.ok(buttons(html).includes(t('trade.readAgain', locale)), locale);
      assert.ok(words.includes(t('trade.listLimit', locale, { most: '20' })), locale);
      // The two open deals first, the newer one above; the ended deal 8 last, although it is the newest.
      const places = [5, 3, 8].map((number) => words.indexOf(t('trade.dealNumber', locale, { number: String(number) })));
      assert.ok(places[0] >= 0 && places[0] < places[1] && places[1] < places[2], `${locale}: ${places}`);
      // The example is gone, and so are the referee's words.
      assert.ok(!words.includes(t('trade.exampleTitle', locale)), locale);
      assert.ok(!words.includes(t('trade.youAreReferee', locale)), locale);
      assert.ok(!words.includes(t('trade.needsTestMoney', locale)), locale);
    }
  }
});

test('the referee sees the disputes and no form: the referee cannot buy or sell', () => {
  const deals = { kind: 'read', readAt: NOW, deals: [deal({ number: 4, state: 'disputed' })] };
  for (const locale of LANGUAGES) {
    const html = drawBoard(locale, { wallet: { address: REFEREE, testMoney: 'some' }, deals });
    assertSound(html, locale);
    const words = text(html);
    assert.ok(words.includes(t('trade.youAreReferee', locale)), locale);
    assert.ok(words.includes(t('trade.disputesTitle', locale)), locale);
    assert.ok(!words.includes(t('trade.dealsTitle', locale)), locale);
    assert.ok(!words.includes(t('trade.openTitle', locale)), locale);
    assert.ok(!buttons(html).includes(t('trade.openAction', locale)), locale);
    // The rules card says that the referee is the wallet looking, and the list says how the referee's list fills.
    assert.ok(text(from(html, 'data-trade-state="ready"')).includes(t('trade.rulesRefereeYou', locale)), locale);
    assert.ok(words.includes(t('trade.listLimitReferee', locale, { most: '20' })), locale);
    assert.ok(!words.includes(t('trade.listLimit', locale, { most: '20' })), locale);
    for (const action of ['pay-seller', 'pay-buyer']) assert.ok(buttons(html).includes(actionWords(action, locale)), `${locale} ${action}`);

    const none = text(drawBoard(locale, { wallet: { address: REFEREE, testMoney: 'some' }, deals: { kind: 'read', readAt: NOW, deals: [] } }));
    assert.ok(none.includes(t('trade.noDisputes', locale)), locale);
    assert.ok(!none.includes(t('trade.noDeals', locale)), locale);
  }
});

test('a wallet with no test XLM is told how to get some, and is offered no form and no button on a deal', () => {
  const deals = { kind: 'read', readAt: NOW, deals: [deal({ number: 3 })] };
  for (const locale of LANGUAGES) {
    const html = drawBoard(locale, { wallet: { address: SELLER, testMoney: 'none' }, deals });
    assertSound(html, locale);
    const words = text(html);
    assert.ok(words.includes(t('trade.needsTestMoney', locale)), locale);
    assert.ok(!words.includes(t('trade.openTitle', locale)), locale);
    // The deal is still shown; only "Read the list again" can be pressed in the list.
    assert.ok(words.includes(t('trade.dealNumber', locale, { number: '3' })), locale);
    assert.deepEqual(buttons(from(html, 'data-trade-deals=')), [t('trade.readAgain', locale)], locale);
  }
  // While the wallet's test XLM is still being read, nothing is offered yet and nothing is said about it.
  const reading = text(drawBoard('en', { wallet: { address: SELLER, testMoney: 'reading' }, deals }));
  assert.ok(!reading.includes(t('trade.openTitle', 'en')) && !reading.includes(t('trade.needsTestMoney', 'en')));
  // When it could not be read, the contract is left to say what it finds: the form and the buttons are there.
  const unknown = drawBoard('en', { wallet: { address: SELLER, testMoney: 'unknown' }, deals });
  assert.ok(text(unknown).includes(t('trade.openTitle', 'en')));
  assert.ok(buttons(unknown).includes(actionWords('mark-sent', 'en')));
});

test('a list that is being read, that could not be read and that is empty each say so', () => {
  const wallet = { address: BUYER, testMoney: 'some' };
  for (const locale of LANGUAGES) {
    const reading = drawBoard(locale, { wallet, deals: { kind: 'reading' } });
    assert.ok(text(reading).includes(t('trade.dealsReading', locale)), locale);
    assert.ok(!buttons(reading).includes(t('trade.readAgain', locale)), locale);

    const problem = drawBoard(locale, { wallet, deals: { kind: 'problem', reason: 'unreachable' } });
    assert.ok(text(problem).includes(problemWords('unreachable', locale)), locale);
    assert.ok(buttons(problem).includes(t('trade.readAgain', locale)), locale);

    const empty = drawBoard(locale, { wallet, deals: { kind: 'read', readAt: NOW, deals: [] } });
    assert.ok(text(empty).includes(t('trade.noDeals', locale)), locale);
    assert.ok(!text(empty).includes(t('trade.noDisputes', locale)), locale);
    for (const html of [reading, problem, empty]) assertSound(html, locale);
  }
});

test('while a change is underway, every button on the page rests', () => {
  const deals = { kind: 'read', readAt: NOW, deals: [deal({ number: 3 })] };
  const html = drawBoard('en', { wallet: { address: SELLER, testMoney: 'some' }, deals, busy: true });
  const working = from(html, 'class="trade-main"');
  const tags = [...working.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
  assert.ok(tags.length >= 5, 'the form’s button, "Read the list again" and the deal’s three buttons are drawn');
  for (const tag of tags) assert.match(tag, /\sdisabled=""/, tag);
  // The deal says why its buttons rest, and only while they do.
  for (const locale of LANGUAGES) {
    const busy = text(drawBoard(locale, { wallet: { address: SELLER, testMoney: 'some' }, deals, busy: true }));
    const idle = text(drawBoard(locale, { wallet: { address: SELLER, testMoney: 'some' }, deals, busy: false }));
    assert.ok(busy.includes(t('trade.stepUnderway', locale)), locale);
    assert.ok(!idle.includes(t('trade.stepUnderway', locale)), locale);
  }
});

/* ------------------------------------------------------------------------ */
/* One deal                                                                 */
/* ------------------------------------------------------------------------ */

test('a deal shows exactly the buttons its wallet may use: every state, each part, each side of the end of the buyer’s days', () => {
  /** [state, wallet, the clock, the buttons]: the contract's own table of who may do what, written out. */
  const table = [
    ['waiting', BUYER, NOW, ['confirm-arrived', 'raise-dispute']],
    ['waiting', SELLER, NOW, ['mark-sent', 'give-back', 'raise-dispute']],
    ['waiting', REFEREE, NOW, []],
    ['sent', BUYER, WAIT_ENDS_AT - 1, ['confirm-arrived', 'raise-dispute']],
    ['sent', BUYER, WAIT_ENDS_AT + 1, ['confirm-arrived', 'raise-dispute']],
    ['sent', SELLER, WAIT_ENDS_AT - 1, ['give-back', 'raise-dispute']],
    ['sent', SELLER, WAIT_ENDS_AT, ['take-payment', 'give-back', 'raise-dispute']],
    ['sent', SELLER, WAIT_ENDS_AT + 1, ['take-payment', 'give-back', 'raise-dispute']],
    ['sent', REFEREE, WAIT_ENDS_AT + 1, []],
    ['disputed', BUYER, NOW, []],
    ['disputed', SELLER, NOW, []],
    ['disputed', REFEREE, NOW, ['pay-seller', 'pay-buyer']],
    ['waiting', STRANGER, NOW, []],
    ['disputed', STRANGER, NOW, []],
  ];
  for (const state of DEAL_STATES.slice(3)) for (const wallet of [BUYER, SELLER, REFEREE]) table.push([state, wallet, WAIT_ENDS_AT + 1, []]);
  assert.equal(table.length, 14 + 5 * 3);

  for (const locale of LANGUAGES) {
    for (const [state, wallet, now, actions] of table) {
      const theDeal = deal({ state, waitEndsAt: state === 'waiting' ? 0 : WAIT_ENDS_AT });
      const html = drawDeal(locale, theDeal, wallet, { now });
      const label = `${locale} ${state} ${wallet.slice(0, 4)} at ${now - WAIT_ENDS_AT}`;
      assertSound(html, label);
      assert.deepEqual(buttons(html), actions.map((action) => actionWords(action, locale)), label);
      assert.ok(text(html).includes(stateWords(state, locale)), label);
      assert.ok(text(html).includes(amountWords(250_000_000n, locale)), label);
      // The page's rule for the buttons is the same one this table writes out.
      const role = wallet === BUYER ? 'buyer' : wallet === SELLER ? 'seller' : wallet === REFEREE ? 'referee' : null;
      assert.deepEqual(actionsFor(theDeal, role, now), actions, label);
    }
  }
});

test('a deal says which part the wallet plays, who the two sides are, and what the buyer’s days mean for it', () => {
  for (const locale of LANGUAGES) {
    const sent = deal({ state: 'sent', waitEndsAt: WAIT_ENDS_AT });
    for (const [wallet, role] of [[BUYER, 'buyer'], [SELLER, 'seller'], [REFEREE, 'referee']]) {
      const html = drawDeal(locale, sent, wallet);
      const words = text(html);
      assert.ok(words.includes(t('trade.dealNumber', locale, { number: '3' })), locale);
      assert.ok(words.includes(roleWords(role, locale)), `${locale} ${role}`);
      // Both sides' addresses are on the card whole, so each side and the referee see exactly who is who.
      assert.ok(words.includes(BUYER) && words.includes(SELLER), locale);
      assert.ok(!html.includes('title="') && !words.includes('…'), locale);
      assert.ok(words.includes('A used bicycle'), locale);
      const wait = waitWords(sent, role, NOW, locale);
      if (role === 'referee') assert.equal(wait, null);
      else assert.ok(words.includes(wait), `${locale} ${role}`);
    }
    // The wallet's own address is marked, the other side's is not.
    const asBuyer = text(drawDeal(locale, sent, BUYER));
    assert.ok(asBuyer.includes(t('trade.addressYou', locale, { address: BUYER })), locale);
    assert.ok(!asBuyer.includes(t('trade.addressYou', locale, { address: SELLER })), locale);
    // On each side of the end of the days, the words change with the buttons.
    assert.notEqual(waitWords(sent, 'seller', WAIT_ENDS_AT - 1, locale), waitWords(sent, 'seller', WAIT_ENDS_AT, locale));
    assert.equal(waitWords(sent, 'seller', WAIT_ENDS_AT, locale), t('trade.waitSellerAfter', locale));
    assert.equal(waitWords(sent, 'buyer', WAIT_ENDS_AT, locale), t('trade.waitBuyerAfter', locale));
    assert.equal(waitWords(sent, 'seller', WAIT_ENDS_AT + 1, locale), t('trade.waitSellerAfter', locale));
  }
});

test('a deal’s three marks follow where it stands', () => {
  const marks = (html) => [...html.matchAll(/<li data-done="(true|false)"/g)].map((match) => match[1] === 'true');
  assert.deepEqual(marks(drawDeal('en', deal(), BUYER)), [true, false, false]);
  assert.deepEqual(marks(drawDeal('en', deal({ state: 'sent', waitEndsAt: WAIT_ENDS_AT }), BUYER)), [true, true, false]);
  assert.deepEqual(marks(drawDeal('en', deal({ state: 'disputed', waitEndsAt: WAIT_ENDS_AT }), BUYER)), [true, true, false]);
  assert.deepEqual(marks(drawDeal('en', deal({ state: 'confirmed', waitEndsAt: WAIT_ENDS_AT }), BUYER)), [true, true, true]);
  // The seller gave the money back before sending anything: paid in, never sent, paid out.
  assert.deepEqual(marks(drawDeal('en', deal({ state: 'given-back' }), BUYER)), [true, false, true]);
  assert.match(drawDeal('en', deal({ state: 'disputed' }), BUYER), /data-standing="disputed"/);
  assert.match(drawDeal('en', deal({ state: 'given-back' }), BUYER), /data-standing="ended"/);
  assert.match(drawDeal('en', deal(), BUYER), /data-standing="open"/);
});

test('a deal’s route shows the amount at the station where the money stands, and its stamp says how it ended', () => {
  /** [state, the station, the envelope's edge, the stamp]. */
  const table = [
    ['waiting', 'held', 'open', null],
    ['sent', 'held', 'open', null],
    ['disputed', 'held', 'disputed', 'dispute'],
    ['confirmed', 'seller', 'ended', 'paid'],
    ['time-passed', 'seller', 'ended', 'paid'],
    ['given-back', 'buyer', 'ended', 'returned'],
    ['referee-paid-seller', 'seller', 'ended', 'paid'],
    ['referee-paid-buyer', 'buyer', 'ended', 'returned'],
  ];
  assert.deepEqual(table.map(([state]) => state), [...DEAL_STATES]);
  for (const locale of LANGUAGES) {
    for (const [state, station, standing, stamp] of table) {
      const label = `${locale} ${state}`;
      const html = drawDeal(locale, deal({ state, waitEndsAt: state === 'waiting' || state === 'given-back' ? 0 : WAIT_ENDS_AT }), BUYER);
      assertSound(html, label);
      // One route, with the amount on it and the money at one station only.
      assert.equal(html.split('class="money-route"').length - 1, 1, label);
      const route = between(html, 'class="money-route"', 'class="deal-track"');
      assert.match(route, new RegExp(`^class="money-route" data-at="${station}" data-standing="${standing}"`), label);
      assert.ok(text(route).includes(amountWords(250_000_000n, locale)), label);
      const here = [...route.matchAll(/<li data-here="(true|false)" data-station="([a-z]+)"/g)].filter((match) => match[1] === 'true').map((match) => match[2]);
      assert.deepEqual(here, [station], label);
      // The station is said in words too, for a reader who does not see the route.
      assert.ok(text(route).includes(`${stationWords(station, locale)} ${t('trade.trackHere', locale)}`), label);
      // The envelope's edge follows the deal's standing, and the stamp is there exactly when the deal has one.
      assert.match(html, new RegExp(`^<div class="deal-envelope" data-standing="${standing}"`), label);
      const stamps = [...html.matchAll(/<span class="stamp" data-stamp="([a-z]+)">([^<]*)<\/span>/g)].map((match) => [match[1], match[2]]);
      assert.deepEqual(stamps, stamp === null ? [] : [[stamp, stampWords(stamp, locale)]], label);
      // A deal that is simply open says "Open" where the stamp would be.
      assert.equal(text(html).includes(` ${standingWords('open', locale)} `), stamp === null, label);
    }
  }
});

test('a list with no deal draws the empty route, with no amount and no station marked', () => {
  for (const locale of LANGUAGES) {
    const html = drawBoard(locale, { wallet: { address: BUYER, testMoney: 'some' }, deals: { kind: 'read', deals: [], readAt: NOW } });
    const empty = between(html, 'class="deals-empty"', '</section>');
    assert.match(empty, /class="money-route" data-at="nowhere" data-standing="none"/, locale);
    assert.ok(!empty.includes('money-route-amount') && !empty.includes('data-here="true"'), locale);
    assert.ok(text(empty).includes(t('trade.noDeals', locale)), locale);
    for (const station of ['buyer', 'held', 'seller']) assert.ok(text(empty).includes(stationWords(station, locale)), `${locale} ${station}`);
  }
});

test('a description is another person’s text and is drawn as text, whatever it holds', () => {
  const description = '<img src=x onerror="alert(1)"> <b>bold</b> ş';
  const html = drawDeal('en', deal({ description }), SELLER);
  assert.ok(!html.includes('<img') && !html.includes('<b>'), 'the description became markup');
  assert.ok(text(html).includes(description));
});

test('a press that ended shows its line under the deal, and a press on another deal does not', () => {
  const outcome = { ok: false, words: t('trade.refusedTooEarly', 'en'), hash: null };
  const deals = { kind: 'read', readAt: NOW, deals: [deal({ number: 3 }), deal({ number: 5 })] };
  const html = drawBoard('en', { wallet: { address: SELLER, testMoney: 'some' }, deals, outcomeAt: (where) => (where === 5 ? outcome : null) });
  const words = text(html);
  const line = words.indexOf(outcome.words);
  assert.ok(line > words.indexOf(t('trade.dealNumber', 'en', { number: '5' })), 'the line is under deal 5');
  assert.ok(line < words.indexOf(t('trade.dealNumber', 'en', { number: '3' })), 'and above deal 3, which comes after it');
  assert.equal(words.split(outcome.words).length - 1, 1, 'it is drawn once');
});

/* ------------------------------------------------------------------------ */
/* The form                                                                 */
/* ------------------------------------------------------------------------ */

test('a description with nothing to read in it gets the page’s own words, and the deal keeps its buttons', () => {
  for (const locale of LANGUAGES) {
    const none = t('trade.noDescription', locale);
    // What the page reads for a deal that somebody described with a mark no reader draws, or with spaces only.
    for (const description of ['', '\ufeff', '   ']) {
      const html = drawDeal(locale, deal({ description }), SELLER);
      assertSound(html, locale);
      assert.ok(text(html).includes(none), `${locale} ${JSON.stringify(description)}`);
      assert.deepEqual(buttons(html), ['mark-sent', 'give-back', 'raise-dispute'].map((action) => actionWords(action, locale)), locale);
    }
    assert.ok(!text(drawDeal(locale, deal(), SELLER)).includes(none), locale);
    // The referee can still decide such a deal.
    const disputed = drawDeal(locale, deal({ description: '\ufeff', state: 'disputed' }), REFEREE);
    assert.deepEqual(buttons(disputed), ['pay-seller', 'pay-buyer'].map((action) => actionWords(action, locale)), locale);
  }
});

test('the form that opens a deal has its three fields, each a kit piece with its own label', () => {
  for (const locale of LANGUAGES) {
    const html = draw(
      createElement(OpenDealForm, {
        locale,
        wallet: BUYER,
        referee: REFEREE,
        busy: false,
        onBusy: NOTHING,
        outcome: { ok: true, words: t('trade.opened', locale, { amount: amountWords(250_000_000n, locale) }), hash: null },
        outside: false,
        onOpen: async () => true,
        onTryAgain: NOTHING,
      }),
    );
    assertSound(html, locale);
    const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map((match) => match[0]);
    assert.equal(inputs.length, 3, locale);
    for (const input of inputs) {
      const id = /\sid="([^"]+)"/.exec(input)?.[1];
      assert.ok(id !== undefined && html.includes(`for="${id}"`), `${locale}: a field has no label`);
    }
    assert.deepEqual(buttons(html), [t('trade.openAction', locale)], locale);
    assert.ok(text(html).includes(t('trade.opened', locale, { amount: amountWords(250_000_000n, locale) })), locale);
  }
});

/* ------------------------------------------------------------------------ */
/* The wallet card                                                          */
/* ------------------------------------------------------------------------ */

/** The wallet card in `locale` as it stands with `wallet`, at rest unless `overrides` say otherwise. */
function drawWallet(locale, wallet, overrides = {}) {
  return draw(
    createElement(WalletFace, {
      locale,
      wallet,
      balance: { kind: 'reading' },
      fundingProblem: null,
      fundingOutcome: null,
      busy: false,
      resting: false,
      connectWait: null,
      fundingWait: null,
      onConnect: NOTHING,
      onGetTestMoney: NOTHING,
      onReadBalance: NOTHING,
      ...overrides,
    }),
  );
}

/** The opening tag of the button that reads `words`. */
function buttonTag(html, words) {
  for (const match of html.matchAll(/(<button\b[^>]*>)(.*?)<\/button>/gs)) {
    if (text(match[2]).trim() === words) return match[1];
  }
  assert.fail(`no button reads "${words}"`);
}

const rests = (tag) => /\sdisabled=""/.test(tag);

test('the wallet card says each of its states in words, and offers only what can be done in it', () => {
  for (const locale of LANGUAGES) {
    const connect = t('wallet.connect', locale);
    const again = t('trade.connectAgain', locale);
    const copy = t('trade.copyAddress', locale);
    /** [what it is, the card, the line only this state says, its buttons] */
    const states = [
      ['looking for the wallet', drawWallet(locale, { kind: 'checking' }), t('wallet.checking', locale), []],
      ['inside Tellop’s preview', drawWallet(locale, { kind: 'preview' }), problemWords('open-in-browser', locale), []],
      ['no wallet found', drawWallet(locale, { kind: 'missing' }), problemWords('wallet-missing', locale), [connect]],
      ['not connected', drawWallet(locale, { kind: 'ready', problem: null }), null, [connect]],
      ['the person said no', drawWallet(locale, { kind: 'ready', problem: 'declined' }), problemWords('declined', locale), [connect]],
      ['another network', drawWallet(locale, { kind: 'wrong-network', address: BUYER, busy: false }), t('wallet.wrongNetwork', locale), [t('wallet.checkAgain', locale)]],
      ['its test XLM is being read', drawWallet(locale, { kind: 'connected', address: BUYER }), t('wallet.balanceReading', locale), [copy, again]],
      [
        'no test XLM',
        drawWallet(locale, { kind: 'connected', address: BUYER }, { balance: { kind: 'not-funded' } }),
        amountWords(0n, locale),
        [copy, t('wallet.getTestMoney', locale), again],
      ],
      [
        'some test XLM',
        drawWallet(locale, { kind: 'connected', address: BUYER }, { balance: { kind: 'funded', testMoney: '12.5000000' } }),
        amountWords(125_000_000n, locale),
        [copy, again],
      ],
      [
        'its test XLM could not be read',
        drawWallet(locale, { kind: 'connected', address: BUYER }, { balance: { kind: 'problem', reason: 'unreachable' } }),
        problemWords('unreachable', locale),
        [copy, t('wallet.tryAgain', locale), again],
      ],
    ];
    const lines = states.map(([, , line]) => line).filter((line) => line !== null);
    assert.equal(new Set(lines).size, lines.length, `${locale}: two states say the same line`);

    for (const [what, html, line, expected] of states) {
      const label = `${locale}: ${what}`;
      assertSound(html, label);
      const words = text(html);
      assert.ok(words.includes(t('wallet.title', locale)), label);
      // What connecting is for is said until a wallet is connected, and not after.
      assert.equal(words.includes(t('trade.walletIntro', locale)), !html.includes(t('wallet.balance', locale)), label);
      assert.deepEqual(buttons(html), expected, label);
      // Each state says its own line and none of the other states' lines.
      for (const other of lines) assert.equal(words.includes(other), other === line, `${label}: "${other}"`);
    }

    // Inside Tellop's preview: one line that says to open the page in the browser, and nothing to press or follow.
    const preview = drawWallet(locale, { kind: 'preview' });
    assert.ok(!preview.includes('<a ') && !preview.includes('<button'), locale);

    // No wallet found: "Connect" is drawn at rest, and the way to get Varial is beside it.
    const missing = drawWallet(locale, { kind: 'missing' });
    assert.ok(rests(buttonTag(missing, connect)), locale);
    assert.match(missing, /<a\b[^>]*href="https:\/\/varialwallet\.com\/"/, locale);
    assert.ok(text(missing).includes(t('wallet.getFreighter', locale)), locale);

    // Not connected: "Connect" can be pressed, and nothing is drawn as a problem until there is one.
    const ready = drawWallet(locale, { kind: 'ready', problem: null });
    assert.ok(!rests(buttonTag(ready, connect)) && !ready.includes('role="alert"'), locale);
    assert.ok(drawWallet(locale, { kind: 'ready', problem: 'declined' }).includes('role="alert"'), locale);

    // Another network: which wallet it is, what to do in Varial, and a way to look again.
    const wrong = drawWallet(locale, { kind: 'wrong-network', address: BUYER, busy: false });
    assert.ok(text(wrong).includes(BUYER) && !wrong.includes('title="'), locale);
    assert.ok(rests(buttonTag(drawWallet(locale, { kind: 'wrong-network', address: BUYER, busy: true }), t('wallet.checkAgain', locale))), locale);

    // Connected: the wallet's whole address with a way to copy it (a seller gives it to a buyer), and how to go on as another side of a deal.
    const connected = drawWallet(locale, { kind: 'connected', address: BUYER }, { balance: { kind: 'funded', testMoney: '12.5000000' } });
    assert.ok(text(connected).includes(BUYER) && !connected.includes('title="') && !text(connected).includes('…'), locale);
    assert.ok(!rests(buttonTag(connected, copy)), locale);
    assert.ok(text(connected).includes(t('trade.connectAgainHint', locale)), locale);
    assert.ok(!rests(buttonTag(connected, again)), locale);
    // While a deal's change is underway, the wallet is not switched under it.
    assert.ok(rests(buttonTag(drawWallet(locale, { kind: 'connected', address: BUYER }, { resting: true }), again)), locale);
  }
});

test('getting free test XLM says that it is underway, how it ended, and why it did not work', () => {
  const connected = { kind: 'connected', address: BUYER };
  for (const locale of LANGUAGES) {
    const get = t('wallet.getTestMoney', locale);
    const again = t('trade.connectAgain', locale);

    const underway = drawWallet(locale, connected, { balance: { kind: 'not-funded' }, busy: true, fundingWait: { stage: 'funding', slow: false } });
    assert.deepEqual(buttons(underway), [t('trade.copyAddress', locale), t('wallet.gettingTestMoney', locale), again], locale);
    // Copying the address changes nothing, so it stays; every button that asks the network rests.
    for (const words of [t('wallet.gettingTestMoney', locale), again]) assert.ok(rests(buttonTag(underway, words)), `${locale}: "${words}" can be pressed while test XLM is on its way`);

    const failed = drawWallet(locale, connected, { balance: { kind: 'not-funded' }, fundingProblem: 'busy' });
    assert.ok(failed.includes('role="alert"') && text(failed).includes(problemWords('busy', locale)), locale);
    assert.ok(!rests(buttonTag(failed, get)), `${locale}: the person can try again`);

    const done = drawWallet(locale, connected, {
      balance: { kind: 'funded', testMoney: '10000.0000000' },
      fundingOutcome: { ok: true, hash: null, words: t('wallet.funded', locale) },
    });
    assert.ok(text(done).includes(t('wallet.funded', locale)), locale);
    assert.ok(text(done).includes(amountWords(100_000_000_000n, locale)), locale);
    assert.ok(!buttons(done).includes(get), `${locale}: a wallet with test XLM is not offered more`);
  }
});

test('a button that waits says which step it is on, and where Varial is while it is awaited', () => {
  for (const locale of LANGUAGES) {
    const own = actionWords('mark-sent', locale);
    const waiting = (wait, busy = true) => draw(createElement(WaitButton, { wait, locale, busy }, own));

    const atRest = waiting(null, false);
    assert.deepEqual(buttons(atRest), [own], locale);
    assert.ok(!rests(buttonTag(atRest, own)), locale);

    const steps = { preparing: 'wallet.stepPreparing', approving: 'wallet.stepApprove', sending: 'wallet.stepSending', connecting: 'wallet.connecting', funding: 'wallet.gettingTestMoney' };
    for (const [stage, key] of Object.entries(steps)) {
      const html = waiting({ stage, slow: false });
      assertSound(html, `${locale} ${stage}`);
      // The step takes the place of the button's own words, and the button rests.
      assert.deepEqual(buttons(html), [t(key, locale)], `${locale} ${stage}`);
      assert.ok(rests(buttonTag(html, t(key, locale))), `${locale} ${stage}`);
      // Only the steps that wait on Varial's own window say that it is opening.
      const inVarial = stage === 'approving' || stage === 'connecting';
      assert.equal(text(html).includes(t('wallet.freighterOpening', locale)), inVarial, `${locale} ${stage}`);
      assert.ok(!text(html).includes(t('wallet.freighterWhere', locale)), `${locale} ${stage}`);
    }
    // After a long wait, a second line says where to find Varial.
    const slow = text(waiting({ stage: 'approving', slow: true }));
    assert.ok(slow.includes(t('wallet.freighterOpening', locale)) && slow.includes(t('wallet.freighterWhere', locale)), locale);
  }
});
