// Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../api/_profitcircle-core.js");
const P = require("../js/profitcircle.js");

const DAY = 86400;
const T0 = Date.UTC(2024, 3, 22) / 1000; // a Monday, right after the Apr 2024 halving
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));
const iso = (sec) => new Date(sec * 1000).toISOString().replace(".000Z", ".000000000Z");

function cmRows(prices, { start = T0, sply = 100, mvrv = 1 } = {}) {
  return prices.map((p, i) => ({
    asset: "btc",
    time: iso(start + i * DAY),
    PriceUSD: String(p),
    CapMrktCurUSD: String(p * sply),
    SplyCur: String(sply),
    CapMVRVCur: String(typeof mvrv === "function" ? mvrv(i) : mvrv),
  }));
}
function mkWeek(t, open, high, low, closeP) {
  return { t, open, high, low, close: closeP, n: 7 };
}

// ---------------------------------------------------------------- core: candles & averages
test("weekly candles start Monday UTC; open is the prior week's close and stays inside the range", () => {
  const prices = [100, 110, 120, 90, 95, 105, 115, 130, 125, 128, 140, 150, 160, 170, 180];
  const rows = prices.map((p, i) => ({ t: T0 + i * DAY, p }));
  const w = C.weeklyCandles(rows);
  assert.equal(w.length, 3);
  assert.equal(w[0].t, T0); // 2024-04-22 is a Monday
  assert.equal(w[0].open, 100); // first week opens at its first close
  assert.equal(w[0].close, 115);
  assert.equal(w[0].high, 120);
  assert.equal(w[0].low, 90);
  assert.equal(w[1].open, 115); // prior week close
  assert.equal(w[1].close, 170);
  assert.equal(w[1].high, 170); // open is inside the high/low range
  assert.equal(w[2].t, T0 + 14 * DAY);
  assert.equal(w[2].open, 170);
  assert.equal(w[2].close, 180);
});

test("weekly candle range includes the open even when all closes are below it", () => {
  const rows = [];
  for (let i = 0; i < 14; i++) rows.push({ t: T0 + i * DAY, p: 100 - i });
  const w = C.weeklyCandles(rows);
  assert.equal(w[1].open, w[0].close);
  assert.ok(w[1].high >= w[1].open);
  assert.ok(w[1].low <= w[1].open);
});

test("quarterly candles group by calendar quarter", () => {
  // Jan 1 -> Mar 31 is one quarter; Apr 1 starts the next
  const start = Date.UTC(2025, 0, 1) / 1000;
  const rows = [];
  for (let i = 0; i < 120; i++) rows.push({ t: start + i * DAY, p: 100 + i });
  const q = C.quarterlyCandles(rows);
  assert.equal(q[0].t, Date.UTC(2025, 0, 1) / 1000);
  assert.equal(q[1].t, Date.UTC(2025, 3, 1) / 1000);
  assert.equal(q[0].open, 100);
  assert.equal(q[0].close, 189); // day 90 = Mar 31 (index 89)
  assert.equal(q[1].open, 189);
  assert.equal(q[1].close, 219);
});

test("crossStats finds the last up/down crosses and current side", () => {
  const candles = [1, 2, 3, 2, 1, 2, 4].map((c) => ({ t: c, close: c }));
  const avg = [1.5, 1.5, 2.5, 2.5, 2.5, 2.5, 3];
  const r = C.crossStats(candles, avg);
  assert.equal(r.above, true);
  assert.equal(r.lastUp.price, 4);
  assert.equal(r.lastUp.weeksAgo, 0);
  assert.equal(r.lastDown.price, 2);
  assert.equal(r.lastDown.weeksAgo, 3);
  assert.equal(r.weeksAbove, 1);
});

// ---------------------------------------------------------------- core: log regression
test("log regression recovers the exact power curve when residuals are zero", () => {
  const a = 2.4, b = -16;
  const rows = [];
  for (let i = 0; i < 600; i++) {
    const t = C.GENESIS + (400 + i) * DAY;
    rows.push({ t, p: Math.pow(10, a * Math.log((t - C.GENESIS) / DAY) + b) });
  }
  const reg = C.logRegressionFit(rows.map((r) => r.t), rows.map((r) => r.p));
  assert.ok(close(reg.a, a, 1e-9));
  assert.ok(close(reg.b, b, 1e-9));
  assert.ok(reg.sigma < 1e-9);
  const lastT = rows[rows.length - 1].t;
  assert.ok(close(C.logLevelAt(reg, lastT, 0), Math.pow(10, a * Math.log((lastT - C.GENESIS) / DAY) + b), 1e-9));
});

test("log regression band offsets and z-score are consistent", () => {
  const a = 2.4, b = -16, sigma = 0.3;
  const reg = { a, b, epoch: C.GENESIS, sigma };
  const t = C.GENESIS + 5000 * DAY;
  const fit = C.logLevelAt(reg, t, 0);
  const lo = C.logLevelAt(reg, t, C.LOG_RESET_LOW_Z);
  const hi = C.logLevelAt(reg, t, C.LOG_RESET_HIGH_Z);
  assert.ok(close(Math.log10(hi / fit) / sigma, C.LOG_RESET_HIGH_Z, 1e-9));
  assert.ok(close(Math.log10(lo / fit) / sigma, C.LOG_RESET_LOW_Z, 1e-9));
  assert.ok(lo < hi);
  assert.ok(close(C.logZAt(reg, t, lo), C.LOG_RESET_LOW_Z, 1e-9));
});

// ---------------------------------------------------------------- core: lowest weekly open
test("lowest weekly open uses the current cycle only and detects a fresh low that holds", () => {
  const start = C.HALVINGS[3].t; // 2024-04-20
  const weekly = [];
  const N = 140;
  for (let k = 0; k < N - 2; k++) {
    const open = 100 - k * 0.3;
    weekly.push(mkWeek(start + k * 7 * DAY, open, open + 2, open - 2, open - 0.1));
  }
  // the last completed week prints a new cycle-low open; the current week is in progress
  const tFresh = start + (N - 2) * 7 * DAY;
  weekly.push(mkWeek(tFresh, 40, 48, 39, 48));
  const tNow = start + (N - 1) * 7 * DAY;
  weekly.push(mkWeek(tNow, 48, 49, 45, 47));
  const nowT = tNow + 3 * DAY;
  const r = C.lowOpenModel(weekly, nowT, 47);
  assert.equal(r.current.minOpen, 40);
  assert.equal(r.current.freshLow, true);
  assert.equal(r.current.holding, true);
  assert.equal(r.current.conditionMet, true);
  assert.equal(r.current.weekInProgress, true);
  assert.equal(r.current.weeksSinceMin, 1);

  // price falling below the low open breaks the holding condition
  const r2 = C.lowOpenModel(weekly, nowT, 39);
  assert.equal(r2.current.holding, false);
  assert.equal(r2.current.conditionMet, false);
});

test("an earlier cycle's much lower weekly open does not mark a fresh low", () => {
  const h = C.HALVINGS;
  const weekly = [];
  // 2016 cycle had a $571 open; current cycle opens are higher
  weekly.push(mkWeek(h[1].t, 571, 600, 500, 580));
  for (let k = 0; k < 12; k++) {
    const open = 50000 + k * 100;
    weekly.push(mkWeek(h[3].t + k * 7 * DAY, open, open + 500, open - 500, open + 100));
  }
  const nowT = h[3].t + 12 * 7 * DAY + 2 * DAY;
  const r = C.lowOpenModel(weekly, nowT, 51100);
  assert.equal(r.current.name, "2024/04");
  assert.equal(r.current.freshLow, false);
});

// ---------------------------------------------------------------- core: halving clock
test("halving clock reports day count, ATH offset and next windows", () => {
  const rows = [
    { t: Date.parse("2024-04-20T00:00:00Z") / 1000, p: 65000 },
    { t: Date.parse("2025-10-06T00:00:00Z") / 1000, p: 124820 },
    { t: Date.parse("2026-12-19T00:00:00Z") / 1000, p: 47070 },
  ];
  const h = C.halvingClock(rows[2].t, rows);
  assert.equal(h.current.year, 2024);
  assert.equal(h.current.daysSince, 973);
  assert.equal(h.ath.price, 124820);
  assert.equal(h.ath.daysFromHalving, 534); // matches the 525-547 post-halving peak window
  assert.equal(h.ath.daysAgo, 439);
  assert.equal(h.next.date, "2028-04-12");
  assert.equal(h.next.daysTo, 480);
  assert.equal(h.next.reclaimBefore.date, "2028-02-29");
  assert.deepEqual(h.next.reclaimTraditional, { from: "2028-07-12", to: "2028-11-02" });
  assert.deepEqual(h.next.peakWindow, { from: "2029-09-19", to: "2029-10-11" });
  assert.equal(h.history.length, 4);
  assert.equal(h.athReached, true);
});

// ---------------------------------------------------------------- core: parsing
test("parseYahooChart, parseFredCsv and parseBinanceKlines read daily closes", () => {
  const y = C.parseYahooChart({
    chart: {
      result: [{
        timestamp: [1700000000, 1700086400],
        indicators: { quote: [{ close: [10.5, null] }] },
      }],
    },
  });
  assert.equal(y.length, 1);
  assert.equal(y[0].v, 10.5);
  assert.equal(y[0].t, Math.floor(1700000000 / DAY) * DAY);

  const f = C.parseFredCsv("DATE,DGS10\n2026-12-17,4.90\n2026-12-18,4.98\n.\n");
  assert.equal(f.length, 2);
  assert.equal(f[1].v, 4.98);
  assert.equal(new Date(f[1].t * 1000).toISOString().slice(0, 10), "2026-12-18");

  const k = C.parseBinanceKlines([[1796601600000, "1", "2", "0.5", "1.5", "100"]]);
  assert.equal(k[0].close, 1.5);
  assert.equal(k[0].high, 2);
  assert.equal(k[0].t, 1796601600);
});

test("seriesStats computes 7d / 30d changes and 52w range", () => {
  const series = [];
  for (let i = 0; i < 60; i++) series.push({ t: T0 + i * DAY, v: 100 + i });
  const s = C.seriesStats(series);
  const last = 159;
  assert.equal(s.last, last);
  assert.ok(close(s.c7d, last / (100 + 52) - 1));
  assert.ok(close(s.c30d, last / (100 + 29) - 1));
  assert.equal(s.high52w, last);
  assert.equal(s.low52w, 100);
});

test("altBtcStats measures alt/BTC change and counts capitulation", () => {
  const btc = [];
  const alt = [];
  for (let i = 0; i < 31; i++) {
    btc.push({ t: T0 + i * DAY, close: 100 });
    // alt loses 1% per day: ratio falls ~7% over 7d and ~26% over 30d
    alt.push({ t: T0 + i * DAY, close: 100 * Math.pow(0.99, i) });
  }
  const r = C.altBtcStats({ ETH: alt }, btc);
  assert.equal(r.n, 1);
  assert.equal(r.items[0].r7d < -0.05, true);
  assert.equal(r.items[0].r30d < -0.2, true);
  assert.equal(r.capCount, 0); // 7d fall is ~6.8%, below the 10% capitulation bar
});

// ---------------------------------------------------------------- core: buildProfile end-to-end
test("buildProfile assembles the cycle models from Coin Metrics rows", () => {
  // enough daily rows for 50W (350d) but not 350W (2450d): 420 days
  const n = 420;
  const prices = [];
  for (let i = 0; i < n; i++) prices.push(100 + i * 0.5);
  const rows = cmRows(prices, { mvrv: (i) => (i === n - 1 ? 0.9 : 1.2) });
  const p = C.buildProfile(rows, { series: {}, altKlines: {}, btcKlines: null });
  assert.equal(p.asset, "btc");
  assert.equal(p.price.value, prices[n - 1]);
  assert.equal(p.price.t, T0 + (n - 1) * DAY);
  assert.ok(Number.isFinite(p.mvrvZ.value));
  assert.equal(p.sma350w.value, null); // 420 days is not enough for 350 weekly closes
  assert.ok(p.sma50w.value > 0);
  assert.ok(p.logreg && p.logreg.now);
  assert.ok(p.quarter.quarters.length >= 4);
  assert.ok(p.weekly.t.length >= 60);
  assert.ok(p.cross.dxy === null && p.missing.dxy);
  assert.ok(p.mvrvZHistory.t.length >= 2);
});

// ---------------------------------------------------------------- client reads
const baseProfile = () => ({
  price: { value: 47070, t: Date.parse("2026-12-19T00:00:00Z") / 1000 },
  mvrvZ: { value: -0.09 },
  sma50w: { value: 71301, cross: { above: false, lastUp: { t: 0, price: 81000, weeksAgo: 14 }, lastDown: { t: 0, price: 75000, weeksAgo: 7 } } },
  sma350w: { value: 52319, cross: { above: false } },
  logreg: { resetLowZ: -2, resetHighZ: -1.8, now: { fit: 147530, resetHigh: 42259, resetLow: 36778, z: -1.64 } },
  quarter: { current: { label: "2026 Q4", open: 83580, close: 47070, ret: -0.437, current: true }, redRun: 1 },
  lowOpen: { current: { minOpen: 46335, week: Date.parse("2026-12-07T00:00:00Z") / 1000, holding: true, conditionMet: true, freshLow: true } },
  halving: {
    current: { year: 2024, daysSince: 973 },
    next: { date: "2028-04-12", daysTo: 480 },
    ath: { price: 124820, date: "2025-10-06", daysAgo: 439, daysFromHalving: 534 },
  },
  cross: {
    dxy: { last: 106.29, c30d: 0.023 },
    spx: { last: 7301.3, c30d: -0.003 },
    btcspx: { last: 6.26, c30d: -0.271 },
    teny: { last: 4.979, delta30: -0.00087 },
    silver: { last: 42.9, c30d: 0.035, delta30: 0.0001 },
    btcsilver: { last: 1095, c30d: -0.246 },
    btcgbp: { last: 36109, c30d: -0.197 },
    dominance: 53.18,
    alts: { items: [], avg7d: 0.061, avg30d: 0.153, capCount: 0, n: 12 },
  },
});

test("reads: every model returns null on an empty profile instead of throwing", () => {
  for (const k of Object.keys(P.META)) assert.equal(P.read(k, {}), null, k);
});

test("MVRV Z bottoming zone, 350W value and log reset band drive the same rule both ways", () => {
  const p = baseProfile();
  assert.equal(P.read("mvrvZ", p).tone, "bull");
  assert.equal(P.read("mvrvZ", p).score, 1);
  assert.equal(P.read("ma350w", p).tone, "bull");
  assert.equal(P.read("ma350w", p).score, 1);
  const lr = P.read("logreg", p);
  assert.equal(lr.tone, "bull");
  assert.equal(lr.score, 0.6);
  assert.match(lr.text, /reset band is \$36,778–\$42,259/);

  // flip to overheated price and valuation: the same rules turn bearish
  const hot = baseProfile();
  hot.price.value = 400000;
  hot.mvrvZ.value = 8;
  hot.sma350w.value = 100000;
  hot.logreg.now.z = 2.5;
  assert.equal(P.read("mvrvZ", hot).tone, "bear");
  assert.equal(P.read("mvrvZ", hot).score, -1);
  assert.equal(P.read("ma350w", hot).tone, "bear");
  assert.equal(P.read("logreg", hot).tone, "bear");
  assert.equal(P.read("logreg", hot).score, -1);
});

test("log reset zone is recognised exactly between -2 and -1.8 sigma", () => {
  const p = baseProfile();
  p.logreg.now.z = -1.9;
  const r = P.read("logreg", p);
  assert.equal(r.zone, "In the reset zone");
  assert.equal(r.score, 1);
  p.logreg.now.z = -2.1;
  assert.equal(P.read("logreg", p).zone, "Below the reset band");
});

test("50W reclaim after a fresh cross scores higher than being above it long-term", () => {
  const p = baseProfile();
  p.price.value = 80000;
  p.sma50w.value = 70000;
  p.sma50w.cross = { above: true, lastUp: { price: 70000, weeksAgo: 3 } };
  const fresh = P.read("sma50w", p);
  assert.equal(fresh.zone, "Just reclaimed");
  assert.equal(fresh.score, 0.8);
  p.sma50w.cross.lastUp.weeksAgo = 60;
  assert.equal(P.read("sma50w", p).zone, "Above the 50W MA");
  assert.equal(P.read("sma50w", p).score, 0.5);
});

test("quarterly, low weekly open and halving reads", () => {
  const p = baseProfile();
  assert.equal(P.read("quarterly", p).tone, "bear");
  p.quarter.current.ret = 0.05;
  assert.equal(P.read("quarterly", p).tone, "bull");
  assert.equal(P.read("lowopen", p).zone, "New cycle-low weekly open");
  p.lowOpen.current.freshLow = false;
  p.lowOpen.current.holding = false;
  assert.equal(P.read("lowopen", p).tone, "bear");
  const h = P.read("halving", p);
  assert.match(h.text, /Day 973/);
  assert.match(h.text, /day 534/);
  assert.match(h.text, /480 days away/);
});

test("macro reads flip with the data: dollar, yields, BTC/GBP and dominance", () => {
  const p = baseProfile();
  assert.equal(P.read("dxy", p).tone, "bear"); // rising dollar above 105
  p.cross.dxy.c30d = -0.03;
  assert.equal(P.read("dxy", p).tone, "bull");
  assert.equal(P.read("teny", p).tone, "neutral");
  p.cross.teny.delta30 = 0.2; // +20 basis points (yield is in percent points)
  const y = P.read("teny", p);
  assert.equal(y.tone, "bear");
  assert.ok(y.score < 0);
  p.cross.teny.delta30 = -0.25; // -25 basis points
  assert.equal(P.read("teny", p).tone, "bull");
  assert.equal(P.read("btcgbp", p).tone, "bear");
  p.cross.dominance = 55;
  p.cross.alts = { items: [], avg7d: -0.12, avg30d: -0.2, capCount: 4, n: 12 };
  const dom = P.read("dominance", p);
  assert.equal(dom.zone, "Alt/BTC capitulation");
  assert.equal(dom.tone, "bull");
});

test("cycle verdict averages all reads, agrees with counts and is symmetric", () => {
  const p = baseProfile();
  const c = P.cycle(p);
  assert.equal(c.total, 13);
  assert.equal(c.counts.bull + c.counts.bear + c.counts.neutral, c.total);
  assert.ok(c.score > 0 && c.score < 0.6);
  assert.equal(c.label, "Accumulation lean");
  assert.ok(c.reasons.length > 0);

  // all-bullish profile
  const bull = {
    price: { value: 40000 },
    mvrvZ: { value: -0.5 },
    sma50w: { value: 39000, cross: { above: true, lastUp: { price: 39000, weeksAgo: 2 } } },
    sma350w: { value: 50000 },
    logreg: { resetLowZ: -2, resetHighZ: -1.8, now: { fit: 80000, resetHigh: 42000, resetLow: 36000, z: -2.1 } },
    quarter: { current: { label: "Q1", open: 38000, close: 40000, ret: 0.05 } },
    lowOpen: { current: { minOpen: 39000, week: T0, holding: true, conditionMet: true, freshLow: true } },
    halving: { current: { year: 2024, daysSince: 900 }, next: { date: "2028-04-12", daysTo: 500 }, ath: { price: 120000, date: "2025-10-06", daysAgo: 400, daysFromHalving: 534 } },
    cross: {
      dxy: { last: 99, c30d: -0.03 }, spx: { last: 7000, c30d: 0.02 }, btcspx: { last: 6, c30d: 0.1 },
      teny: { last: 3.8, delta30: -0.002 }, silver: { last: 45, c30d: 0.05 }, btcsilver: { last: 900, c30d: 0.01 },
      btcgbp: { last: 32000, c30d: 0.05 }, dominance: 55, alts: { items: [], avg7d: -0.12, avg30d: -0.2, capCount: 5, n: 12 },
    },
  };
  const cb = P.cycle(bull);
  assert.ok(cb.score > 0.5, `expected deep value, got ${cb.score}`);
  assert.equal(cb.label, "Deep value");

  // all-bearish profile
  const bear = {
    price: { value: 400000 },
    mvrvZ: { value: 9 },
    sma50w: { value: 100000, cross: { above: true, lastUp: { price: 100000, weeksAgo: 100 } } },
    sma350w: { value: 120000 },
    logreg: { resetLowZ: -2, resetHighZ: -1.8, now: { fit: 150000, resetHigh: 60000, resetLow: 50000, z: 2.5 } },
    quarter: { current: { label: "Q1", open: 410000, close: 400000, ret: -0.05 } },
    lowOpen: { current: { minOpen: 390000, week: T0, holding: false, conditionMet: false, freshLow: false } },
    halving: { current: { year: 2024, daysSince: 400 }, next: { date: "2028-04-12", daysTo: 800 }, ath: { price: 500000, date: "2026-01-01", daysAgo: 5, daysFromHalving: 100 } },
    cross: {
      dxy: { last: 110, c30d: 0.03 }, spx: { last: 6000, c30d: -0.05 }, btcspx: { last: 50, c30d: -0.1 },
      teny: { last: 6, delta30: 0.003 }, silver: { last: 20, c30d: -0.05 }, btcsilver: { last: 5000, c30d: -0.01 },
      btcgbp: { last: 5000, c30d: -0.05 }, dominance: 40, alts: { items: [], avg7d: 0.1, avg30d: 0.2, capCount: 0, n: 12 },
    },
  };
  const cbe = P.cycle(bear);
  assert.ok(cbe.score < -0.5, `expected overheated, got ${cbe.score}`);
  assert.match(cbe.label, /Overheated|Caution/);
});

test("CoinGecko alt fallback converts USD changes into alt/BTC changes", () => {
  const json = [
    { id: "ethereum", price_change_percentage_7d_in_currency: 3.0, price_change_percentage_30d_in_currency: -13.0 },
    { id: "solana", price_change_percentage_7d_in_currency: 4.0, price_change_percentage_30d_in_currency: -16.0 },
  ];
  const map = C.parseCoingeckoAlts(json);
  assert.deepEqual(map.ETH, { u7d: 0.03, u30d: -0.13 });
  // BTC fell 25% in USD over 30 days: ETH -13% in USD means +16% against BTC
  const r = C.altBtcStatsFromMap(map, 0, -0.25);
  assert.equal(r.n, 2);
  const eth = r.items.find((x) => x.id === "ETH");
  assert.ok(close(eth.r7d, 0.03, 1e-9));
  assert.ok(close(eth.r30d, 0.87 / 0.75 - 1, 1e-9));
  assert.equal(r.capCount, 0);
  assert.equal(C.parseCoingeckoAlts({ error: "rate" }), null);
  assert.equal(C.altBtcStatsFromMap(null, 0, 0), null);
});
