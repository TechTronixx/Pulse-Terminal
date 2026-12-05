// Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../api/_onchain-core.js");
const M = require("../js/onchain.js");

const DAY = 86400;
const T0 = Date.UTC(2020, 0, 6) / 1000; // a Monday
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));
const iso = (sec) => new Date(sec * 1000).toISOString().replace(".000Z", ".000000000Z");

// Coin Metrics-style rows (string numbers) with constant supply and a given MVRV.
function cmRows(prices, { mvrv = 2, sply = 100, start = T0, hash = true } = {}) {
  return prices.map((p, i) => ({
    asset: "btc",
    time: iso(start + i * DAY),
    PriceUSD: p === null ? null : String(p),
    CapMrktCurUSD: p === null ? null : String(p * sply),
    SplyCur: String(sply),
    CapMVRVCur: p === null ? null : String(typeof mvrv === "function" ? mvrv(i) : mvrv),
    IssTotUSD: String(1000 + i),
    ...(hash ? { HashRate: String(500 + i) } : {}),
  }));
}

// Minimal /api/onchain payload for read()/cycle().
const payload = (asset, s, extra = {}) => ({ asset, t: s.price.map((_, i) => T0 + i * DAY), s, ...extra });

test("realized price is market cap / MVRV / supply; NUPL is (MC - RC) / MC", () => {
  const d = C.deriveSeries(C.parseCoinMetrics(cmRows([100, 200, 300], { mvrv: 2, sply: 50 })));
  assert.deepEqual(d.rp, [50, 100, 150]);
  d.nupl.forEach((v) => assert.ok(close(v, 0.5)));
  const d4 = C.deriveSeries(C.parseCoinMetrics(cmRows([100], { mvrv: 0.8 })));
  assert.ok(close(d4.nupl[0], 1 - 1 / 0.8)); // negative when holders are at a loss
});

test("leading rows without a price are dropped", () => {
  const cm = C.parseCoinMetrics(cmRows([null, null, 10, 11]));
  assert.equal(cm.t.length, 2);
  assert.equal(cm.t[0], T0 + 2 * DAY);
});

test("MVRV Z-Score uses an expanding stdev with no look-ahead", () => {
  const prices = [10, 12, 9, 15, 11, 30];
  const rows = cmRows(prices, { mvrv: 1.5, sply: 1 });
  const z = C.deriveSeries(C.parseCoinMetrics(rows)).mvrvZ;
  assert.equal(z[0], null); // one point has no spread
  for (let i = 1; i < prices.length; i++) {
    const w = prices.slice(0, i + 1);
    const mean = w.reduce((a, b) => a + b) / w.length;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / w.length);
    assert.ok(close(z[i], (prices[i] - prices[i] / 1.5) / sd), `index ${i}`);
  }
  // Appending a future spike must not change any earlier value.
  const z2 = C.deriveSeries(C.parseCoinMetrics(cmRows(prices.concat(1e6), { mvrv: 1.5, sply: 1 }))).mvrvZ;
  assert.deepEqual(z2.slice(0, prices.length), z);
});

test("SMA is null until a full window, and null when the window has a gap", () => {
  assert.deepEqual(C.sma([1, 2, 3, 4], 3), [null, null, 2, 3]);
  assert.deepEqual(C.sma([1, null, 3, 4, 5, 6], 3), [null, null, null, null, 4, 5]);
  const d = C.deriveSeries(C.parseCoinMetrics(cmRows(Array.from({ length: 210 }, (_, i) => i + 1))));
  assert.equal(d.sma200[198], null);
  assert.ok(close(d.sma200[199], 100.5));
  assert.equal(d.mayer[198], null);
  assert.equal(d.wma200[209], null); // 1400-day window not reached
});

test("downsampling keeps every day in the last 3 years and only Mondays before", () => {
  const n = 3 * 365 + 40;
  const t = Array.from({ length: n }, (_, i) => T0 + i * DAY);
  const keep = C.sampleIndices(t).map((i) => t[i]);
  const cutoff = t[n - 1] - 3 * 365 * DAY;
  const old = keep.filter((s) => s < cutoff);
  assert.ok(old.length > 0);
  for (const s of old) assert.equal(new Date(s * 1000).getUTCDay(), 1);
  assert.equal(keep.filter((s) => s >= cutoff).length, 3 * 365 + 1); // cutoff day itself is included
  assert.equal(keep[keep.length - 1], t[n - 1]);
});

test("values round to 5 significant digits", () => {
  assert.equal(C.round5(123456.789), 123460);
  assert.equal(C.round5(1.234567), 1.2346);
  assert.equal(C.round5(0.000123456), 0.00012346);
  assert.equal(C.round5(-0.987654), -0.98765);
  assert.equal(C.round5(0), 0);
  assert.equal(C.round5(null), null);
  assert.equal(C.round5(NaN), null);
});

test("BGeometrics parser reads a bare array and a wrapped array, skipping rows without the field", () => {
  const rows = [
    { d: "2026-11-25", unixTs: 1795564800, sopr: 1.01 },
    { d: "2026-11-26", sopr: "0.9989" }, // no unixTs: falls back to the date
    { d: "2026-11-27", unixTs: 1795737600 }, // missing field
    { d: "2026-11-28", unixTs: 1795824000, sopr: null },
  ];
  for (const json of [rows, { content: rows }, { data: rows, total: 4 }]) {
    const m = C.parseBgeo(json, "sopr");
    assert.equal(m.size, 2);
    assert.equal(m.get(1795564800), 1.01);
    assert.equal(m.get(Date.UTC(2026, 10, 26) / 1000), 0.9989);
  }
  assert.equal(C.parseBgeo({ error: { status: 429 } }, "sopr").size, 0);
  assert.equal(C.parseBgeo(null, "sopr").size, 0);
});

test("ETH payload omits BTC-only series and explains why", () => {
  const rows = cmRows([10, 11, 12], { hash: false }).map((r) => ({ ...r, asset: "eth" }));
  const p = C.buildPayload("eth", rows, { fng: new Map([[T0, 40]]) });
  for (const k of ["hash30", "hash60", "sopr", "rhodl", "reserveRisk", "rainbow"]) {
    assert.equal(p.missing[k], "Not applicable to ETH", k);
    assert.ok(!(k in p.s), k);
  }
  assert.equal(p.rainbow, undefined);
  assert.deepEqual(p.s.fng, [40, null, null]);
  assert.deepEqual(p.s.rp, [5, 5.5, 6]);
  assert.equal(p.updated, new Date((T0 + 2 * DAY) * 1000).toISOString().replace(".000Z", "Z"));
});

test("BTC payload lists failed BGeometrics series in missing with the given reason", () => {
  const sopr = new Map([[T0 + DAY, 0.98]]);
  const p = C.buildPayload("btc", cmRows([10, 11, 12]), {
    fng: null,
    bgeo: { sopr: { map: sopr }, rhodl: { map: null, reason: "BGeometrics free limit reached; retrying later" } },
  });
  assert.deepEqual(p.s.sopr, [null, 0.98, null]);
  assert.equal(p.missing.rhodl, "BGeometrics free limit reached; retrying later");
  assert.ok(p.missing.reserveRisk);
  assert.ok(p.missing.fng);
  assert.ok(p.rainbow && p.rainbow.bands.length === 9);
});

test("read() zones flip at threshold edges", () => {
  const mvrv = (v) => M.read("mvrv", payload("btc", { price: [1], mvrv: [v] }));
  assert.equal(mvrv(0.99).tone, "bull");
  assert.equal(mvrv(0.99).zone, "Undervalued");
  assert.equal(mvrv(1).zone, "Fair value");
  assert.equal(mvrv(3.49).tone, "neutral");
  assert.equal(mvrv(3.5).tone, "bear");
  assert.match(mvrv(1.12).text, /^MVRV is 1\.12: /);

  const nupl = (v) => M.read("nupl", payload("eth", { price: [1], nupl: [v] })).zone;
  assert.equal(nupl(-0.01), "Capitulation");
  assert.equal(nupl(0), "Hope");
  assert.equal(nupl(0.25), "Optimism");
  assert.equal(nupl(0.5), "Belief");
  assert.equal(nupl(0.75), "Euphoria");

  const fng = (v) => M.read("fng", payload("btc", { price: [1], fng: [v] })).tone;
  assert.equal(fng(24), "bull");
  assert.equal(fng(50), "neutral");
  assert.equal(fng(75), "neutral");
  assert.equal(fng(76), "bear");

  const pi = (fast) => M.read("pi", payload("btc", { price: [1], pi111: [fast], pi350x2: [100] })).tone;
  assert.equal(pi(99.9), "neutral");
  assert.equal(pi(100), "bear");

  const mayer = (v) => M.read("mayer", payload("btc", { price: [1], mayer: [v] })).tone;
  assert.equal(mayer(0.79), "bull");
  assert.equal(mayer(2.4), "bear");
});

test("read() uses the latest non-null value and returns null when the metric is missing", () => {
  const d = payload("btc", { price: [1, 1, 1], mvrv: [0.5, 4, null] });
  assert.equal(M.read("mvrv", d).value, 4);
  assert.deepEqual(M.latest(d, "mvrv"), { i: 1, t: T0 + DAY, v: 4 });
  assert.equal(M.read("sopr", d), null);
  assert.equal(M.read("hash", payload("eth", { price: [1], hash30: [1], hash60: [2] })), null); // BTC only
});

test("hash ribbons flag capitulation, then a buy signal after the cross back up", () => {
  const cap = M.read("hash", payload("btc", { price: [1, 1], hash30: [10, 9], hash60: [10, 10] }));
  assert.equal(cap.zone, "Miner capitulation");
  const buy = M.read("hash", payload("btc", { price: [1, 1], hash30: [9, 11], hash60: [10, 10] }));
  assert.equal(buy.zone, "Buy signal");
  assert.equal(buy.tone, "bull");
});

test("cycle() is positive for cheap readings and negative for overheated ones", () => {
  const cheap = M.cycle(payload("eth", { price: [1], mvrv: [0.8], mvrvZ: [-0.5], nupl: [-0.2], mayer: [0.7], fng: [10] }));
  assert.ok(cheap.score > 0.5);
  assert.equal(cheap.label, "Accumulate");
  assert.equal(cheap.tone, "bull");
  assert.ok(cheap.reasons.length > 0);
  const hot = M.cycle(payload("eth", { price: [1], mvrv: [4], mvrvZ: [8], nupl: [0.8], mayer: [2.6], fng: [90] }));
  assert.ok(hot.score < -0.5);
  assert.equal(hot.label, "Overheated");
  assert.equal(M.cycle(payload("eth", { price: [1] })).label, "Neutral");
});

test("rainbowAt() returns 9 ascending bands with lo < hi; null without a fit", () => {
  // Synthetic power-law history: price = 10^(2*ln(days) - 10) * wiggle.
  const t = [];
  const price = [];
  for (let d = 30; d < 4000; d += 7) {
    t.push(C.RAINBOW_EPOCH + d * DAY);
    price.push(Math.pow(10, 2 * Math.log(d) - 10 + 0.5 * Math.sin(d / 200)));
  }
  const rb = C.rainbowFit(t, price);
  assert.ok(close(rb.a, 2, 0.05));
  const data = { asset: "btc", t, s: { price }, rainbow: rb };
  const bands = M.rainbowAt(data, t.length - 1);
  assert.equal(bands.length, 9);
  bands.forEach((b, k) => {
    assert.ok(b.lo < b.hi, b.name);
    if (k) assert.ok(close(b.lo, bands[k - 1].hi, 1e-9));
  });
  // Every price sits inside the band span by construction.
  price.forEach((p, i) => {
    const bs = M.rainbowAt(data, i);
    assert.ok(p >= bs[0].lo * 0.999 && p <= bs[8].hi * 1.001, `index ${i}`);
  });
  assert.equal(M.rainbowAt({ asset: "eth", t, s: { price } }, 0), null);
  assert.ok(M.read("rainbow", data).zone);
});
