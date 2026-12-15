//! Tests for the escrow contract: each call's ordinary use, each refusal, a
//! caller who may not, each limit exactly on it and one on each side, and test
//! money that adds up to the last unit. A test reaches no network and reads no file.
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, EnvTestConfig, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    Env, IntoVal, Val,
};
use std::vec::Vec as StdVec;

/// One whole test XLM, in the test money's smallest units.
const XLM: i128 = 10_000_000;
const DAY: u64 = 86_400;
/// The network's clock when each test starts, in seconds.
const START: u64 = 1_800_000_000;

/// A test environment that writes no snapshot files.
fn new_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

/// A published escrow on a registered asset contract that stands in for the
/// test money, every signature mocked unless a test says otherwise.
struct Trade {
    e: Env,
    id: Address,
    escrow: EscrowClient<'static>,
    money: Address,
    referee: Address,
}

impl Trade {
    /// An escrow whose buyers have `days` days to confirm.
    fn new(days: u32) -> Trade {
        let e = new_env();
        e.ledger().set_timestamp(START);
        let referee = Address::generate(&e);
        let issuer = Address::generate(&e);
        let money = e.register_stellar_asset_contract_v2(issuer).address();
        // Registered first: a constructor that asked for a signature fails here, as at publish.
        let id = e.register(Escrow, EscrowArgs::__constructor(&referee, &money, &days));
        e.mock_all_auths();
        let escrow = EscrowClient::new(&e, &id);
        Trade { e, id, escrow, money, referee }
    }

    /// A new wallet with `units` of test money (in its smallest units).
    fn wallet(&self, units: i128) -> Address {
        let who = Address::generate(&self.e);
        if units > 0 {
            StellarAssetClient::new(&self.e, &self.money).mint(&who, &units);
        }
        who
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.e, &self.money).balance(who)
    }

    /// The test money the contract holds.
    fn held(&self) -> i128 {
        self.balance(&self.id)
    }

    fn words(&self, text: &str) -> String {
        String::from_str(&self.e, text)
    }

    /// A deal for `amount` between a new buyer, who has exactly `amount`, and a new seller, who has nothing.
    fn deal(&self, amount: i128) -> (Address, Address, u32) {
        let buyer = self.wallet(amount);
        let seller = self.wallet(0);
        let number = self.escrow.open_deal(&buyer, &seller, &amount, &self.words("A bicycle"));
        (buyer, seller, number)
    }

    fn state(&self, number: u32) -> DealState {
        self.escrow.deal(&number).state
    }

    /// The deal numbers in `wallet`'s list, oldest first.
    fn list(&self, wallet: &Address) -> StdVec<u32> {
        self.escrow.deals_of(wallet).iter().map(|deal| deal.number).collect()
    }

    /// The deal numbers that wait in the line for a place in the referee's list, the front first.
    fn line(&self) -> StdVec<u32> {
        self.e.as_contract(&self.id, || {
            let places = disputes_seated(&self.e) + 1..=disputes_raised(&self.e);
            places.map(|place| self.e.storage().persistent().get(&DataKey::EscrowDisputeLine(place)).unwrap()).collect()
        })
    }

    fn later(&self, seconds: u64) {
        self.e.ledger().set_timestamp(self.e.ledger().timestamp() + seconds);
    }

    /// Runs `call` with one signature only: `who` signs `name(args)`, with nothing under it.
    fn signed_by<R>(&self, who: &Address, name: &str, args: soroban_sdk::Vec<Val>, call: impl FnOnce(&EscrowClient) -> R) -> R {
        let invoke = MockAuthInvoke {
            contract: &self.id,
            fn_name: name,
            args,
            sub_invokes: &[],
        };
        let signature = [MockAuth { address: who, invoke: &invoke }];
        call(&self.escrow.mock_auths(&signature))
    }
}

/* ------------------------------------------------------------------------ */
/* Publishing                                                               */
/* ------------------------------------------------------------------------ */

#[test]
fn the_published_values_are_kept_and_nobody_signs_for_them() {
    // `Trade::new` registers before any signature is mocked, as Tellop's publish does.
    let t = Trade::new(7);
    assert_eq!(
        t.escrow.rules(),
        Rules {
            referee: t.referee.clone(),
            money_contract: t.money.clone(),
            days_to_confirm: 7,
            deals_opened: 0,
        }
    );
    assert_eq!(t.held(), 0);
}

#[test]
fn one_day_and_thirty_days_to_confirm_are_the_limits() {
    // Each limit exactly, and the day just inside it; 0 and 31 are refused below.
    for days in [1, 2, 29, 30] {
        assert_eq!(Trade::new(days).escrow.rules().days_to_confirm, days);
    }
}

#[test]
#[should_panic(expected = "Error(Contract, #900)")]
fn zero_days_to_confirm_are_refused() {
    Trade::new(0);
}

#[test]
#[should_panic(expected = "Error(Contract, #900)")]
fn thirty_one_days_to_confirm_are_refused() {
    Trade::new(31);
}

#[test]
#[should_panic(expected = "Error(Contract, #916)")]
fn the_test_moneys_contract_is_refused_as_the_referee() {
    // The same address pasted into both values: nobody could ever sign a decision.
    let e = new_env();
    let money = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    e.register(Escrow, EscrowArgs::__constructor(&money, &money, &7u32));
}

/* ------------------------------------------------------------------------ */
/* Opening a deal                                                           */
/* ------------------------------------------------------------------------ */

#[test]
fn a_buyer_opens_a_deal_and_the_money_moves_into_the_contract() {
    let t = Trade::new(7);
    let buyer = t.wallet(100 * XLM);
    let seller = t.wallet(0);

    let number = t.escrow.open_deal(&buyer, &seller, &(25 * XLM), &t.words("A used bicycle"));

    assert_eq!(number, 1);
    assert_eq!(t.balance(&buyer), 75 * XLM);
    assert_eq!(t.balance(&seller), 0);
    assert_eq!(t.held(), 25 * XLM);
    assert_eq!(
        t.escrow.deal(&1),
        Deal {
            number: 1,
            buyer: buyer.clone(),
            seller: seller.clone(),
            amount: 25 * XLM,
            description: t.words("A used bicycle"),
            state: DealState::Waiting,
            opened_at: START,
            wait_ends_at: 0,
        }
    );
    assert_eq!(t.list(&buyer), [1]);
    assert_eq!(t.list(&seller), [1]);
    assert!(t.list(&t.referee).is_empty(), "the referee sees a deal only once it is in dispute");
    assert_eq!(t.escrow.rules().deals_opened, 1);

    // The next deal is number 2, whoever opens it.
    let other_buyer = t.wallet(XLM);
    assert_eq!(t.escrow.open_deal(&other_buyer, &seller, &XLM, &t.words("A bell")), 2);
    assert_eq!(t.list(&seller), [1, 2]);
    assert_eq!(t.held(), 26 * XLM);
}

#[test]
fn an_amount_of_one_unit_is_the_smallest_deal() {
    let t = Trade::new(7);
    let buyer = t.wallet(XLM);
    let seller = t.wallet(0);
    let what = t.words("A sticker");

    assert_eq!(t.escrow.try_open_deal(&buyer, &seller, &-1, &what), Err(Ok(Error::AmountNotPositive)));
    assert_eq!(t.escrow.try_open_deal(&buyer, &seller, &0, &what), Err(Ok(Error::AmountNotPositive)));
    assert_eq!(t.escrow.open_deal(&buyer, &seller, &1, &what), 1);
    assert_eq!(t.held(), 1);
    assert_eq!(t.balance(&buyer), XLM - 1);
}

#[test]
fn a_deal_for_all_the_buyer_has_fits_and_one_unit_more_does_not() {
    let t = Trade::new(7);
    let buyer = t.wallet(5 * XLM);
    let seller = t.wallet(0);
    let what = t.words("A lamp");

    assert_eq!(t.escrow.try_open_deal(&buyer, &seller, &(5 * XLM + 1), &what), Err(Ok(Error::NotEnoughTestMoney)));
    assert_eq!(t.balance(&buyer), 5 * XLM, "a refused deal moves nothing");
    assert_eq!(t.escrow.rules().deals_opened, 0);

    assert_eq!(t.escrow.open_deal(&buyer, &seller, &(5 * XLM), &what), 1);
    assert_eq!(t.balance(&buyer), 0);
    assert_eq!(t.held(), 5 * XLM);

    // One unit less than all of it fits too.
    let other = t.wallet(5 * XLM);
    t.escrow.open_deal(&other, &seller, &(5 * XLM - 1), &what);
    assert_eq!(t.balance(&other), 1);
}

#[test]
fn a_description_is_from_1_to_120_bytes() {
    let t = Trade::new(7);
    let buyer = t.wallet(10 * XLM);
    let seller = t.wallet(0);
    let of = |bytes: usize| t.words(&"a".repeat(bytes));

    assert_eq!(t.escrow.try_open_deal(&buyer, &seller, &XLM, &of(0)), Err(Ok(Error::DescriptionOutOfRange)));
    assert_eq!(t.escrow.open_deal(&buyer, &seller, &XLM, &of(1)), 1);
    assert_eq!(t.escrow.open_deal(&buyer, &seller, &XLM, &of(119)), 2);
    assert_eq!(t.escrow.open_deal(&buyer, &seller, &XLM, &of(120)), 3);
    assert_eq!(t.escrow.try_open_deal(&buyer, &seller, &XLM, &of(121)), Err(Ok(Error::DescriptionOutOfRange)));

    // The limit counts bytes: a Turkish "ş" is two, so 60 of them fit and 61 do not.
    assert_eq!(t.escrow.open_deal(&buyer, &seller, &XLM, &t.words(&"ş".repeat(60))), 4);
    assert_eq!(
        t.escrow.try_open_deal(&buyer, &seller, &XLM, &t.words(&"ş".repeat(61))),
        Err(Ok(Error::DescriptionOutOfRange))
    );
    assert_eq!(t.held(), 4 * XLM);
}

#[test]
fn the_buyer_the_seller_and_the_referee_are_three_different_wallets() {
    let t = Trade::new(7);
    let buyer = t.wallet(10 * XLM);
    let seller = t.wallet(10 * XLM);
    let what = t.words("A book");
    StellarAssetClient::new(&t.e, &t.money).mint(&t.referee, &(10 * XLM));

    assert_eq!(t.escrow.try_open_deal(&buyer, &buyer, &XLM, &what), Err(Ok(Error::SameWallet)));
    assert_eq!(t.escrow.try_open_deal(&t.referee, &seller, &XLM, &what), Err(Ok(Error::RefereeTakesNoPart)));
    assert_eq!(t.escrow.try_open_deal(&buyer, &t.referee, &XLM, &what), Err(Ok(Error::RefereeTakesNoPart)));
    assert_eq!(t.held(), 0);
    assert_eq!(t.escrow.rules().deals_opened, 0);
    assert!(t.list(&buyer).is_empty());
}

#[test]
fn only_the_buyer_opens_a_deal_with_their_money() {
    let t = Trade::new(7);
    let buyer = t.wallet(10 * XLM);
    let seller = t.wallet(0);
    let what = t.words("A book");
    let args: soroban_sdk::Vec<Val> = (&buyer, &seller, 4 * XLM, what.clone()).into_val(&t.e);
    t.e.set_auths(&[]);

    // Nobody signed.
    assert!(t.escrow.try_open_deal(&buyer, &seller, &(4 * XLM), &what).is_err());
    // The seller signed a call that names the buyer.
    assert!(t.signed_by(&seller, "open_deal", args.clone(), |escrow| escrow.try_open_deal(&buyer, &seller, &(4 * XLM), &what).is_err()));
    // The buyer signed the call, but not the payment under it.
    assert!(t.signed_by(&buyer, "open_deal", args.clone(), |escrow| escrow.try_open_deal(&buyer, &seller, &(4 * XLM), &what).is_err()));
    assert_eq!(t.balance(&buyer), 10 * XLM);
    assert_eq!(t.held(), 0);

    // The buyer signs the call with the payment into the contract under it.
    let payment = MockAuthInvoke {
        contract: &t.money,
        fn_name: "transfer",
        args: (&buyer, &t.id, 4 * XLM).into_val(&t.e),
        sub_invokes: &[],
    };
    let invoke = MockAuthInvoke {
        contract: &t.id,
        fn_name: "open_deal",
        args,
        sub_invokes: &[payment],
    };
    let by_buyer = [MockAuth { address: &buyer, invoke: &invoke }];
    assert_eq!(t.escrow.mock_auths(&by_buyer).open_deal(&buyer, &seller, &(4 * XLM), &what), 1);
    assert_eq!(t.balance(&buyer), 6 * XLM);
    assert_eq!(t.held(), 4 * XLM);
}

/* ------------------------------------------------------------------------ */
/* Marking the goods as sent                                                */
/* ------------------------------------------------------------------------ */

#[test]
fn the_seller_marks_the_goods_as_sent_and_the_buyers_days_start() {
    let t = Trade::new(7);
    let (_, _, number) = t.deal(3 * XLM);
    t.later(500);

    t.escrow.mark_sent(&number);

    let deal = t.escrow.deal(&number);
    assert_eq!(deal.state, DealState::Sent);
    assert_eq!(deal.opened_at, START);
    assert_eq!(deal.wait_ends_at, START + 500 + 7 * DAY);
    assert_eq!(t.held(), 3 * XLM, "marking as sent moves no money");
    assert_eq!(t.escrow.try_mark_sent(&number), Err(Ok(Error::AlreadySent)));
}

#[test]
fn only_the_seller_marks_the_goods_as_sent() {
    let t = Trade::new(7);
    let (buyer, seller, number) = t.deal(3 * XLM);
    let stranger = t.wallet(0);
    let args: soroban_sdk::Vec<Val> = (number,).into_val(&t.e);
    t.e.set_auths(&[]);

    assert!(t.escrow.try_mark_sent(&number).is_err());
    for other in [&buyer, &stranger, &t.referee] {
        assert!(t.signed_by(other, "mark_sent", args.clone(), |escrow| escrow.try_mark_sent(&number).is_err()));
    }
    assert_eq!(t.state(number), DealState::Waiting);

    t.signed_by(&seller, "mark_sent", args, |escrow| escrow.mark_sent(&number));
    assert_eq!(t.state(number), DealState::Sent);
}

/* ------------------------------------------------------------------------ */
/* The buyer confirms; the seller gives back                                */
/* ------------------------------------------------------------------------ */

#[test]
fn the_buyer_confirms_and_the_seller_is_paid_the_whole_amount() {
    let t = Trade::new(7);
    let (buyer, seller, number) = t.deal(12_345_678);
    t.escrow.mark_sent(&number);

    t.escrow.confirm_arrived(&number);

    assert_eq!(t.state(number), DealState::Confirmed);
    assert_eq!(t.balance(&seller), 12_345_678);
    assert_eq!(t.balance(&buyer), 0);
    assert_eq!(t.held(), 0);
    // An ended deal stays in both lists, and nothing more happens to it.
    assert_eq!(t.list(&buyer), [number]);
    assert_eq!(t.list(&seller), [number]);
    assert_eq!(t.escrow.try_confirm_arrived(&number), Err(Ok(Error::DealEnded)));
    assert_eq!(t.balance(&seller), 12_345_678);
}

#[test]
fn the_buyer_may_confirm_before_the_goods_are_marked_as_sent() {
    let t = Trade::new(7);
    let (_, seller, number) = t.deal(2 * XLM);

    t.escrow.confirm_arrived(&number);

    assert_eq!(t.state(number), DealState::Confirmed);
    assert_eq!(t.balance(&seller), 2 * XLM);
    assert_eq!(t.held(), 0);
}

#[test]
fn only_the_buyer_confirms() {
    let t = Trade::new(7);
    let (buyer, seller, number) = t.deal(2 * XLM);
    let stranger = t.wallet(0);
    let args: soroban_sdk::Vec<Val> = (number,).into_val(&t.e);
    t.escrow.mark_sent(&number);
    t.e.set_auths(&[]);

    assert!(t.escrow.try_confirm_arrived(&number).is_err());
    for other in [&seller, &stranger, &t.referee] {
        assert!(t.signed_by(other, "confirm_arrived", args.clone(), |escrow| escrow.try_confirm_arrived(&number).is_err()));
    }
    assert_eq!(t.balance(&seller), 0);
    assert_eq!(t.held(), 2 * XLM);

    t.signed_by(&buyer, "confirm_arrived", args, |escrow| escrow.confirm_arrived(&number));
    assert_eq!(t.balance(&seller), 2 * XLM);
}

#[test]
fn the_seller_gives_the_money_back_before_or_after_sending() {
    let t = Trade::new(7);
    let (buyer, seller, waiting) = t.deal(7_000_001);
    let (other_buyer, _, sent) = t.deal(9 * XLM);
    t.escrow.mark_sent(&sent);

    t.escrow.give_back(&waiting);
    t.escrow.give_back(&sent);

    assert_eq!(t.state(waiting), DealState::GivenBack);
    assert_eq!(t.state(sent), DealState::GivenBack);
    assert_eq!(t.balance(&buyer), 7_000_001);
    assert_eq!(t.balance(&other_buyer), 9 * XLM);
    assert_eq!(t.balance(&seller), 0);
    assert_eq!(t.held(), 0);
    assert_eq!(t.escrow.try_give_back(&waiting), Err(Ok(Error::DealEnded)));
    assert_eq!(t.balance(&buyer), 7_000_001);
}

#[test]
fn only_the_seller_gives_the_money_back() {
    let t = Trade::new(7);
    let (buyer, seller, number) = t.deal(2 * XLM);
    let stranger = t.wallet(0);
    let args: soroban_sdk::Vec<Val> = (number,).into_val(&t.e);
    t.e.set_auths(&[]);

    assert!(t.escrow.try_give_back(&number).is_err());
    for other in [&buyer, &stranger, &t.referee] {
        assert!(t.signed_by(other, "give_back", args.clone(), |escrow| escrow.try_give_back(&number).is_err()));
    }
    assert_eq!(t.balance(&buyer), 0);
    assert_eq!(t.held(), 2 * XLM);

    t.signed_by(&seller, "give_back", args, |escrow| escrow.give_back(&number));
    assert_eq!(t.balance(&buyer), 2 * XLM);
}

/* ------------------------------------------------------------------------ */
/* The seller takes the payment after the buyer's days                      */
/* ------------------------------------------------------------------------ */

#[test]
fn the_seller_takes_the_payment_exactly_when_the_buyers_days_have_passed() {
    let t = Trade::new(3);
    let (_, seller, number) = t.deal(4 * XLM);

    // Before the goods are marked as sent there is no wait to pass.
    assert_eq!(t.escrow.try_take_payment(&number), Err(Ok(Error::NotSentYet)));
    t.later(40 * DAY);
    assert_eq!(t.escrow.try_take_payment(&number), Err(Ok(Error::NotSentYet)));

    t.escrow.mark_sent(&number);
    let ends = t.escrow.deal(&number).wait_ends_at;
    assert_eq!(ends, START + 40 * DAY + 3 * DAY);

    // One second before the end is too early.
    t.e.ledger().set_timestamp(ends - 1);
    assert_eq!(t.escrow.try_take_payment(&number), Err(Ok(Error::TooEarly)));
    assert_eq!(t.balance(&seller), 0);

    // Exactly at the end the seller may take it.
    t.e.ledger().set_timestamp(ends);
    t.escrow.take_payment(&number);
    assert_eq!(t.state(number), DealState::TimePassed);
    assert_eq!(t.balance(&seller), 4 * XLM);
    assert_eq!(t.held(), 0);
    assert_eq!(t.escrow.try_take_payment(&number), Err(Ok(Error::DealEnded)));
}

#[test]
fn the_seller_takes_the_payment_one_second_after_the_end_too() {
    let t = Trade::new(1);
    let (_, seller, number) = t.deal(4 * XLM);
    t.escrow.mark_sent(&number);

    t.later(DAY + 1);
    t.escrow.take_payment(&number);

    assert_eq!(t.balance(&seller), 4 * XLM);
}

#[test]
fn after_the_days_the_buyer_may_still_confirm_or_dispute_until_the_seller_takes_the_payment() {
    let t = Trade::new(1);
    let (_, seller, confirmed) = t.deal(XLM);
    let (buyer, _, disputed) = t.deal(XLM);
    t.escrow.mark_sent(&confirmed);
    t.escrow.mark_sent(&disputed);
    t.later(5 * DAY);

    t.escrow.confirm_arrived(&confirmed);
    t.escrow.raise_dispute(&buyer, &disputed);

    assert_eq!(t.state(confirmed), DealState::Confirmed);
    assert_eq!(t.balance(&seller), XLM);
    assert_eq!(t.state(disputed), DealState::Disputed);
    assert_eq!(t.escrow.try_take_payment(&disputed), Err(Ok(Error::InDispute)));
}

#[test]
fn only_the_seller_takes_the_payment() {
    let t = Trade::new(1);
    let (buyer, seller, number) = t.deal(2 * XLM);
    let stranger = t.wallet(0);
    let args: soroban_sdk::Vec<Val> = (number,).into_val(&t.e);
    t.escrow.mark_sent(&number);
    t.later(2 * DAY);
    t.e.set_auths(&[]);

    assert!(t.escrow.try_take_payment(&number).is_err());
    for other in [&buyer, &stranger, &t.referee] {
        assert!(t.signed_by(other, "take_payment", args.clone(), |escrow| escrow.try_take_payment(&number).is_err()));
    }
    assert_eq!(t.held(), 2 * XLM);

    t.signed_by(&seller, "take_payment", args, |escrow| escrow.take_payment(&number));
    assert_eq!(t.balance(&seller), 2 * XLM);
}

/* ------------------------------------------------------------------------ */
/* A dispute, and the referee's decision                                    */
/* ------------------------------------------------------------------------ */

#[test]
fn the_buyer_or_the_seller_raises_a_dispute_and_it_reaches_the_referee() {
    let t = Trade::new(7);
    let (buyer, _, by_buyer) = t.deal(XLM);
    let (_, seller, by_seller) = t.deal(XLM);
    t.escrow.mark_sent(&by_seller);

    t.escrow.raise_dispute(&buyer, &by_buyer);
    t.escrow.raise_dispute(&seller, &by_seller);

    assert_eq!(t.state(by_buyer), DealState::Disputed);
    assert_eq!(t.state(by_seller), DealState::Disputed);
    assert_eq!(t.list(&t.referee), [by_buyer, by_seller]);
    assert_eq!(t.held(), 2 * XLM, "a dispute moves no money");
    // The wait that started when the goods were marked as sent stays on the record.
    assert_eq!(t.escrow.deal(&by_seller).wait_ends_at, START + 7 * DAY);
}

#[test]
fn in_a_dispute_the_buyer_and_the_seller_can_do_nothing_more() {
    let t = Trade::new(1);
    let (buyer, seller, number) = t.deal(XLM);
    t.escrow.mark_sent(&number);
    t.escrow.raise_dispute(&buyer, &number);
    // Even long after the buyer's days.
    t.later(10 * DAY);

    assert_eq!(t.escrow.try_mark_sent(&number), Err(Ok(Error::InDispute)));
    assert_eq!(t.escrow.try_confirm_arrived(&number), Err(Ok(Error::InDispute)));
    assert_eq!(t.escrow.try_give_back(&number), Err(Ok(Error::InDispute)));
    assert_eq!(t.escrow.try_take_payment(&number), Err(Ok(Error::InDispute)));
    assert_eq!(t.escrow.try_raise_dispute(&seller, &number), Err(Ok(Error::InDispute)));
    assert_eq!(t.held(), XLM);
    assert_eq!(t.list(&t.referee), [number], "a second dispute adds nothing to the referee's list");
}

#[test]
fn only_the_buyer_or_the_seller_of_the_deal_raises_a_dispute() {
    let t = Trade::new(7);
    let (buyer, seller, number) = t.deal(XLM);
    let stranger = t.wallet(0);

    assert_eq!(t.escrow.try_raise_dispute(&stranger, &number), Err(Ok(Error::NotPartOfDeal)));
    assert_eq!(t.escrow.try_raise_dispute(&t.referee, &number), Err(Ok(Error::NotPartOfDeal)));

    // Naming the buyer is not enough: the buyer must sign.
    let args: soroban_sdk::Vec<Val> = (&buyer, number).into_val(&t.e);
    t.e.set_auths(&[]);
    assert!(t.escrow.try_raise_dispute(&buyer, &number).is_err());
    assert!(t.signed_by(&seller, "raise_dispute", args.clone(), |escrow| escrow.try_raise_dispute(&buyer, &number).is_err()));
    assert!(t.signed_by(&stranger, "raise_dispute", args.clone(), |escrow| escrow.try_raise_dispute(&buyer, &number).is_err()));
    assert_eq!(t.state(number), DealState::Waiting);

    t.signed_by(&buyer, "raise_dispute", args, |escrow| escrow.raise_dispute(&buyer, &number));
    assert_eq!(t.state(number), DealState::Disputed);
}

#[test]
fn the_referee_pays_the_seller() {
    let t = Trade::new(7);
    let (buyer, seller, number) = t.deal(33_333_333);
    t.escrow.raise_dispute(&seller, &number);

    t.escrow.decide(&number, &true);

    assert_eq!(t.state(number), DealState::RefereePaidSeller);
    assert_eq!(t.balance(&seller), 33_333_333);
    assert_eq!(t.balance(&buyer), 0);
    assert_eq!(t.balance(&t.referee), 0, "the referee never holds the money");
    assert_eq!(t.held(), 0);
    assert_eq!(t.escrow.try_decide(&number, &false), Err(Ok(Error::DealEnded)));
    assert_eq!(t.balance(&seller), 33_333_333);
}

#[test]
fn the_referee_gives_the_money_back_to_the_buyer() {
    let t = Trade::new(7);
    let (buyer, seller, number) = t.deal(33_333_333);
    t.escrow.mark_sent(&number);
    t.escrow.raise_dispute(&buyer, &number);

    t.escrow.decide(&number, &false);

    assert_eq!(t.state(number), DealState::RefereePaidBuyer);
    assert_eq!(t.balance(&buyer), 33_333_333);
    assert_eq!(t.balance(&seller), 0);
    assert_eq!(t.held(), 0);
    assert_eq!(t.list(&t.referee), [number], "a decided dispute stays in the referee's list");
}

#[test]
fn the_referee_decides_only_a_deal_in_dispute() {
    let t = Trade::new(7);
    let (_, _, waiting) = t.deal(XLM);
    let (_, _, sent) = t.deal(XLM);
    let (_, _, ended) = t.deal(XLM);
    t.escrow.mark_sent(&sent);
    t.escrow.give_back(&ended);

    assert_eq!(t.escrow.try_decide(&waiting, &true), Err(Ok(Error::NotInDispute)));
    assert_eq!(t.escrow.try_decide(&sent, &false), Err(Ok(Error::NotInDispute)));
    assert_eq!(t.escrow.try_decide(&ended, &true), Err(Ok(Error::DealEnded)));
    assert_eq!(t.held(), 2 * XLM);
}

#[test]
fn only_the_referee_decides() {
    let t = Trade::new(7);
    let (buyer, seller, number) = t.deal(2 * XLM);
    let stranger = t.wallet(0);
    let args: soroban_sdk::Vec<Val> = (number, true).into_val(&t.e);
    t.escrow.raise_dispute(&buyer, &number);
    t.e.set_auths(&[]);

    assert!(t.escrow.try_decide(&number, &true).is_err());
    for other in [&buyer, &seller, &stranger] {
        assert!(t.signed_by(other, "decide", args.clone(), |escrow| escrow.try_decide(&number, &true).is_err()));
    }
    assert_eq!(t.state(number), DealState::Disputed);
    assert_eq!(t.held(), 2 * XLM);

    t.signed_by(&t.referee, "decide", args, |escrow| escrow.decide(&number, &true));
    assert_eq!(t.balance(&seller), 2 * XLM);
}

/* ------------------------------------------------------------------------ */
/* Deals that do not exist, and deals that have ended                       */
/* ------------------------------------------------------------------------ */

#[test]
fn a_number_no_deal_has_is_refused_by_every_call() {
    let t = Trade::new(7);
    let (buyer, _, number) = t.deal(XLM);
    assert_eq!(number, 1);

    // 0 is one below the first deal's number, 2 is one above the last.
    for missing in [0, 2] {
        assert_eq!(t.escrow.try_deal(&missing), Err(Ok(Error::NoSuchDeal)));
        assert_eq!(t.escrow.try_mark_sent(&missing), Err(Ok(Error::NoSuchDeal)));
        assert_eq!(t.escrow.try_confirm_arrived(&missing), Err(Ok(Error::NoSuchDeal)));
        assert_eq!(t.escrow.try_give_back(&missing), Err(Ok(Error::NoSuchDeal)));
        assert_eq!(t.escrow.try_take_payment(&missing), Err(Ok(Error::NoSuchDeal)));
        assert_eq!(t.escrow.try_raise_dispute(&buyer, &missing), Err(Ok(Error::NoSuchDeal)));
        assert_eq!(t.escrow.try_decide(&missing, &true), Err(Ok(Error::NoSuchDeal)));
    }
    assert_eq!(t.escrow.deal(&1).number, 1);
}

#[test]
fn an_ended_deal_is_refused_by_every_call_that_would_change_it() {
    let t = Trade::new(1);
    let (buyer, seller, number) = t.deal(XLM);
    t.escrow.mark_sent(&number);
    t.escrow.confirm_arrived(&number);
    t.later(3 * DAY);

    assert_eq!(t.escrow.try_mark_sent(&number), Err(Ok(Error::DealEnded)));
    assert_eq!(t.escrow.try_confirm_arrived(&number), Err(Ok(Error::DealEnded)));
    assert_eq!(t.escrow.try_give_back(&number), Err(Ok(Error::DealEnded)));
    assert_eq!(t.escrow.try_take_payment(&number), Err(Ok(Error::DealEnded)));
    assert_eq!(t.escrow.try_raise_dispute(&buyer, &number), Err(Ok(Error::DealEnded)));
    assert_eq!(t.escrow.try_decide(&number, &false), Err(Ok(Error::DealEnded)));
    assert_eq!(t.balance(&seller), XLM);
    assert_eq!(t.balance(&buyer), 0);
    assert_eq!(t.held(), 0);
}

#[test]
fn a_wallet_with_no_deals_has_an_empty_list() {
    let t = Trade::new(7);
    assert!(t.list(&t.wallet(0)).is_empty());
    assert!(t.list(&t.referee).is_empty());
}

/* ------------------------------------------------------------------------ */
/* Each wallet's two lists of at most 20 deals                              */
/* ------------------------------------------------------------------------ */

/// `count` more open deals of one unit each from `buyer`, each with a new seller.
fn buy_from_new_sellers(t: &Trade, buyer: &Address, count: u32) {
    for _ in 0..count {
        t.escrow.open_deal(buyer, &t.wallet(0), &1, &t.words("A pin"));
    }
}

#[test]
fn a_buyers_list_takes_20_open_deals_and_refuses_the_21st() {
    let t = Trade::new(7);
    let buyer = t.wallet(XLM);
    let seller = t.wallet(0);

    buy_from_new_sellers(&t, &buyer, 19);
    assert_eq!(t.list(&buyer).len(), 19);
    // The 20th fits.
    assert_eq!(t.escrow.open_deal(&buyer, &seller, &1, &t.words("A pin")), 20);
    assert_eq!(t.list(&buyer), (1..=20).collect::<StdVec<u32>>());

    // The 21st does not, and it leaves nothing behind: no money moved, no number used, no list changed.
    let late_seller = t.wallet(0);
    assert_eq!(t.escrow.try_open_deal(&buyer, &late_seller, &1, &t.words("A pin")), Err(Ok(Error::BuyerListFull)));
    assert_eq!(t.held(), 20);
    assert_eq!(t.escrow.rules().deals_opened, 20);
    assert!(t.list(&late_seller).is_empty());
}

#[test]
fn a_sellers_list_takes_20_open_deals_and_refuses_the_21st() {
    let t = Trade::new(7);
    let seller = t.wallet(0);
    for _ in 0..20 {
        t.escrow.open_deal(&t.wallet(1), &seller, &1, &t.words("A pin"));
    }
    assert_eq!(t.list(&seller), (1..=20).collect::<StdVec<u32>>());

    let late_buyer = t.wallet(1);
    assert_eq!(t.escrow.try_open_deal(&late_buyer, &seller, &1, &t.words("A pin")), Err(Ok(Error::SellerListFull)));
    assert_eq!(t.balance(&late_buyer), 1);
    assert!(t.list(&late_buyer).is_empty(), "the refused deal is not left in the buyer's list");
    assert_eq!(t.held(), 20);
}

#[test]
fn strangers_who_fill_a_wallets_selling_list_cannot_stop_it_from_buying() {
    let t = Trade::new(7);
    let wallet = t.wallet(100 * XLM);
    // A stranger names the wallet as the seller of 20 deals of one unit each: its selling list is full.
    let stranger = t.wallet(20);
    for _ in 0..20 {
        t.escrow.open_deal(&stranger, &wallet, &1, &t.words("A pin"));
    }
    let customer = t.wallet(XLM);
    assert_eq!(t.escrow.try_open_deal(&customer, &wallet, &XLM, &t.words("A book")), Err(Ok(Error::SellerListFull)));

    // What the wallet buys is another list, which only the wallet itself fills.
    let shop = t.wallet(0);
    assert_eq!(t.escrow.open_deal(&wallet, &shop, &XLM, &t.words("A book")), 21);
    // `deals_of` answers both lists: the deals it buys in, then the deals it sells in.
    let mut both: StdVec<u32> = StdVec::from([21]);
    both.extend(1..=20);
    assert_eq!(t.list(&wallet), both);

    // The two lists fill apart: 20 as buyer beside 20 as seller, 40 deals in all, and no 21st as buyer.
    buy_from_new_sellers(&t, &wallet, 19);
    assert_eq!(t.list(&wallet).len(), 40);
    assert_eq!(t.escrow.try_open_deal(&wallet, &shop, &1, &t.words("A pin")), Err(Ok(Error::BuyerListFull)));

    // The wallet makes room to sell by giving one unwanted deal's money back.
    t.escrow.give_back(&1);
    assert_eq!(t.escrow.open_deal(&customer, &wallet, &XLM, &t.words("A book")), 41);
    assert_eq!(t.balance(&stranger), 1);
}

#[test]
fn a_full_list_lets_its_oldest_ended_deal_go_to_make_room() {
    let t = Trade::new(7);
    let buyer = t.wallet(XLM);
    buy_from_new_sellers(&t, &buyer, 20);
    // Deals 7 and 3 end, in that order: 3 is the older one in the list.
    t.escrow.give_back(&7);
    t.escrow.confirm_arrived(&3);

    // An ended deal leaves the list only when room is needed.
    assert_eq!(t.list(&buyer).len(), 20);
    buy_from_new_sellers(&t, &buyer, 1);
    let mut expected: StdVec<u32> = (1..=21).filter(|number| *number != 3).collect();
    assert_eq!(t.list(&buyer), expected);

    buy_from_new_sellers(&t, &buyer, 1);
    expected = (1..=22).filter(|number| *number != 3 && *number != 7).collect();
    assert_eq!(t.list(&buyer), expected);

    // Now all 20 are open again.
    assert_eq!(t.escrow.try_open_deal(&buyer, &t.wallet(0), &1, &t.words("A pin")), Err(Ok(Error::BuyerListFull)));
    // A deal that left the list is still there by its number.
    assert_eq!(t.state(3), DealState::Confirmed);
}

/* ------------------------------------------------------------------------ */
/* The referee's list of 20 disputes, and the line behind it                */
/* ------------------------------------------------------------------------ */

/// `count` deals of one unit each between two helper wallets, each one in dispute. Answers their numbers.
fn raise_small_disputes(t: &Trade, count: u32) -> StdVec<u32> {
    let buyer = t.wallet(count as i128);
    let seller = t.wallet(0);
    (0..count)
        .map(|_| {
            let number = t.escrow.open_deal(&buyer, &seller, &1, &t.words("A pin"));
            t.escrow.raise_dispute(&buyer, &number);
            number
        })
        .collect()
}

#[test]
fn the_referees_list_takes_20_undecided_disputes_and_the_21st_waits_in_line() {
    let t = Trade::new(7);
    let (buyer, _, late) = t.deal(XLM);

    assert_eq!(raise_small_disputes(&t, 19), (2..=20).collect::<StdVec<u32>>());
    assert_eq!(t.list(&t.referee).len(), 19);
    // The 20th fits, and nothing waits.
    assert_eq!(raise_small_disputes(&t, 1), [21]);
    assert_eq!(t.list(&t.referee), (2..=21).collect::<StdVec<u32>>());
    assert!(t.line().is_empty());

    // The 21st is not refused: the deal is in dispute at once, and its number waits for a place.
    t.escrow.raise_dispute(&buyer, &late);
    assert_eq!(t.state(late), DealState::Disputed);
    assert_eq!(t.list(&t.referee), (2..=21).collect::<StdVec<u32>>());
    assert_eq!(t.line(), [late]);

    // Once the referee decides one, its place goes to the dispute that waited.
    t.escrow.decide(&5, &false);
    let mut expected: StdVec<u32> = (2..=21).filter(|number| *number != 5).collect();
    expected.push(late);
    assert_eq!(t.list(&t.referee), expected);
    assert!(t.line().is_empty());
}

#[test]
fn other_wallets_disputes_cannot_take_away_a_buyers_dispute() {
    let t = Trade::new(1);
    let buyer = t.wallet(50 * XLM);
    let seller = t.wallet(0);
    let honest = t.escrow.open_deal(&buyer, &seller, &(50 * XLM), &t.words("A bicycle"));
    // Two other wallets fill the referee's list with 20 disputes over one unit each.
    raise_small_disputes(&t, 20);
    assert_eq!(t.list(&t.referee).len(), 20);

    // The seller marks the goods as sent, and the buyer disputes one second before the day ends.
    t.escrow.mark_sent(&honest);
    t.later(DAY - 1);
    t.escrow.raise_dispute(&buyer, &honest);
    assert_eq!(t.state(honest), DealState::Disputed);
    assert_eq!(t.line(), [honest]);

    // The day has passed, and the seller cannot take the payment: the deal is in dispute.
    t.later(1);
    assert_eq!(t.escrow.try_take_payment(&honest), Err(Ok(Error::InDispute)));
    t.later(365 * DAY);
    assert_eq!(t.escrow.try_take_payment(&honest), Err(Ok(Error::InDispute)));
    assert_eq!(t.balance(&seller), 0);
    assert_eq!(t.held(), 50 * XLM + 20);

    // A dispute raised later waits behind it, so one decision brings the buyer's dispute to the referee.
    let later = raise_small_disputes(&t, 1)[0];
    assert_eq!(t.line(), [honest, later]);
    t.escrow.decide(&2, &true);
    assert!(t.list(&t.referee).contains(&honest));
    assert_eq!(t.line(), [later]);
    t.escrow.decide(&honest, &false);
    assert_eq!(t.balance(&buyer), 50 * XLM);
}

#[test]
fn disputes_take_their_places_in_the_order_they_were_raised() {
    let t = Trade::new(7);
    let first = raise_small_disputes(&t, 20);
    let (buyer_a, _, a) = t.deal(XLM);
    let (buyer_b, _, b) = t.deal(XLM);
    let (buyer_c, _, c) = t.deal(XLM);
    // Raised in another order than the deals were opened in.
    t.escrow.raise_dispute(&buyer_c, &c);
    t.escrow.raise_dispute(&buyer_a, &a);
    t.escrow.raise_dispute(&buyer_b, &b);
    assert_eq!(t.line(), [c, a, b]);

    // Each decision frees one place, for the dispute that has waited longest.
    t.escrow.decide(&first[0], &true);
    assert_eq!(t.line(), [a, b]);
    t.escrow.decide(&first[1], &true);
    assert_eq!(t.line(), [b]);
    t.escrow.decide(&first[2], &true);
    assert!(t.line().is_empty());

    let mut expected: StdVec<u32> = first[3..].to_vec();
    expected.extend([c, a, b]);
    assert_eq!(t.list(&t.referee), expected);
}

#[test]
fn the_referee_may_decide_a_dispute_that_still_waits_in_line() {
    let t = Trade::new(7);
    let first = raise_small_disputes(&t, 20);
    let (buyer, seller, early) = t.deal(XLM);
    t.escrow.raise_dispute(&seller, &early);
    let waiting = raise_small_disputes(&t, 1)[0];
    assert_eq!(t.line(), [early, waiting]);

    // Decided by its number while it waits: the money moves, and no place came free.
    t.escrow.decide(&early, &false);
    assert_eq!(t.state(early), DealState::RefereePaidBuyer);
    assert_eq!(t.balance(&buyer), XLM);
    assert_eq!(t.line(), [early, waiting]);

    // The line moves on with the next two decisions, and the dispute behind it reaches the referee.
    t.escrow.decide(&first[0], &true);
    assert_eq!(t.line(), [waiting]);
    t.escrow.decide(&first[1], &true);
    assert!(t.line().is_empty());
    assert!(t.list(&t.referee).contains(&waiting));
    assert_eq!(t.state(waiting), DealState::Disputed);
    assert_eq!(t.list(&t.referee).len(), 20);
}

/* ------------------------------------------------------------------------ */
/* The money adds up; the records stay alive                                */
/* ------------------------------------------------------------------------ */

#[test]
fn the_test_money_adds_up_to_the_last_unit_through_every_ending() {
    let t = Trade::new(2);
    // Five deals with amounts that share no round number, one for each way a deal ends.
    let amounts: [i128; 5] = [1, 12_345_678, 9_999_999, 70_000_001, 333];
    let total: i128 = amounts.iter().sum();
    let mut deals = StdVec::new();
    for amount in amounts {
        deals.push(t.deal(amount));
    }
    assert_eq!(t.held(), total);

    let (buyer1, seller1, confirmed) = deals[0].clone();
    let (buyer2, seller2, given_back) = deals[1].clone();
    let (buyer3, seller3, taken) = deals[2].clone();
    let (buyer4, seller4, referee_to_seller) = deals[3].clone();
    let (buyer5, seller5, referee_to_buyer) = deals[4].clone();

    t.escrow.confirm_arrived(&confirmed);
    assert_eq!(t.held(), total - 1);

    t.escrow.give_back(&given_back);
    assert_eq!(t.held(), total - 1 - 12_345_678);

    t.escrow.mark_sent(&taken);
    t.later(2 * DAY);
    t.escrow.take_payment(&taken);
    assert_eq!(t.held(), 70_000_001 + 333);

    t.escrow.raise_dispute(&buyer4, &referee_to_seller);
    t.escrow.decide(&referee_to_seller, &true);
    assert_eq!(t.held(), 333);

    t.escrow.raise_dispute(&seller5, &referee_to_buyer);
    t.escrow.decide(&referee_to_buyer, &false);
    assert_eq!(t.held(), 0);

    // Every unit went to exactly one wallet.
    assert_eq!((t.balance(&buyer1), t.balance(&seller1)), (0, 1));
    assert_eq!((t.balance(&buyer2), t.balance(&seller2)), (12_345_678, 0));
    assert_eq!((t.balance(&buyer3), t.balance(&seller3)), (0, 9_999_999));
    assert_eq!((t.balance(&buyer4), t.balance(&seller4)), (0, 70_000_001));
    assert_eq!((t.balance(&buyer5), t.balance(&seller5)), (333, 0));
    assert_eq!(t.balance(&t.referee), 0);
}

#[test]
fn each_write_keeps_the_deal_its_lists_and_the_contract_alive_for_90_days() {
    let t = Trade::new(7);
    let (buyer, seller, number) = t.deal(XLM);
    let ninety_days = 90 * 17_280;
    let ttls = |t: &Trade| {
        t.e.as_contract(&t.id, || {
            let records = t.e.storage().persistent();
            [
                records.get_ttl(&DataKey::EscrowDeal(number)),
                records.get_ttl(&DataKey::EscrowBuying(buyer.clone())),
                records.get_ttl(&DataKey::EscrowSelling(seller.clone())),
                t.e.storage().instance().get_ttl(),
            ]
        })
    };
    assert_eq!(ttls(&t), [ninety_days; 4]);

    // 60 days of ledgers later the records have 30 days left; the seller's next step tops all four up.
    let now = t.e.ledger().sequence();
    t.e.ledger().set_sequence_number(now + 60 * 17_280);
    assert_eq!(ttls(&t), [30 * 17_280; 4]);
    t.escrow.mark_sent(&number);
    assert_eq!(ttls(&t), [ninety_days; 4]);

    // A dispute keeps the referee's list alive as well.
    t.escrow.raise_dispute(&buyer, &number);
    let referees_list = |t: &Trade| t.e.as_contract(&t.id, || t.e.storage().persistent().get_ttl(&DataKey::EscrowDisputes));
    assert_eq!(referees_list(&t), ninety_days);

    // So does the referee's decision, 60 days later.
    let now = t.e.ledger().sequence();
    t.e.ledger().set_sequence_number(now + 60 * 17_280);
    assert_eq!(referees_list(&t), 30 * 17_280);
    t.escrow.decide(&number, &true);
    assert_eq!(referees_list(&t), ninety_days);
}

#[test]
fn a_dispute_that_waits_in_line_is_kept_alive_by_the_disputes_raised_after_it() {
    let t = Trade::new(7);
    raise_small_disputes(&t, 20);
    let ninety_days = 90 * 17_280;
    let front = |t: &Trade| t.e.as_contract(&t.id, || t.e.storage().persistent().get_ttl(&DataKey::EscrowDisputeLine(21)));

    // The 21st dispute waits at the front of the line, alive for 90 days.
    let waiting = raise_small_disputes(&t, 1)[0];
    assert_eq!(t.line(), [waiting]);
    assert_eq!(front(&t), ninety_days);

    // 60 days later another dispute joins the line behind it, and tops the front up.
    let now = t.e.ledger().sequence();
    t.e.ledger().set_sequence_number(now + 60 * 17_280);
    assert_eq!(front(&t), 30 * 17_280);
    raise_small_disputes(&t, 1);
    assert_eq!(front(&t), ninety_days);
    assert_eq!(t.line().len(), 2);
}

#[test]
fn a_payout_that_the_test_money_refuses_changes_nothing() {
    use soroban_sdk::testutils::IssuerFlags;
    // Test money whose issuer can freeze a wallet: the way to make a payout fail inside a test.
    let e = new_env();
    e.ledger().set_timestamp(START);
    let referee = Address::generate(&e);
    let asset = e.register_stellar_asset_contract_v2(Address::generate(&e));
    asset.issuer().set_flag(IssuerFlags::RevocableFlag);
    let money = asset.address();
    let id = e.register(Escrow, EscrowArgs::__constructor(&referee, &money, &1u32));
    e.mock_all_auths();
    let escrow = EscrowClient::new(&e, &id);
    let issuer = StellarAssetClient::new(&e, &money);
    let balances = TokenClient::new(&e, &money);
    let buyer = Address::generate(&e);
    let seller = Address::generate(&e);
    issuer.mint(&buyer, &(5 * XLM));
    issuer.mint(&seller, &1);
    let number = escrow.open_deal(&buyer, &seller, &(5 * XLM), &String::from_str(&e, "A bicycle"));
    escrow.mark_sent(&number);

    // The seller's wallet can no longer be paid. The buyer's confirmation fails, and the deal stays as it was.
    issuer.set_authorized(&seller, &false);
    assert!(escrow.try_confirm_arrived(&number).is_err());
    assert_eq!(escrow.deal(&number).state, DealState::Sent);
    assert_eq!(balances.balance(&id), 5 * XLM);

    // After the buyer's day the seller's own call fails the same way.
    e.ledger().set_timestamp(START + DAY);
    assert!(escrow.try_take_payment(&number).is_err());
    assert_eq!(escrow.deal(&number).state, DealState::Sent);

    // The way out: a dispute, and the referee gives the money back to the buyer.
    escrow.raise_dispute(&buyer, &number);
    assert!(escrow.try_decide(&number, &true).is_err());
    assert_eq!(escrow.deal(&number).state, DealState::Disputed);
    escrow.decide(&number, &false);
    assert_eq!(escrow.deal(&number).state, DealState::RefereePaidBuyer);
    assert_eq!(balances.balance(&buyer), 5 * XLM);
    assert_eq!(balances.balance(&id), 0);
}
