//! Escrow: a buyer's payment waits in this contract until the deal ends.
//!
//! A buyer opens a deal with a seller: the amount of test money moves from the
//! buyer into this contract and stays there. From then on the money can leave
//! in exactly five ways, each one to the seller or back to the buyer, always
//! the whole amount:
//!
//! - the buyer confirms that the goods arrived: the seller is paid;
//! - the seller gives the money back: the buyer has it again;
//! - the seller marked the goods as sent and the buyer neither confirmed nor
//!   raised a dispute in the days given at publish: the seller takes the payment;
//! - the buyer or the seller raises a dispute, and the referee pays the seller;
//! - or, after a dispute, the referee gives the money back to the buyer.
//!
//! So each side can end a deal in the other's favour at any time, and a dispute
//! hands the decision to the referee: from then on only the referee's signature
//! moves the money. The referee is one wallet for the whole contract, given at
//! publish, and takes no part in any deal as buyer or seller.
//!
//! Each wallet has two lists of its deals, one as buyer and one as seller, at
//! most 20 in each: whoever names a wallet as a seller can never fill the list
//! it buys with. A full list lets its oldest ended deal go to make room; a list
//! of 20 deals that are all still open takes no new one.
//!
//! The referee has one list of 20, for the disputes. A dispute is never refused
//! for want of room there: while the list is full of undecided disputes, a new
//! one waits in a line and takes the next free place, in the order the disputes
//! were raised. The deal is in dispute from the moment it is raised.
//!
//! Nobody can change these rules after the contract is published: it has no
//! owner, no pause and no upgrade.
#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env, String, Vec};

#[cfg(test)]
mod test;

/// The fewest and the most days a buyer may be given to confirm.
pub const LEAST_DAYS_TO_CONFIRM: u32 = 1;
pub const MOST_DAYS_TO_CONFIRM: u32 = 30;
/// The longest description of a deal, in bytes (a letter such as "ş" is two).
pub const MOST_DESCRIPTION_BYTES: u32 = 120;
/// The most deals one list holds: a wallet's deals as buyer, its deals as seller, the referee's disputes.
pub const MOST_DEALS_IN_A_LIST: u32 = 20;

const SECONDS_IN_A_DAY: u64 = 86_400;
/// One day of ledgers, at about five seconds each.
const DAY_IN_LEDGERS: u32 = 17_280;
/// How long a record stays alive after a write: 90 days, three times the longest wait.
const KEEP_ALIVE: u32 = 90 * DAY_IN_LEDGERS;
/// A write tops a record up once it has less than 89 days left.
const KEEP_ALIVE_BELOW: u32 = KEEP_ALIVE - DAY_IN_LEDGERS;

/// Every refusal this contract makes, numbered from 900 so that none reads as
/// the test money's (1 to 15).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The days to confirm given at publish are not from 1 to 30.
    DaysOutOfRange = 900,
    /// A deal for zero test money or less.
    AmountNotPositive = 901,
    /// The description is empty or longer than 120 bytes.
    DescriptionOutOfRange = 902,
    /// The buyer and the seller are the same wallet.
    SameWallet = 903,
    /// The referee cannot be the buyer or the seller of a deal.
    RefereeTakesNoPart = 904,
    /// The buyer has less test money than the deal's amount.
    NotEnoughTestMoney = 905,
    /// The buyer already buys in 20 deals that are all still open.
    BuyerListFull = 906,
    /// The seller already sells in 20 deals that are all still open.
    SellerListFull = 907,
    /// No deal has this number.
    NoSuchDeal = 908,
    /// The deal has ended: its money was paid or given back.
    DealEnded = 909,
    /// The deal is in dispute: only the referee decides now.
    InDispute = 910,
    /// The seller already marked the goods as sent.
    AlreadySent = 911,
    /// The seller has not marked the goods as sent, so no wait has started.
    NotSentYet = 912,
    /// The buyer's days to confirm have not passed yet.
    TooEarly = 913,
    /// The wallet is neither the buyer nor the seller of this deal.
    NotPartOfDeal = 914,
    /// The deal is not in dispute, so the referee has nothing to decide.
    NotInDispute = 915,
    /// The referee given at publish is the test money's contract, not a wallet.
    RefereeIsMoneyContract = 916,
}

// Each key carries the app's own word, so none is one of OpenZeppelin's.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    EscrowReferee,
    EscrowMoney,
    EscrowDaysToConfirm,
    EscrowDealsOpened,
    /// How many disputes were raised so far, and how many of them have left the line for the referee's list.
    EscrowDisputesRaised,
    EscrowDisputesSeated,
    EscrowDeal(u32),
    /// A wallet's deals as buyer, and its deals as seller: two lists of deal numbers.
    EscrowBuying(Address),
    EscrowSelling(Address),
    /// The referee's list: the numbers of the deals in dispute.
    EscrowDisputes,
    /// The line of disputes that wait for a place in the referee's list: the place in the line, then the deal's number.
    EscrowDisputeLine(u32),
}

/// Where a deal stands. The first three are open: the money is in the
/// contract. The last five say how the deal ended and who has the money.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum DealState {
    /// The money waits; the seller has not marked the goods as sent.
    Waiting = 0,
    /// The seller marked the goods as sent; the buyer's days to confirm run.
    Sent = 1,
    /// A dispute was raised; only the referee decides.
    Disputed = 2,
    /// The buyer confirmed that the goods arrived: the seller was paid.
    Confirmed = 3,
    /// The buyer's days passed with no answer: the seller took the payment.
    TimePassed = 4,
    /// The seller gave the money back to the buyer.
    GivenBack = 5,
    /// The referee decided the dispute for the seller: the seller was paid.
    RefereePaidSeller = 6,
    /// The referee decided the dispute for the buyer: the buyer has the money again.
    RefereePaidBuyer = 7,
}

impl DealState {
    /// Whether the money has left the contract: nothing more can happen to the deal.
    fn has_ended(self) -> bool {
        !matches!(self, DealState::Waiting | DealState::Sent | DealState::Disputed)
    }
}

/// One deal, as the contract keeps it and as a page reads it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deal {
    /// The deal's number: 1 for the first deal, then 2, 3 and so on.
    pub number: u32,
    pub buyer: Address,
    pub seller: Address,
    /// The test money held for this deal, in its smallest units.
    pub amount: i128,
    /// The buyer's short description of what is traded.
    pub description: String,
    pub state: DealState,
    /// When the buyer opened the deal, in seconds (the network's own clock).
    pub opened_at: u64,
    /// From when the seller may take the payment, in seconds; 0 until the goods are marked as sent.
    pub wait_ends_at: u64,
}

/// The values the contract was published with, and how many deals it has seen.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rules {
    pub referee: Address,
    pub money_contract: Address,
    pub days_to_confirm: u32,
    pub deals_opened: u32,
}

#[contract]
pub struct Escrow;

#[contractimpl]
impl Escrow {
    /// Runs once, when the contract is published: checks and stores the referee's wallet, the test money's contract and the buyer's days to confirm (1 to 30). The referee is never the test money's contract itself.
    pub fn __constructor(e: &Env, referee: Address, money_contract: Address, days_to_confirm: u32) {
        if !(LEAST_DAYS_TO_CONFIRM..=MOST_DAYS_TO_CONFIRM).contains(&days_to_confirm) {
            panic_with_error!(e, Error::DaysOutOfRange);
        }
        // The same address in both values is a paste mistake: nobody could ever decide a dispute.
        if referee == money_contract {
            panic_with_error!(e, Error::RefereeIsMoneyContract);
        }
        e.storage().instance().set(&DataKey::EscrowReferee, &referee);
        e.storage().instance().set(&DataKey::EscrowMoney, &money_contract);
        e.storage().instance().set(&DataKey::EscrowDaysToConfirm, &days_to_confirm);
        keep_contract_alive(e);
    }

    /// The buyer only, signing this call: opens a deal with `seller` and moves `amount` of test money from the buyer into this contract. Answers the new deal's number.
    pub fn open_deal(e: &Env, buyer: Address, seller: Address, amount: i128, description: String) -> Result<u32, Error> {
        buyer.require_auth();
        if amount <= 0 {
            return Err(Error::AmountNotPositive);
        }
        if description.is_empty() || description.len() > MOST_DESCRIPTION_BYTES {
            return Err(Error::DescriptionOutOfRange);
        }
        if buyer == seller {
            return Err(Error::SameWallet);
        }
        let referee = referee(e);
        if buyer == referee || seller == referee {
            return Err(Error::RefereeTakesNoPart);
        }
        let money = token::TokenClient::new(e, &money(e));
        if money.balance(&buyer) < amount {
            return Err(Error::NotEnoughTestMoney);
        }

        let number = deals_opened(e) + 1;
        if !add_to_list(e, &DataKey::EscrowBuying(buyer.clone()), number) {
            return Err(Error::BuyerListFull);
        }
        if !add_to_list(e, &DataKey::EscrowSelling(seller.clone()), number) {
            return Err(Error::SellerListFull);
        }
        e.storage().instance().set(&DataKey::EscrowDealsOpened, &number);
        let deal = Deal {
            number,
            buyer: buyer.clone(),
            seller,
            amount,
            description,
            state: DealState::Waiting,
            opened_at: e.ledger().timestamp(),
            wait_ends_at: 0,
        };
        save(e, &deal);
        money.transfer(&buyer, &e.current_contract_address(), &amount);
        Ok(number)
    }

    /// The seller of deal `number` only: marks the goods as sent. The buyer's days to confirm start now.
    pub fn mark_sent(e: &Env, number: u32) -> Result<(), Error> {
        let mut deal = undisputed(e, number)?;
        deal.seller.require_auth();
        if deal.state == DealState::Sent {
            return Err(Error::AlreadySent);
        }
        deal.state = DealState::Sent;
        deal.wait_ends_at = e.ledger().timestamp() + days_to_confirm(e) as u64 * SECONDS_IN_A_DAY;
        save(e, &deal);
        Ok(())
    }

    /// The buyer of deal `number` only: confirms that the goods arrived, and the seller is paid. Open to the buyer until the deal ends or a dispute starts.
    pub fn confirm_arrived(e: &Env, number: u32) -> Result<(), Error> {
        let deal = undisputed(e, number)?;
        deal.buyer.require_auth();
        end_deal(e, deal, DealState::Confirmed, TO_SELLER);
        Ok(())
    }

    /// The seller of deal `number` only: gives the money back to the buyer. Open to the seller until the deal ends or a dispute starts.
    pub fn give_back(e: &Env, number: u32) -> Result<(), Error> {
        let deal = undisputed(e, number)?;
        deal.seller.require_auth();
        end_deal(e, deal, DealState::GivenBack, TO_BUYER);
        Ok(())
    }

    /// The seller of deal `number` only: takes the payment, once the goods were marked as sent and the buyer's days to confirm passed with no confirmation and no dispute.
    pub fn take_payment(e: &Env, number: u32) -> Result<(), Error> {
        let deal = undisputed(e, number)?;
        deal.seller.require_auth();
        if deal.state != DealState::Sent {
            return Err(Error::NotSentYet);
        }
        if e.ledger().timestamp() < deal.wait_ends_at {
            return Err(Error::TooEarly);
        }
        end_deal(e, deal, DealState::TimePassed, TO_SELLER);
        Ok(())
    }

    /// The buyer or the seller of deal `number`, named in `who` and signing this call: raises a dispute. From then on only the referee decides. Other wallets' disputes never stand in the way: the dispute waits in a line when the referee's list is full.
    pub fn raise_dispute(e: &Env, who: Address, number: u32) -> Result<(), Error> {
        let mut deal = undisputed(e, number)?;
        if who != deal.buyer && who != deal.seller {
            return Err(Error::NotPartOfDeal);
        }
        who.require_auth();
        deal.state = DealState::Disputed;
        save(e, &deal);
        join_dispute_line(e, number);
        seat_next_dispute(e);
        Ok(())
    }

    /// The referee only: decides the dispute of deal `number`. With `pay_seller` true the seller is paid; with false the buyer gets the money back.
    pub fn decide(e: &Env, number: u32, pay_seller: bool) -> Result<(), Error> {
        let deal = load(e, number)?;
        referee(e).require_auth();
        if deal.state.has_ended() {
            return Err(Error::DealEnded);
        }
        if deal.state != DealState::Disputed {
            return Err(Error::NotInDispute);
        }
        if pay_seller {
            end_deal(e, deal, DealState::RefereePaidSeller, TO_SELLER);
        } else {
            end_deal(e, deal, DealState::RefereePaidBuyer, TO_BUYER);
        }
        // The referee's list is there: the first dispute ever raised went straight into it.
        keep_alive(e, &DataKey::EscrowDisputes);
        seat_next_dispute(e);
        Ok(())
    }

    /// Anyone: deal `number` as it stands now.
    pub fn deal(e: &Env, number: u32) -> Result<Deal, Error> {
        load(e, number)
    }

    /// Anyone: the deals in `wallet`'s lists, at most 20 from each list: its deals as buyer, then its deals as seller, each oldest first. For the referee: the disputes, in the order they were raised.
    pub fn deals_of(e: &Env, wallet: Address) -> Vec<Deal> {
        let mut numbers = list(e, &DataKey::EscrowBuying(wallet.clone()));
        numbers.append(&list(e, &DataKey::EscrowSelling(wallet.clone())));
        if wallet == referee(e) {
            numbers.append(&list(e, &DataKey::EscrowDisputes));
        }
        let mut deals = Vec::new(e);
        for number in numbers.iter() {
            if let Ok(deal) = load(e, number) {
                deals.push_back(deal);
            }
        }
        deals
    }

    /// Anyone: the referee's wallet, the test money's contract, the buyer's days to confirm and how many deals were opened so far.
    pub fn rules(e: &Env) -> Rules {
        Rules {
            referee: referee(e),
            money_contract: money(e),
            days_to_confirm: days_to_confirm(e),
            deals_opened: deals_opened(e),
        }
    }
}

/// Who a deal's money goes to when it ends.
const TO_SELLER: bool = true;
const TO_BUYER: bool = false;

fn referee(e: &Env) -> Address {
    e.storage().instance().get(&DataKey::EscrowReferee).unwrap()
}

fn money(e: &Env) -> Address {
    e.storage().instance().get(&DataKey::EscrowMoney).unwrap()
}

fn days_to_confirm(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::EscrowDaysToConfirm).unwrap()
}

fn deals_opened(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::EscrowDealsOpened).unwrap_or(0)
}

/// Deal `number`, or `NoSuchDeal`.
fn load(e: &Env, number: u32) -> Result<Deal, Error> {
    e.storage().persistent().get(&DataKey::EscrowDeal(number)).ok_or(Error::NoSuchDeal)
}

/// Deal `number` while its buyer and its seller can still act on it: not ended and not in dispute.
fn undisputed(e: &Env, number: u32) -> Result<Deal, Error> {
    let deal = load(e, number)?;
    if deal.state.has_ended() {
        return Err(Error::DealEnded);
    }
    if deal.state == DealState::Disputed {
        return Err(Error::InDispute);
    }
    Ok(deal)
}

/// Writes the deal and keeps it alive, with the buyer's and the seller's lists that hold it and the contract's own record.
fn save(e: &Env, deal: &Deal) {
    let key = DataKey::EscrowDeal(deal.number);
    e.storage().persistent().set(&key, deal);
    keep_alive(e, &key);
    keep_alive(e, &DataKey::EscrowBuying(deal.buyer.clone()));
    keep_alive(e, &DataKey::EscrowSelling(deal.seller.clone()));
    keep_contract_alive(e);
}

/// Ends the deal as `state` and pays its whole amount out of the contract: to the seller, or back to the buyer.
fn end_deal(e: &Env, mut deal: Deal, state: DealState, to_seller: bool) {
    deal.state = state;
    save(e, &deal);
    let receiver = if to_seller { &deal.seller } else { &deal.buyer };
    token::TokenClient::new(e, &money(e)).transfer(&e.current_contract_address(), receiver, &deal.amount);
}

/// The deal numbers in the list kept under `key`, oldest first.
fn list(e: &Env, key: &DataKey) -> Vec<u32> {
    e.storage().persistent().get(key).unwrap_or_else(|| Vec::new(e))
}

/// Adds deal `number` to the list kept under `key` and answers true. A full list first lets its oldest ended deal go; with 20 deals that are all still open it takes nothing and answers false.
fn add_to_list(e: &Env, key: &DataKey, number: u32) -> bool {
    let mut numbers = list(e, key);
    if numbers.len() >= MOST_DEALS_IN_A_LIST {
        let oldest_ended = numbers.iter().position(|listed| load(e, listed).is_ok_and(|deal| deal.state.has_ended()));
        match oldest_ended {
            Some(place) => numbers.remove_unchecked(place as u32),
            None => return false,
        }
    }
    numbers.push_back(number);
    e.storage().persistent().set(key, &numbers);
    keep_alive(e, key);
    true
}

fn disputes_raised(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::EscrowDisputesRaised).unwrap_or(0)
}

fn disputes_seated(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::EscrowDisputesSeated).unwrap_or(0)
}

/// Writes deal `number` at the end of the line of disputes that wait for a place in the referee's list.
fn join_dispute_line(e: &Env, number: u32) {
    let place = disputes_raised(e) + 1;
    let key = DataKey::EscrowDisputeLine(place);
    e.storage().persistent().set(&key, &number);
    keep_alive(e, &key);
    e.storage().instance().set(&DataKey::EscrowDisputesRaised, &place);
}

/// Moves the dispute at the front of the line into the referee's list, when the list has room for it. One dispute for each call, so a call's work stays small: every raised dispute and every decision calls it once.
fn seat_next_dispute(e: &Env) {
    let seated = disputes_seated(e);
    if seated == disputes_raised(e) {
        return;
    }
    let front = DataKey::EscrowDisputeLine(seated + 1);
    let number: u32 = e.storage().persistent().get(&front).unwrap();
    if add_to_list(e, &DataKey::EscrowDisputes, number) {
        e.storage().persistent().remove(&front);
        e.storage().instance().set(&DataKey::EscrowDisputesSeated, &(seated + 1));
    } else {
        // It waits on: kept alive, so that it is still there when the referee decides.
        keep_alive(e, &front);
    }
}

fn keep_alive(e: &Env, key: &DataKey) {
    e.storage().persistent().extend_ttl(key, KEEP_ALIVE_BELOW, KEEP_ALIVE);
}

fn keep_contract_alive(e: &Env) {
    e.storage().instance().extend_ttl(KEEP_ALIVE_BELOW, KEEP_ALIVE);
}
