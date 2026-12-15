/**
 * The app's calls to its escrow contract (`lib/stellar/escrow.ts`), against the
 * stand-in RPC service of `tests/fixtures/stellar/fake-network.mjs`.
 *
 * Held here:
 *  - the rules are one read-only read of exactly `rules`, and a wallet's deals
 *    one read of `deals_of(wallet)`; every part of every answer is checked for
 *    its shape, each limit exactly on it and one on each side;
 *  - each of the seven changes is exactly the contract's call for it, with the
 *    wallet that signs as the one that acts, prepared and never signed here;
 *  - each of the contract's refusals comes back with its number and has a name;
 *  - a change only another wallet may make is `needs-another-signature` before
 *    the wallet is asked;
 *  - a sent change keeps its reference only where it is, or may be, on the network;
 *  - the library's numbers, states and limits are the contract's own, read from
 *    its source, and the values file names exactly the contract's publish values.
 *
 * Nothing reaches the network, and nothing is written to the console.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import { TEST_MONEY_CONTRACT } from '../lib/stellar/deployment.ts';
import {
  DEAL_STATES,
  ESCROW_REFUSALS,
  LEAST_DAYS_TO_CONFIRM,
  MOST_DAYS_TO_CONFIRM,
  MOST_DEALS_IN_A_LIST,
  MOST_DESCRIPTION_BYTES,
  changeDeal,
  descriptionFits,
  escrowRefusal,
  isOpen,
  prepareDealChange,
  readDeal,
  readDealsOf,
  readRules,
  sendSignedChange,
} from '../lib/stellar/escrow.ts';
import { READ_ONLY_SOURCE } from '../lib/stellar/fundraiser.ts';
import { MAX_STROOPS } from '../lib/stellar/network.ts';
import {
  BENEFICIARY,
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  WALLET,
  captureConsole,
  diagnosticContractError,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  scBool,
  scI128,
  scU64,
  sendAnswer,
  signAs,
  simulationError,
  simulationSuccess,
  sorobanData,
  sourceAccountSignatureEntry,
  testAccount,
  transactionAnswer,
} from './fixtures/stellar/fake-network.mjs';

const BUYER = WALLET.publicKey();
const SELLER = FRIEND.publicKey();
const REFEREE = BENEFICIARY.publicKey();
const STRANGER = testAccount(4).publicKey();

/** The network's clock when deal 3 was opened, and a week later, in seconds. */
const OPENED_AT = 1_800_000_000;
const WAIT_ENDS_AT = OPENED_AT + 7 * 86_400;

async function withNetwork(check) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    await check(network);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
}

const xdrOf = (values) => values.map((value) => value.toXDR('base64'));
const scU32 = (value) => xdr.ScVal.scvU32(value);
const scText = (value) => xdr.ScVal.scvString(value);

/** A contract's record as the network gives it: its fields by name, in the order of their names. */
function scRecord(fields) {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((name) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: fields[name] })),
  );
}

/** The contract's answer to `rules`; `overrides` replaces single fields. */
function rulesAnswer(overrides = {}) {
  return scRecord({
    referee: scAddress(REFEREE),
    money_contract: scAddress(TEST_MONEY_CONTRACT),
    days_to_confirm: scU32(7),
    deals_opened: scU32(12),
    ...overrides,
  });
}

/** Deal 3 as the contract answers it, marked as sent; `overrides` replaces single fields. */
function dealAnswer(overrides = {}) {
  return scRecord({
    number: scU32(3),
    buyer: scAddress(BUYER),
    seller: scAddress(SELLER),
    amount: scI128(250_000_000),
    description: scText('A used bicycle'),
    state: scU32(1),
    opened_at: scU64(OPENED_AT),
    wait_ends_at: scU64(WAIT_ENDS_AT),
    ...overrides,
  });
}

const DEAL_3 = Object.freeze({
  number: 3,
  buyer: BUYER,
  seller: SELLER,
  amount: BigInt(250_000_000),
  description: 'A used bicycle',
  state: 'sent',
  openedAt: OPENED_AT,
  waitEndsAt: WAIT_ENDS_AT,
});

/** Answers each read-only simulation by the call it carries, and records what was asked. */
function answerReads(network, answers) {
  const asked = [];
  network.rpc('simulateTransaction', (params) => {
    const simulated = readBack(params.transaction);
    const call = invocationOf(simulated);
    asked.push({ source: simulated.source, signatures: simulated.signatures.length, ...call });
    const answer = answers[call.name];
    assert.ok(answer !== undefined, `no answer written for ${call.name}`);
    return typeof answer === 'function' ? answer(call) : simulationSuccess(answer);
  });
  return asked;
}

/* ------------------------------------------------------------------------ */
/* Reading the rules                                                        */
/* ------------------------------------------------------------------------ */

test('the rules are one read-only read of the referee, the test money’s contract, the days and the count of deals', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, { rules: rulesAnswer() });
    assert.deepEqual(await readRules(CONTRACT_ID, ENDPOINTS), {
      ok: true,
      referee: REFEREE,
      moneyContract: TEST_MONEY_CONTRACT,
      daysToConfirm: 7,
      dealsOpened: 12,
    });
    assert.equal(network.requests.length, 1);
    assert.equal(asked[0].name, 'rules');
    assert.equal(asked[0].contract, CONTRACT_ID);
    assert.equal(asked[0].source, READ_ONLY_SOURCE, 'a read is never sent from a person’s wallet');
    assert.equal(asked[0].signatures, 0);
    assert.deepEqual(asked[0].args, []);
  });
});

test('every part of the rules is checked for its shape, each limit exactly on it and one past it', async () => {
  const accepted = [
    [{ days_to_confirm: scU32(1) }, 'daysToConfirm', 1],
    [{ days_to_confirm: scU32(30) }, 'daysToConfirm', 30],
    [{ deals_opened: scU32(0) }, 'dealsOpened', 0],
    [{ deals_opened: scU32(4_294_967_295) }, 'dealsOpened', 4_294_967_295],
    // A referee that is a contract, and money that is a wallet, are values a person can paste by mistake before
    // publishing. Both are read, so that the page can say which value is wrong (`rulesProblems` in `app/trade-view.ts`).
    [{ referee: scAddress(CONTRACT_ID) }, 'referee', CONTRACT_ID],
    [{ money_contract: scAddress(REFEREE) }, 'moneyContract', REFEREE],
  ];
  for (const [override, field, value] of accepted) {
    await withNetwork(async (network) => {
      answerReads(network, { rules: rulesAnswer(override) });
      const rules = await readRules(CONTRACT_ID, ENDPOINTS);
      assert.equal(rules.ok, true, JSON.stringify(Object.keys(override)));
      assert.equal(rules[field], value);
    });
  }
  const refused = [
    rulesAnswer({ days_to_confirm: scU32(0) }),
    rulesAnswer({ days_to_confirm: scU32(31) }),
    // A `u64` comes back as a `bigint`, not a number: not the contract this page expects.
    rulesAnswer({ days_to_confirm: scU64(7) }),
    rulesAnswer({ deals_opened: scI128(3) }),
    rulesAnswer({ referee: scText('the referee') }),
    rulesAnswer({ referee: xdr.ScVal.scvVoid() }),
    rulesAnswer({ money_contract: scText('test money') }),
    scRecord({ referee: scAddress(REFEREE), money_contract: scAddress(TEST_MONEY_CONTRACT), days_to_confirm: scU32(7) }),
    xdr.ScVal.scvVec([scAddress(REFEREE)]),
    xdr.ScVal.scvVoid(),
  ];
  for (const answer of refused) {
    await withNetwork(async (network) => {
      answerReads(network, { rules: answer });
      assert.deepEqual(await readRules(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
});

test('a contract that no longer answers is named as such, and so is a network that cannot be reached', async () => {
  for (const read of [
    () => readRules(CONTRACT_ID, ENDPOINTS),
    () => readDealsOf(CONTRACT_ID, BUYER, ENDPOINTS),
    () => readDeal(CONTRACT_ID, 3, ENDPOINTS),
  ]) {
    await withNetwork(async (network) => {
      // What the test network answers after it was cleared: the contract is gone.
      network.rpc('simulateTransaction', () => simulationError('Error(Storage, MissingValue)'));
      assert.deepEqual(await read(), { ok: false, reason: 'contract-not-found' });
    });
    await withNetwork(async (network) => {
      network.rpc('simulateTransaction', () => Promise.reject(new TypeError('fetch failed')));
      assert.deepEqual(await read(), { ok: false, reason: 'unreachable' });
    });
  }
  await withNetwork(async (network) => {
    assert.deepEqual(await readRules(BUYER, ENDPOINTS), { ok: false, reason: 'not-a-contract-address' });
    assert.equal(network.requests.length, 0);
  });
});

/* ------------------------------------------------------------------------ */
/* Reading deals                                                            */
/* ------------------------------------------------------------------------ */

test('a wallet’s deals are one read of deals_of(wallet), oldest first', async () => {
  await withNetwork(async (network) => {
    const waiting = dealAnswer({ number: scU32(5), state: scU32(0), wait_ends_at: scU64(0), description: scText('Kırmızı bir şemsiye') });
    const asked = answerReads(network, { deals_of: xdr.ScVal.scvVec([dealAnswer(), waiting]) });
    assert.deepEqual(await readDealsOf(CONTRACT_ID, BUYER, ENDPOINTS), {
      ok: true,
      deals: [DEAL_3, { ...DEAL_3, number: 5, state: 'waiting', waitEndsAt: 0, description: 'Kırmızı bir şemsiye' }],
    });
    assert.equal(network.requests.length, 1);
    assert.equal(asked[0].name, 'deals_of');
    assert.equal(asked[0].source, READ_ONLY_SOURCE);
    assert.equal(asked[0].signatures, 0);
    assert.deepEqual(xdrOf(asked[0].args), xdrOf([scAddress(BUYER)]));
  });
  await withNetwork(async (network) => {
    answerReads(network, { deals_of: xdr.ScVal.scvVec([]) });
    assert.deepEqual(await readDealsOf(CONTRACT_ID, STRANGER, ENDPOINTS), { ok: true, deals: [] });
  });
  await withNetwork(async (network) => {
    for (const wallet of [CONTRACT_ID, BUYER.toLowerCase(), '', `${BUYER.slice(0, -1)}A`]) {
      assert.deepEqual(await readDealsOf(CONTRACT_ID, wallet, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    }
    assert.equal(network.requests.length, 0, 'a wallet that is not one is refused before the network is asked');
  });
});

test('a wallet has two lists of 20 deals: 40 deals are read, 41 are not the contract’s answer', async () => {
  const listOf = (count) => xdr.ScVal.scvVec(Array.from({ length: count }, (_, at) => dealAnswer({ number: scU32(at + 1) })));
  const most = 2 * MOST_DEALS_IN_A_LIST;
  for (const count of [MOST_DEALS_IN_A_LIST, most - 1, most]) {
    await withNetwork(async (network) => {
      answerReads(network, { deals_of: listOf(count) });
      const reading = await readDealsOf(CONTRACT_ID, SELLER, ENDPOINTS);
      assert.equal(reading.ok, true);
      assert.deepEqual(reading.deals.map((deal) => deal.number), Array.from({ length: count }, (_, at) => at + 1));
    });
  }
  await withNetwork(async (network) => {
    answerReads(network, { deals_of: listOf(most + 1) });
    assert.deepEqual(await readDealsOf(CONTRACT_ID, SELLER, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
  });
});

test('the contract answers a wallet’s deals as buyer and then its deals as seller; they are read oldest first', async () => {
  await withNetwork(async (network) => {
    const asBuyer = [4, 9].map((number) => dealAnswer({ number: scU32(number) }));
    const asSeller = [2, 7, 11].map((number) => dealAnswer({ number: scU32(number), buyer: scAddress(SELLER), seller: scAddress(BUYER) }));
    answerReads(network, { deals_of: xdr.ScVal.scvVec([...asBuyer, ...asSeller]) });
    const reading = await readDealsOf(CONTRACT_ID, BUYER, ENDPOINTS);
    assert.equal(reading.ok, true);
    assert.deepEqual(reading.deals.map((deal) => deal.number), [2, 4, 7, 9, 11]);
    assert.deepEqual(reading.deals.map((deal) => deal.buyer === BUYER), [false, true, false, true, false]);
  });
});

test('each of the contract’s eight states has its name, and a ninth is refused', async () => {
  const names = ['waiting', 'sent', 'disputed', 'confirmed', 'time-passed', 'given-back', 'referee-paid-seller', 'referee-paid-buyer'];
  assert.deepEqual([...DEAL_STATES], names);
  for (const [number, name] of names.entries()) {
    await withNetwork(async (network) => {
      answerReads(network, { deal: dealAnswer({ state: scU32(number) }) });
      const reading = await readDeal(CONTRACT_ID, 3, ENDPOINTS);
      assert.equal(reading.ok, true, name);
      assert.equal(reading.deal.state, name);
      assert.equal(isOpen(reading.deal.state), number <= 2, `${name}: the money is in the contract only in the first three states`);
    });
  }
  await withNetwork(async (network) => {
    answerReads(network, { deal: dealAnswer({ state: scU32(8) }) });
    assert.deepEqual(await readDeal(CONTRACT_ID, 3, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
  });
});

test('every part of a deal is checked for its shape, each limit exactly on it and one past it', async () => {
  const mostStroops = MAX_STROOPS;
  const accepted = [
    [{ amount: scI128(1) }, 'amount', BigInt(1)],
    [{ amount: scI128(mostStroops) }, 'amount', mostStroops],
    [{ description: scText('a') }, 'description', 'a'],
    // A description is somebody else's text, so a deal is never refused for it. It can read as empty: the three
    // bytes of a byte-order mark pass the contract's "1 to 120 bytes", and no reader draws them.
    [{ description: scText('') }, 'description', ''],
    [{ description: xdr.ScVal.scvString(Buffer.from([0xef, 0xbb, 0xbf])) }, 'description', ''],
    // Bytes that are no text at all read as marks, one for each byte, and a control character stays one.
    [{ description: xdr.ScVal.scvString(Buffer.from([0xff, 0xff, 0xff])) }, 'description', '\ufffd\ufffd\ufffd'],
    [{ description: xdr.ScVal.scvString(Buffer.from([0x00])) }, 'description', '\u0000'],
    [{ description: scText('a'.repeat(MOST_DESCRIPTION_BYTES)) }, 'description', 'a'.repeat(MOST_DESCRIPTION_BYTES)],
    // 60 Turkish letters of two bytes each: the contract's 120 bytes exactly.
    [{ description: scText('ş'.repeat(60)) }, 'description', 'ş'.repeat(60)],
    [{ opened_at: scU64(0) }, 'openedAt', 0],
    [{ wait_ends_at: scU64(Number.MAX_SAFE_INTEGER) }, 'waitEndsAt', Number.MAX_SAFE_INTEGER],
    // A buyer that is a contract is a shape the contract allows.
    [{ buyer: scAddress(CONTRACT_ID) }, 'buyer', CONTRACT_ID],
  ];
  for (const [override, field, value] of accepted) {
    await withNetwork(async (network) => {
      answerReads(network, { deal: dealAnswer(override) });
      const reading = await readDeal(CONTRACT_ID, 3, ENDPOINTS);
      assert.equal(reading.ok, true, JSON.stringify(Object.keys(override)));
      assert.equal(reading.deal[field], value);
    });
  }
  const { description: _left, ...withoutDescription } = {
    number: scU32(3),
    buyer: scAddress(BUYER),
    seller: scAddress(SELLER),
    amount: scI128(1),
    description: scText('a'),
    state: scU32(0),
    opened_at: scU64(1),
    wait_ends_at: scU64(0),
  };
  const refused = [
    dealAnswer({ amount: scI128(0) }),
    dealAnswer({ amount: scI128(-1) }),
    dealAnswer({ amount: scI128(mostStroops + BigInt(1)) }),
    // A `u32` comes back as a number, not a `bigint`.
    dealAnswer({ amount: scU32(5) }),
    dealAnswer({ description: scText('a'.repeat(MOST_DESCRIPTION_BYTES + 1)) }),
    dealAnswer({ description: scU32(1) }),
    dealAnswer({ number: scU32(0) }),
    dealAnswer({ number: scU64(3) }),
    dealAnswer({ seller: scText('the seller') }),
    dealAnswer({ buyer: xdr.ScVal.scvVoid() }),
    dealAnswer({ state: scText('sent') }),
    dealAnswer({ opened_at: scU32(5) }),
    dealAnswer({ wait_ends_at: scU64(BigInt(Number.MAX_SAFE_INTEGER) + BigInt(1)) }),
    scRecord(withoutDescription),
    xdr.ScVal.scvVec([dealAnswer()]),
    xdr.ScVal.scvVoid(),
  ];
  for (const answer of refused) {
    await withNetwork(async (network) => {
      answerReads(network, { deal: answer });
      assert.deepEqual(await readDeal(CONTRACT_ID, 3, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
    // One deal that is not as the contract writes it refuses the whole list: nothing half-read is shown.
    await withNetwork(async (network) => {
      answerReads(network, { deals_of: xdr.ScVal.scvVec([dealAnswer(), answer]) });
      assert.deepEqual(await readDealsOf(CONTRACT_ID, BUYER, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
});

test('a deal that somebody described with a mark no reader draws hides no other deal in the list', async () => {
  // Anyone can open such a deal for the smallest amount and name any wallet as its seller; after a dispute it is
  // in the referee's list too. The list must still be read whole, or that wallet could do nothing in the app.
  const unreadable = dealAnswer({ number: scU32(9), amount: scI128(1), description: xdr.ScVal.scvString(Buffer.from([0xef, 0xbb, 0xbf])), state: scU32(2) });
  const lamp = dealAnswer({ number: scU32(4), description: scText('A lamp') });
  await withNetwork(async (network) => {
    answerReads(network, { deals_of: xdr.ScVal.scvVec([dealAnswer(), lamp, unreadable]) });
    for (const wallet of [SELLER, REFEREE]) {
      const reading = await readDealsOf(CONTRACT_ID, wallet, ENDPOINTS);
      assert.equal(reading.ok, true);
      assert.deepEqual(reading.deals.map((deal) => [deal.number, deal.description]), [[3, 'A used bicycle'], [4, 'A lamp'], [9, '']]);
      assert.equal(reading.deals[2].state, 'disputed');
    }
  });
  await withNetwork(async (network) => {
    answerReads(network, { deal: unreadable });
    const reading = await readDeal(CONTRACT_ID, 9, ENDPOINTS);
    assert.equal(reading.ok, true);
    assert.equal(reading.deal.description, '');
  });
});

test('one deal is one read of deal(number), and a number no deal has comes back as the contract’s 908', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, { deal: dealAnswer() });
    assert.deepEqual(await readDeal(CONTRACT_ID, 3, ENDPOINTS), { ok: true, deal: DEAL_3 });
    assert.equal(network.requests.length, 1);
    assert.equal(asked[0].source, READ_ONLY_SOURCE);
    assert.deepEqual(xdrOf(asked[0].args), xdrOf([scU32(3)]));
  });
  await withNetwork(async (network) => {
    answerReads(network, { deal: () => simulationError('Error(Contract, #908)') });
    const reading = await readDeal(CONTRACT_ID, 99, ENDPOINTS);
    assert.deepEqual(reading, { ok: false, reason: 'call-refused', code: 908 });
    assert.equal(escrowRefusal(reading.code), 'no-such-deal');
  });
  await withNetwork(async (network) => {
    // The contract answered another deal than the one asked for.
    answerReads(network, { deal: dealAnswer({ number: scU32(4) }) });
    assert.deepEqual(await readDeal(CONTRACT_ID, 3, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
  });
  await withNetwork(async (network) => {
    // 1 and 4,294,967,295 are the first and the last number a deal can have.
    for (const number of [0, -1, 1.5, 4_294_967_296, Number.NaN, '3', null]) {
      assert.deepEqual(await readDeal(CONTRACT_ID, number, ENDPOINTS), { ok: false, reason: 'invalid-value' }, String(number));
    }
    assert.equal(network.requests.length, 0, 'a number no deal can have is refused before the network is asked');
  });
  for (const number of [1, 4_294_967_295]) {
    await withNetwork(async (network) => {
      const asked = answerReads(network, { deal: dealAnswer({ number: scU32(number) }) });
      const reading = await readDeal(CONTRACT_ID, number, ENDPOINTS);
      assert.equal(reading.ok, true);
      assert.equal(reading.deal.number, number);
      assert.deepEqual(xdrOf(asked[0].args), xdrOf([scU32(number)]));
    });
  }
});

/* ------------------------------------------------------------------------ */
/* Preparing a change                                                       */
/* ------------------------------------------------------------------------ */

/** Answers the wallet's lookup and a successful simulation, recording what was simulated. */
function answerPrepare(network, { wallet = WALLET, signatureEntries, simulate } = {}) {
  const simulated = [];
  network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(wallet));
  network.rpc('simulateTransaction', (params) => {
    const transaction = readBack(params.transaction);
    simulated.push(transaction);
    if (simulate !== undefined) return simulate();
    const { name, args } = invocationOf(transaction);
    const entries = signatureEntries === undefined ? [sourceAccountSignatureEntry(CONTRACT_ID, name, args)] : signatureEntries(name, args);
    return simulationSuccess(xdr.ScVal.scvVoid(), { authEntries: entries });
  });
  return simulated;
}

const OPEN = Object.freeze({ kind: 'open', seller: SELLER, amount: BigInt(250_000_000), description: 'A used bicycle' });

test('each change is exactly the contract’s call for it, prepared for the wallet that acts and never signed here', async () => {
  const changes = [
    // [who sends it, the change, the contract's call, its arguments]
    [WALLET, OPEN, 'open_deal', [scAddress(BUYER), scAddress(SELLER), scI128(250_000_000), scText('A used bicycle')]],
    [FRIEND, { kind: 'mark-sent', deal: 3 }, 'mark_sent', [scU32(3)]],
    [WALLET, { kind: 'confirm-arrived', deal: 3 }, 'confirm_arrived', [scU32(3)]],
    [FRIEND, { kind: 'give-back', deal: 3 }, 'give_back', [scU32(3)]],
    [FRIEND, { kind: 'take-payment', deal: 3 }, 'take_payment', [scU32(3)]],
    [WALLET, { kind: 'raise-dispute', deal: 3 }, 'raise_dispute', [scAddress(BUYER), scU32(3)]],
    [FRIEND, { kind: 'raise-dispute', deal: 3 }, 'raise_dispute', [scAddress(SELLER), scU32(3)]],
    [BENEFICIARY, { kind: 'decide', deal: 3, paySeller: true }, 'decide', [scU32(3), scBool(true)]],
    [BENEFICIARY, { kind: 'decide', deal: 3, paySeller: false }, 'decide', [scU32(3), scBool(false)]],
  ];
  for (const [wallet, change, method, args] of changes) {
    await withNetwork(async (network) => {
      const simulated = answerPrepare(network, { wallet });
      const prepared = await prepareDealChange(CONTRACT_ID, wallet.publicKey(), change, ENDPOINTS);
      assert.equal(prepared.ok, true, `${change.kind}: ${JSON.stringify(prepared, (_, value) => (typeof value === 'bigint' ? String(value) : value))}`);
      assert.equal(simulated[0].source, wallet.publicKey());
      const built = readBack(prepared.xdr);
      assert.equal(built.source, wallet.publicKey(), `${change.kind}: the wallet that acts signs and pays the small fee`);
      assert.equal(built.signatures.length, 0, 'nothing is signed here');
      const call = invocationOf(built);
      assert.equal(call.contract, CONTRACT_ID);
      assert.equal(call.name, method);
      assert.deepEqual(xdrOf(call.args), xdrOf(args), change.kind);
      assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), 'nothing was sent');
    });
  }
});

test('an amount travels as whole stroops, the smallest and the largest too, and a description as its own text', async () => {
  for (const [amount, description] of [
    [BigInt(1), 'a'],
    [MAX_STROOPS, 'Kırmızı bir şemsiye, hiç kullanılmamış'],
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network);
      const prepared = await prepareDealChange(CONTRACT_ID, BUYER, { kind: 'open', seller: SELLER, amount, description }, ENDPOINTS);
      assert.equal(prepared.ok, true);
      const call = invocationOf(readBack(prepared.xdr));
      assert.deepEqual(
        xdrOf(call.args),
        xdrOf([scAddress(BUYER), scAddress(SELLER), nativeToScVal(amount, { type: 'i128' }), scText(description)]),
      );
    });
  }
});

test('a change with a value that cannot be one is refused before the network is asked', async () => {
  await withNetwork(async (network) => {
    const refused = [
      // The seller must be a wallet's address.
      [BUYER, { ...OPEN, seller: CONTRACT_ID }, 'invalid-address'],
      [BUYER, { ...OPEN, seller: SELLER.toLowerCase() }, 'invalid-address'],
      [BUYER, { ...OPEN, seller: '' }, 'invalid-address'],
      [BUYER, { ...OPEN, amount: 25 }, 'invalid-value'],
      [BUYER, { ...OPEN, amount: '25' }, 'invalid-value'],
      [BUYER, { ...OPEN, description: null }, 'invalid-value'],
      // The wallet that sends the change must be a wallet's address too.
      [CONTRACT_ID, OPEN, 'invalid-address'],
      ['', { kind: 'mark-sent', deal: 3 }, 'invalid-address'],
      [SELLER, { kind: 'mark-sent', deal: 0 }, 'invalid-value'],
      [SELLER, { kind: 'give-back', deal: 1.5 }, 'invalid-value'],
      [SELLER, { kind: 'take-payment', deal: 4_294_967_296 }, 'invalid-value'],
      [BUYER, { kind: 'confirm-arrived', deal: '3' }, 'invalid-value'],
      [BUYER, { kind: 'raise-dispute' }, 'invalid-value'],
      [REFEREE, { kind: 'decide', deal: 3 }, 'invalid-value'],
      [REFEREE, { kind: 'decide', deal: 3, paySeller: 'yes' }, 'invalid-value'],
      [BUYER, { kind: 'take-everything', deal: 3 }, 'invalid-value'],
    ];
    for (const [wallet, change, reason] of refused) {
      assert.deepEqual(await prepareDealChange(CONTRACT_ID, wallet, change, ENDPOINTS), { ok: false, reason }, JSON.stringify(change.kind));
    }
    assert.equal(network.requests.length, 0);
  });
});

test('each of the contract’s refusals comes back with its number before anything is signed, and has a name', async () => {
  const names = {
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
  };
  assert.deepEqual({ ...ESCROW_REFUSALS }, names);
  assert.equal(new Set(Object.values(names)).size, 17, 'no two numbers share a name');
  for (const [code, name] of Object.entries(names)) {
    await withNetwork(async (network) => {
      answerPrepare(network, { simulate: () => simulationError(`Error(Contract, #${code})`) });
      const prepared = await prepareDealChange(CONTRACT_ID, BUYER, OPEN, ENDPOINTS);
      assert.deepEqual(prepared, { ok: false, reason: 'call-refused', code: Number(code) });
      assert.equal(escrowRefusal(prepared.code), name);
      assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), 'nothing was sent');
    });
  }
  // One below the first number and one above the last are not this contract's, and neither is no number at all.
  for (const code of [899, 917, 0, undefined]) assert.equal(escrowRefusal(code), null, String(code));
  // The test money's contract has numbers of its own (6 and 14: the receiving wallet is new to the network; 10: not enough to send).
  for (const code of [6, 10, 14]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { simulate: () => simulationError(`Error(Contract, #${code})`) });
      const prepared = await prepareDealChange(CONTRACT_ID, BUYER, { kind: 'confirm-arrived', deal: 3 }, ENDPOINTS);
      assert.deepEqual(prepared, { ok: false, reason: 'call-refused', code });
      assert.equal(escrowRefusal(prepared.code), null, 'a number of the test money’s contract is not one of the escrow’s');
    });
  }
});

test('a change on a record that needs restoring is contract-archived, before anything is signed', async () => {
  const restore = { restorePreamble: { minResourceFee: '1000', transactionData: sorobanData('1000').toXDR('base64') } };
  await withNetwork(async (network) => {
    answerPrepare(network, { simulate: () => ({ ...simulationSuccess(xdr.ScVal.scvVoid()), ...restore }) });
    assert.deepEqual(await prepareDealChange(CONTRACT_ID, BUYER, { kind: 'confirm-arrived', deal: 3 }, ENDPOINTS), {
      ok: false,
      reason: 'contract-archived',
    });
  });
});

/** An entry asking `address` itself to sign `name`, as the network gives one when another wallet must sign. */
function addressSignatureEntry(address, name, args) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce: new xdr.Int64(7),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: sourceAccountSignatureEntry(CONTRACT_ID, name, args).rootInvocation(),
  });
}

test('a change only another wallet may make is needs-another-signature, and the wallet is never asked', async () => {
  // The contract asks the deal's seller to sign `mark_sent`: from the buyer's wallet, that is another wallet's signature.
  const sellerMustSign = (name, args) => [addressSignatureEntry(SELLER, name, args)];
  await withNetwork(async (network) => {
    answerPrepare(network, { signatureEntries: sellerMustSign });
    assert.deepEqual(await prepareDealChange(CONTRACT_ID, BUYER, { kind: 'mark-sent', deal: 3 }, ENDPOINTS), {
      ok: false,
      reason: 'needs-another-signature',
    });
  });
  // The same for a decision from a wallet that is not the referee.
  const refereeMustSign = (name, args) => [addressSignatureEntry(REFEREE, name, args)];
  await withNetwork(async (network) => {
    answerPrepare(network, { signatureEntries: refereeMustSign });
    const stages = [];
    const change = await changeDeal(CONTRACT_ID, BUYER, { kind: 'decide', deal: 3, paySeller: false }, (stage) => stages.push(stage), ENDPOINTS);
    assert.deepEqual(change, { ok: false, reason: 'needs-another-signature', hash: null });
    assert.deepEqual(stages, ['preparing'], 'the wallet was never asked to approve');
    assert.deepEqual(network.requests.map((request) => request.json.method), ['getLedgerEntries', 'simulateTransaction']);
  });
});

/* ------------------------------------------------------------------------ */
/* Signing and sending                                                      */
/* ------------------------------------------------------------------------ */

test('a prepared change waits for the wallet, and without one nothing is sent', async () => {
  // These checks run in Node, where no Varial can be: the wallet step answers that, and nothing goes out.
  for (const change of [OPEN, { kind: 'confirm-arrived', deal: 3 }, { kind: 'raise-dispute', deal: 3 }]) {
    await withNetwork(async (network) => {
      answerPrepare(network);
      const stages = [];
      assert.deepEqual(await changeDeal(CONTRACT_ID, BUYER, change, (stage) => stages.push(stage), ENDPOINTS), {
        ok: false,
        reason: 'wallet-missing',
        hash: null,
      });
      assert.deepEqual(stages, ['preparing', 'approving'], change.kind);
      assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), `${change.kind}: nothing was sent`);
    });
  }
  await withNetwork(async (network) => {
    // A refusal found while preparing ends the change there, with no stage after it and no stages asked for.
    answerPrepare(network, { simulate: () => simulationError('Error(Contract, #909)') });
    assert.deepEqual(await changeDeal(CONTRACT_ID, BUYER, { kind: 'confirm-arrived', deal: 3 }, undefined, ENDPOINTS), {
      ok: false,
      reason: 'call-refused',
      code: 909,
      hash: null,
    });
  });
});

/** A new deal prepared against the stand-in and signed by the buyer's wallet, for the test network. */
async function signedOpen() {
  const setup = installFakeNetwork();
  try {
    answerPrepare(setup);
    const prepared = await prepareDealChange(CONTRACT_ID, BUYER, OPEN, ENDPOINTS);
    assert.equal(prepared.ok, true);
    return { signedXdr: signAs(WALLET, prepared.xdr), hash: readBack(prepared.xdr).hash().toString('hex') };
  } finally {
    setup.restore();
  }
}

test('a signed change is sent once and confirmed, and keeps its reference only where it is or may be on the network', async () => {
  const { signedXdr, hash } = await signedOpen();
  await withNetwork(async (network) => {
    network.rpc('sendTransaction', (params) => {
      assert.equal(params.transaction, signedXdr);
      return sendAnswer('PENDING', hash);
    });
    const answers = ['NOT_FOUND', 'SUCCESS'];
    network.rpc('getTransaction', () => transactionAnswer(answers.shift(), hash));
    assert.deepEqual(await sendSignedChange(signedXdr, ENDPOINTS), { ok: true, hash });
    assert.equal(network.requests.filter((request) => request.json.method === 'sendTransaction').length, 1);
  });
  await withNetwork(async (network) => {
    // Refused on the network with the contract's number (another change got there first): on the explorer too.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () =>
      transactionAnswer('FAILED', hash, { diagnosticEventsXdr: [diagnosticContractError(907).toXDR('base64')] }),
    );
    const sent = await sendSignedChange(signedXdr, ENDPOINTS);
    assert.deepEqual(sent, { ok: false, reason: 'call-refused', code: 907, hash });
    assert.equal(escrowRefusal(sent.code), 'seller-list-full');
  });
  await withNetwork(async (network) => {
    // Never confirmed within the wait: it may still go through, so it keeps its reference.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () => transactionAnswer('NOT_FOUND', hash));
    assert.deepEqual(await sendSignedChange(signedXdr, ENDPOINTS), { ok: false, reason: 'still-pending', hash });
  });
  await withNetwork(async (network) => {
    // The network did not take it: nothing to see on the explorer.
    network.rpc('sendTransaction', () => sendAnswer('TRY_AGAIN_LATER', hash));
    assert.deepEqual(await sendSignedChange(signedXdr, ENDPOINTS), { ok: false, reason: 'busy', hash: null });
  });
  await withNetwork(async (network) => {
    assert.deepEqual(await sendSignedChange('', ENDPOINTS), { ok: false, reason: 'not-a-transaction', hash: null });
    assert.equal(network.requests.length, 0);
  });
});

/* ------------------------------------------------------------------------ */
/* The description's limit                                                  */
/* ------------------------------------------------------------------------ */

test('a description fits from 1 to 120 bytes, counted as the contract counts them', () => {
  assert.equal(descriptionFits(''), false);
  assert.equal(descriptionFits('a'), true);
  assert.equal(descriptionFits('a'.repeat(119)), true);
  assert.equal(descriptionFits('a'.repeat(120)), true);
  assert.equal(descriptionFits('a'.repeat(121)), false);
  // A Turkish "ş" is two bytes: 60 fit, 61 do not, and 59 with one plain letter fit.
  assert.equal(descriptionFits('ş'.repeat(60)), true);
  assert.equal(descriptionFits('ş'.repeat(61)), false);
  assert.equal(descriptionFits(`${'ş'.repeat(59)}ab`), true);
  assert.equal(descriptionFits(`${'ş'.repeat(59)}abc`), false);
});

/* ------------------------------------------------------------------------ */
/* In step with the contract and its values                                 */
/* ------------------------------------------------------------------------ */

const CONTRACT_SOURCE = readFileSync(new URL('../contracts/escrow/src/lib.rs', import.meta.url), 'utf8');

/** The `Name = number` lines of the contract's enum `name`, in the order they are written. */
function enumOf(name) {
  const body = new RegExp(`pub enum ${name} \\{([^}]*)\\}`).exec(CONTRACT_SOURCE);
  assert.ok(body !== null, `the contract has an enum ${name}`);
  return [...body[1].matchAll(/^\s*([A-Za-z]+) = ([0-9]+),$/gm)].map((line) => [line[1], Number(line[2])]);
}

/** `RefereePaidSeller` as `referee-paid-seller`. */
const dashed = (name) => name.replace(/(?<=[a-z])(?=[A-Z])/g, '-').toLowerCase();

test('the library’s refusals, states and limits are the contract’s own', () => {
  const refusals = enumOf('Error');
  assert.equal(refusals.length, 17);
  assert.deepEqual(Object.fromEntries(refusals.map(([name, number]) => [number, dashed(name)])), { ...ESCROW_REFUSALS });

  const states = enumOf('DealState');
  assert.deepEqual(states.map(([, number]) => number), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(states.map(([name]) => dashed(name)), [...DEAL_STATES]);

  const constant = (name) => {
    const line = new RegExp(`^(?:pub )?const ${name}: u32 = ([0-9_]+);$`, 'm').exec(CONTRACT_SOURCE);
    assert.ok(line !== null, `the contract has a constant ${name}`);
    return Number(line[1].replaceAll('_', ''));
  };
  assert.equal(constant('MOST_DESCRIPTION_BYTES'), MOST_DESCRIPTION_BYTES);
  assert.equal(constant('MOST_DEALS_IN_A_LIST'), MOST_DEALS_IN_A_LIST);
  assert.equal(constant('LEAST_DAYS_TO_CONFIRM'), LEAST_DAYS_TO_CONFIRM);
  assert.equal(constant('MOST_DAYS_TO_CONFIRM'), MOST_DAYS_TO_CONFIRM);
});

test('the values file names exactly the contract’s publish values, with the referee left for the person', () => {
  const inputs = /pub fn __constructor\(e: &Env, ([^)]*)\)/.exec(CONTRACT_SOURCE);
  assert.ok(inputs !== null);
  const names = inputs[1].split(',').map((input) => input.trim().split(':')[0]);
  const values = JSON.parse(readFileSync(new URL('../stellar/contracts/escrow.values.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(values), names);
  assert.deepEqual(names, ['referee', 'money_contract', 'days_to_confirm']);
  assert.equal(values.referee, '', 'only the person knows the referee’s wallet');
  assert.equal(values.money_contract, TEST_MONEY_CONTRACT, 'the test money’s contract, as the kit names it');
  assert.match(values.days_to_confirm, /^[1-9][0-9]?$/, 'a whole number as decimal text');
  const days = Number(values.days_to_confirm);
  assert.ok(days >= LEAST_DAYS_TO_CONFIRM && days <= MOST_DAYS_TO_CONFIRM);
});
