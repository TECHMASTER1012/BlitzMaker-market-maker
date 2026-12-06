"use strict";
const { OrderBook } = require("./orderBook");

/**
 * Exchange = order book + settlement ledger + public tape.
 *
 * Money is held in integer "milli-ticks" (1 tick = 1000 milli) so that
 * fractional per-lot fees stay exact. Every fill moves cash and inventory
 * between exactly two accounts, and fees move cash to the exchange account,
 * so two conservation laws hold at all times (checked in tests):
 *     sum(cash over all accounts incl. exchange) == 0
 *     sum(inventory over all accounts)           == 0
 */
const MILLI = 1000;
const EXCHANGE = "__exchange__";

class Exchange {
  constructor({ takerFeeMilli = 200, makerRebateMilli = 100, tickValueRupees = 0.5 } = {}) {
    if (makerRebateMilli > takerFeeMilli) throw new RangeError("rebate > fee would let the venue leak money");
    this.book = new OrderBook();
    this.takerFeeMilli = takerFeeMilli;
    this.makerRebateMilli = makerRebateMilli;
    this.tickValueRupees = tickValueRupees;
    this.accounts = new Map();
    this.tape = []; // trades in the current step
    this.lastTradePrice = null;
    this.step = 0;
    this.msgCount = new Map(); // owner -> messages this step
    this.listeners = [];
    this._account(EXCHANGE);
  }

  _account(owner) {
    let a = this.accounts.get(owner);
    if (!a) {
      a = { cash: 0, inventory: 0, volume: 0, fills: [], fees: 0 };
      this.accounts.set(owner, a);
    }
    return a;
  }

  onFill(fn) {
    this.listeners.push(fn);
  }

  beginStep(step) {
    this.step = step;
    this.tape = [];
    this.msgCount.clear();
  }

  _countMsg(owner) {
    this.msgCount.set(owner, (this.msgCount.get(owner) || 0) + 1);
  }

  submit(owner, { side, price, qty, tif }) {
    this._countMsg(owner);
    this._account(owner);
    const res = this.book.submit({ owner, side, price, qty, tif });
    for (const f of res.fills) this._settle(f);
    return res;
  }

  cancel(owner, id) {
    this._countMsg(owner);
    return this.book.cancel(id, owner);
  }

  cancelAll(owner) {
    this._countMsg(owner);
    return this.book.cancelAllFor(owner);
  }

  _settle(f) {
    const buyer = f.aggressor === "buy" ? f.takerOwner : f.makerOwner;
    const seller = f.aggressor === "buy" ? f.makerOwner : f.takerOwner;
    const notional = f.price * f.qty * MILLI;
    const b = this._account(buyer);
    const s = this._account(seller);
    const ex = this._account(EXCHANGE);
    b.cash -= notional;
    b.inventory += f.qty;
    s.cash += notional;
    s.inventory -= f.qty;

    const taker = this._account(f.takerOwner);
    const maker = this._account(f.makerOwner);
    const fee = this.takerFeeMilli * f.qty;
    const rebate = this.makerRebateMilli * f.qty;
    taker.cash -= fee;
    taker.fees += fee;
    maker.cash += rebate;
    maker.fees -= rebate;
    ex.cash += fee - rebate;

    b.volume += f.qty;
    s.volume += f.qty;
    const trade = { ...f, step: this.step };
    this.tape.push(trade);
    this.lastTradePrice = f.price;
    for (const fn of this.listeners) fn(trade);
  }

  snapshot(levels = 5) {
    const d = this.book.depth(levels);
    return {
      step: this.step,
      bids: d.bids,
      asks: d.asks,
      lastTradePrice: this.lastTradePrice,
      trades: this.tape.slice(),
    };
  }

  position(owner) {
    const a = this._account(owner);
    return { cash: a.cash, inventory: a.inventory, volume: a.volume, fees: a.fees };
  }

  /** Mark-to-market equity in ticks, valuing inventory at `markPrice` ticks. */
  equityTicks(owner, markPrice) {
    const a = this._account(owner);
    return a.cash / MILLI + a.inventory * markPrice;
  }

  totals() {
    let cash = 0;
    let inv = 0;
    for (const a of this.accounts.values()) {
      cash += a.cash;
      inv += a.inventory;
    }
    return { cash, inventory: inv };
  }
}

module.exports = { Exchange, MILLI, EXCHANGE };
