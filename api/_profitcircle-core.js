// api/_profitcircle-core.js -- parsing and derived models for /api/profitcircle.
// Replication of the public BTC framework Mr. P shares on @ProfitCircle_:
//   - MVRV Z-Score bottoming zone (below zero)
//   - 350-week SMA long-run value region
//   - 50-week SMA reclaim as bull confirmation (86-575 days to ATH after the final reclaim)
//   - logarithmic regression cycle reset band
//   - quarterly candles (a red quarter; a first green quarter as confirmation)
//   - lowest weekly opening price of the cycle
//   - halving cycle clock (ATH reclaim offsets, post-halving peak window)
//   - cross-asset reads he pairs them with: DXY, S&P 500 and BTC/SPX, silver and
//     BTC/silver, BTC/GBP, 10Y yield, BTC dominance and alt/BTC pairs.
// Pure functions (no network) so the math can be unit-tested. Files starting with "_"
// inside api/ are not deployed as routes by Vercel.
"use strict";

const { DAY, sma, parseCoinMetrics, deriveSeries } = require("./_onchain-core.js");

const GENESIS = 1231459200; // 2009-01-09, same epoch as the rainbow fit
const WEEK = 7 * DAY;
const MONDAY_OFFSET = 4 * DAY; // 1970-01-05 was a Monday

// Log regression bands in residual standard deviations (log10 space).
// -1.8σ to -2σ reproduces Mr. P's published "model reset zone" for Dec 2026
// ($42,221-$37,155) to within about 1% on Coin Metrics closes.
const LOG_RESET_HIGH_Z = -1.8;
const LOG_RESET_LOW_Z = -2;

// Halving dates and the historical offsets Mr. P cites.
//   reclaimDays: days from the halving to reclaiming the previous ATH (negative = before).
//   peakDays: days from the halving to the cycle peak (last three cycles only).
const HALVINGS = [
  { year: 2012, date: "2012-11-28", t: Date.parse("2012-11-28T00:00:00Z") / 1000, reclaimDays: 91 },
  { year: 2016, date: "2016-07-09", t: Date.parse("2016-07-09T00:00:00Z") / 1000, reclaimDays: 179, peakDays: 525 },
  { year: 2020, date: "2020-05-11", t: Date.parse("2020-05-11T00:00:00Z") / 1000, reclaimDays: 204, peakDays: 547 },
  { year: 2024, date: "2024-04-20", t: Date.parse("2024-04-20T00:00:00Z") / 1000, reclaimDays: -43, peakDays: 534 },
];
const NEXT_HALVING = { date: "2028-04-12", t: Date.parse("2028-04-12T00:00:00Z") / 1000 };

const ALT_BASKET = ["ETH", "SOL", "XRP", "BNB", "ADA", "DOGE", "LINK", "AVAX", "NEAR", "OP", "SUI", "LTC"];
// CoinGecko ids for the same basket (used when Binance is blocked from the host region).
const CG_ALTS = {
  ETH: "ethereum", SOL: "solana", XRP: "ripple", BNB: "binancecoin", ADA: "cardano", DOGE: "dogecoin",
  LINK: "chainlink", AVAX: "avalanche-2", NEAR: "near", OP: "optimism", SUI: "sui", LTC: "litecoin",
};
const CG_ALT_IDS = ALT_BASKET.map((id) => CG_ALTS[id]).join(",");
const CROSS_SOURCE = {
  dxy: "ICE US Dollar Index (Yahoo Finance)",
  spx: "S&P 500 (Yahoo Finance, FRED fallback)",
  teny: "US 10Y Treasury yield (Yahoo Finance, FRED fallback)",
  btcgbp: "BTC/GBP (Yahoo Finance, Binance fallback)",
  silver: "Silver (Binance XAGUSDT or Yahoo SI=F)",
  dominance: "CoinGecko global",
  alts: "Binance spot daily klines or CoinGecko (alt/BTC)",
};

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const dayStart = (sec) => Math.floor(sec / DAY) * DAY;
const utc = (t) => dateOnly(t);

function dateOnly(t) {
  return new Date(t * 1000).toISOString().slice(0, 10);
}

// Start (unix seconds) of the UTC week containing t. Weeks start Monday 00:00 UTC.
function weekStart(t) {
  return Math.floor((t - MONDAY_OFFSET) / WEEK) * WEEK + MONDAY_OFFSET;
}

// Start (unix seconds) of the UTC quarter containing t.
function quarterStart(t) {
  const d = new Date(t * 1000);
  return Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 1) / 1000;
}
function nextQuarterStart(t) {
  const d = new Date(quarterStart(t) * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 1) / 1000;
}
// Start (unix seconds) of the UTC month containing t.
function monthStart(t) {
  const d = new Date(t * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
}

// Daily closes -> period candles (open = previous period's close; high/low from daily
// closes, so intrabar wicks are not included; the models only use closes and opens).
function aggregatePeriods(rows, startFn) {
  const out = [];
  let cur = null;
  for (const r of rows) {
    if (r.p === null || r.p === undefined) continue;
    const k = startFn(r.t);
    if (!cur || cur.t !== k) {
      cur = { t: k, open: null, high: -Infinity, low: Infinity, close: null, first: r.p, n: 0 };
      out.push(cur);
    }
    cur.close = r.p;
    if (r.p > cur.high) cur.high = r.p;
    if (r.p < cur.low) cur.low = r.p;
    cur.n++;
  }
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    // open is the previous period's close; keep it inside the high/low range
    c.open = i === 0 ? c.first : out[i - 1].close;
    if (!Number.isFinite(c.high)) c.high = c.close;
    if (!Number.isFinite(c.low)) c.low = c.close;
    if (c.open > c.high) c.high = c.open;
    if (c.open < c.low) c.low = c.open;
  }
  return out;
}

const weeklyCandles = (rows) => aggregatePeriods(rows, weekStart);
const quarterlyCandles = (rows) => aggregatePeriods(rows, quarterStart);

// Last up / down cross of close against a moving average (values aligned by index).
function crossStats(candles, avg) {
  const n = candles.length;
  let lastUp = null;
  let lastDown = null;
  for (let i = 1; i < n; i++) {
    const a = avg[i - 1];
    const b = avg[i];
    if (a === null || a === undefined || b === null || b === undefined) continue;
    const p0 = candles[i - 1].close;
    const p1 = candles[i].close;
    if (p0 <= a && p1 > b) lastUp = { i, t: candles[i].t, price: p1 };
    if (p0 >= a && p1 < b) lastDown = { i, t: candles[i].t, price: p1 };
  }
  const last = n - 1;
  const above = last >= 0 && avg[last] !== null && candles[last].close > avg[last];
  const info = (c) => (c ? { t: c.t, price: round5(c.price), weeksAgo: last - c.i } : null);
  return { above, lastUp: info(lastUp), lastDown: info(lastDown), weeksAbove: countSide(candles, avg, true), weeksBelow: countSide(candles, avg, false) };
}
function countSide(candles, avg, wantAbove) {
  let run = 0;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (avg[i] === null || avg[i] === undefined) break;
    const above = candles[i].close > avg[i];
    if (above !== wantAbove) break;
    run++;
  }
  return run;
}

// Logarithmic regression: OLS of log10(price) on ln(days since GENESIS).
// Returns slope/intercept and the population stdev of residuals (log10 units).
function logRegressionFit(t, price) {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  const pts = [];
  for (let i = 0; i < t.length; i++) {
    const days = (t[i] - GENESIS) / DAY;
    const p = price[i];
    if (p === null || p === undefined || p <= 0 || days < 1) continue;
    const x = Math.log(days);
    const y = Math.log10(p);
    pts.push([x, y]);
    n++;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  if (n < 2) return null;
  const denom = n * sxx - sx * sx;
  if (!denom) return null;
  const a = (n * sxy - sx * sy) / denom;
  const b = (sy - a * sx) / n;
  let ss = 0;
  for (const [x, y] of pts) {
    const e = y - (a * x + b);
    ss += e * e;
  }
  return { a: Number(a.toPrecision(10)), b: Number(b.toPrecision(10)), epoch: GENESIS, sigma: Math.sqrt(ss / n), n };
}

// Fit value (and residual z-score) at a given timestamp.
function logLevelAt(reg, t, offsetSigmas = 0) {
  const days = (t - reg.epoch) / DAY;
  if (!(days > 0)) return null;
  return Math.pow(10, reg.a * Math.log(days) + reg.b + offsetSigmas * reg.sigma);
}
function logZAt(reg, t, price) {
  const fit = logLevelAt(reg, t, 0);
  if (!fit || !(price > 0)) return null;
  return (Math.log10(price) - Math.log10(fit)) / reg.sigma;
}

function round5(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return v === 0 ? 0 : Number(v.toPrecision(5));
}

// Quarterly model: returns, red/green quarters, current quarter in progress.
function quarterModel(quarters, nowT) {
  const out = quarters.slice(-16).map((q) => {
    const ret = q.open ? q.close / q.open - 1 : null;
    return {
      t: q.t,
      label: `${new Date(q.t * 1000).getUTCFullYear()} Q${Math.floor(new Date(q.t * 1000).getUTCMonth() / 3) + 1}`,
      open: round5(q.open),
      high: round5(q.high),
      low: round5(q.low),
      close: round5(q.close),
      ret: ret === null ? null : Number(ret.toPrecision(5)),
      current: nowT < nextQuarterStart(q.t),
    };
  });
  const cur = out.find((q) => q.current) || null;
  let redRun = 0;
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].ret === null) break;
    if (out[i].ret < 0) redRun++;
    else break;
  }
  let redRunClosed = 0;
  for (let i = out.length - 1 - (cur ? 1 : 0); i >= 0; i--) {
    if (out[i].ret !== null && out[i].ret < 0) redRunClosed++;
    else break;
  }
  return { quarters: out, current: cur, redRun, redRunClosed };
}

// Lowest weekly opening price per halving cycle (Mr. P's bottom-structure condition).
function lowOpenModel(weekly, nowT, price) {
  const marks = HALVINGS.concat([NEXT_HALVING]);
  const cycles = [];
  for (let k = 0; k < marks.length - 1; k++) {
    const from = marks[k].t;
    const to = marks[k + 1].t;
    let min = null;
    for (const w of weekly) {
      if (w.t < from || w.t >= to) continue;
      if (min === null || w.open < min.open) min = { open: w.open, t: w.t };
    }
    if (!min) continue;
    cycles.push({
      name: marks[k].date.slice(0, 7).replace("-", "/"),
      from,
      to,
      minOpen: round5(min.open),
      week: min.t,
      weeksSince: Math.floor((nowT - min.t) / WEEK),
    });
  }
  const lastWeek = weekly.length ? weekly[weekly.length - 1] : null;
  const cur = cycles[cycles.length - 1] || null;
  // A week counts as in progress while now is before the week's last day.
  const inProgress = !!(lastWeek && nowT - lastWeek.t < WEEK - DAY);
  const completed = inProgress ? weekly.slice(0, -1) : weekly.slice();
  const fresh = completed.length ? completed[completed.length - 1] : null;
  // compare against earlier weeks of the same halving cycle only
  const cycleFrom = HALVINGS[HALVINGS.length - 1].t;
  const prevMin = completed
    .slice(0, -1)
    .filter((w) => w.t >= cycleFrom)
    .reduce((m, w) => (m === null || w.open < m.open ? w : m), null);
  const freshLow = !!(fresh && prevMin && fresh.open < prevMin.open);
  return {
    cycles,
    current: cur
      ? {
          ...cur,
          holding: price !== null && price >= cur.minOpen,
          price: round5(price),
          latestOpen: fresh ? round5(fresh.open) : null,
          latestWeek: fresh ? fresh.t : null,
          latestClose: lastWeek ? round5(lastWeek.close) : null,
          weekInProgress: inProgress,
          freshLow,
          weeksSinceMin: Math.floor((nowT - cur.week) / WEEK),
          conditionMet: price !== null && price >= cur.minOpen && Math.floor((nowT - cur.week) / WEEK) <= 12,
        }
      : null,
  };
}

// Halving cycle clock: where we are after the halving and the historical windows.
function halvingClock(nowT, rows) {
  let curH = null;
  for (const h of HALVINGS) if (nowT >= h.t && (!curH || h.t > curH.t)) curH = h;
  const daysSince = curH ? Math.floor((nowT - curH.t) / DAY) : null;
  const daysToNext = Math.floor((NEXT_HALVING.t - nowT) / DAY);
  let ath = null;
  for (const r of rows) {
    if (r.p === null || r.p === undefined) continue;
    if (!ath || r.p > ath.price) ath = { price: r.p, t: r.t };
  }
  const athInfo = ath
    ? {
        price: round5(ath.price),
        date: dateOnly(ath.t),
        daysAgo: Math.floor((nowT - ath.t) / DAY),
        daysFromHalving: Math.floor((ath.t - curH.t) / DAY),
      }
    : null;
  const dRange = (offFrom, offTo) => {
    const a = NEXT_HALVING.t + offFrom * DAY;
    const b = NEXT_HALVING.t + offTo * DAY;
    return { from: dateOnly(a), to: dateOnly(b) };
  };
  const peakValues = HALVINGS.filter((h) => h.peakDays).map((h) => h.peakDays);
  return {
    current: curH ? { year: curH.year, date: curH.date, t: curH.t, daysSince, reclaimDays: curH.reclaimDays } : null,
    next: {
      date: NEXT_HALVING.date,
      t: NEXT_HALVING.t,
      est: true,
      daysTo: daysToNext,
      reclaimBefore: { date: dateOnly(NEXT_HALVING.t - 43 * DAY), days: -43 },
      reclaimTraditional: dRange(91, 204),
      peakWindow: dRange(Math.min(...peakValues), Math.max(...peakValues)),
    },
    history: HALVINGS.filter((h) => h.peakDays !== undefined || h.reclaimDays !== undefined).map((h) => ({
      year: h.year,
      date: h.date,
      reclaimDays: h.reclaimDays,
      peakDays: h.peakDays === undefined ? null : h.peakDays,
    })),
    ath: athInfo,
    athReached: !!(athInfo && curH && ath.t >= curH.t),
  };
}

// ---------------------------------------------------------------- cross-asset parsing
// Yahoo Finance chart API -> daily series [{t, v}] (UTC seconds, close).
function parseYahooChart(json) {
  const r = json && json.chart && json.chart.result && json.chart.result[0];
  if (!r) return null;
  const ts = r.timestamp || [];
  const closes = (r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close) || [];
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    const v = num(closes[i]);
    if (v !== null && num(ts[i]) !== null) out.push({ t: dayStart(num(ts[i])), v });
  }
  return out.length ? out : null;
}

// FRED CSV (two columns, date,value) -> daily series [{t, v}]. Fallback for Yahoo.
function parseFredCsv(text) {
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const parts = line.split(",");
    if (parts.length < 2) continue;
    const t = Date.parse(`${parts[0].trim()}T00:00:00Z`) / 1000;
    const v = num(parts[1]);
    if (Number.isFinite(t) && v !== null) out.push({ t: dayStart(t), v });
  }
  return out.length ? out : null;
}

// Binance klines -> [{t, open, high, low, close}] (t = open time in UTC seconds).
function parseBinanceKlines(rows) {
  if (!Array.isArray(rows)) return null;
  const out = [];
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 5) continue;
    const t = num(r[0]);
    const open = num(r[1]);
    const high = num(r[2]);
    const low = num(r[3]);
    const close = num(r[4]);
    if (t === null || close === null) continue;
    out.push({ t: dayStart(t / 1000), open, high, low, close });
  }
  return out.length ? out : null;
}

// Percent change over `days` looking back from the last point.
function changeOver(series, days) {
  if (!series || !series.length) return null;
  const last = series[series.length - 1];
  const target = last.t - days * DAY;
  let base = null;
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i].t <= target) {
      base = series[i];
      break;
    }
  }
  if (!base || !(base.v > 0)) return null;
  return last.v / base.v - 1;
}

// Common stats for one series: last, changes, range, and a weekly sample of the last 2y.
function seriesStats(series) {
  if (!series || !series.length) return null;
  const last = series[series.length - 1];
  const cut = last.t - 2 * 365 * DAY;
  const sample = [];
  let nextAt = -Infinity;
  for (const p of series) {
    if (p.t < cut) continue;
    if (p.t >= nextAt) {
      sample.push({ t: p.t, v: round5(p.v) });
      nextAt = p.t + WEEK;
    }
  }
  if (sample.length && sample[sample.length - 1].t !== last.t) sample.push({ t: last.t, v: round5(last.v) });
  let hi = -Infinity;
  let lo = Infinity;
  for (const p of series) {
    if (p.t < last.t - 365 * DAY) continue;
    if (p.v > hi) hi = p.v;
    if (p.v < lo) lo = p.v;
  }
  return {
    last: round5(last.v),
    t: last.t,
    c7d: changeOver(series, 7),
    c30d: changeOver(series, 30),
    c90d: changeOver(series, 90),
    high52w: round5(hi),
    low52w: round5(lo),
    series: sample,
  };
}

// Daily series A divided by daily series B, aligned on matching days.
function ratioSeries(a, b) {
  if (!a || !b) return null;
  const mb = new Map(b.map((p) => [p.t, p.v]));
  const out = [];
  for (const p of a) {
    const v = mb.get(p.t);
    if (v > 0) out.push({ t: p.t, v: p.v / v });
  }
  return out.length ? out : null;
}

// Summarize per-alt 7d / 30d changes against BTC. Negative = alt lost to BTC.
function summarizeAlts(items) {
  if (!items.length) return null;
  const avg = (vals) => {
    const ok = vals.filter((v) => v !== null);
    return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null;
  };
  return {
    items: items.map((x) => ({ id: x.id, r7d: x.r7d === null ? null : round5(x.r7d), r30d: x.r30d === null ? null : round5(x.r30d) })),
    avg7d: avg(items.map((x) => x.r7d)),
    avg30d: avg(items.map((x) => x.r30d)),
    capCount: items.filter((x) => x.r7d !== null && x.r7d <= -0.1).length,
    n: items.length,
  };
}

// Alt/BTC 7d and 30d changes from Binance daily klines. Negative = alt lost to BTC.
function altBtcStats(altKlines, btcKlines) {
  if (!btcKlines || !btcKlines.length) return null;
  const btcMap = new Map(btcKlines.map((k) => [k.t, k.close]));
  const items = [];
  for (const id of ALT_BASKET) {
    const rows = altKlines && altKlines[id];
    if (!rows || !rows.length) continue;
    // ratio on days both trade
    const ratio = [];
    for (const k of rows) {
      const b = btcMap.get(k.t);
      if (b > 0 && k.close > 0) ratio.push({ t: k.t, v: k.close / b });
    }
    if (ratio.length < 2) continue;
    const r7 = changeOver(ratio, 7);
    const r30 = changeOver(ratio, 30);
    if (r7 === null && r30 === null) continue;
    items.push({ id, r7d: r7, r30d: r30 });
  }
  return summarizeAlts(items);
}

// CoinGecko /coins/markets?vs_currency=usd -> { [id]: { u7d, u30d } } in USD.
// (CoinGecko's vs_currency=btc percentages were inconsistent with its own BTC chart,
// so the USD changes are converted to alt/BTC changes with BTC's USD change instead.)
function parseCoingeckoAlts(json) {
  if (!Array.isArray(json)) return null;
  const byId = new Map(json.map((x) => [x && x.id, x]));
  const out = {};
  for (const id of ALT_BASKET) {
    const row = byId.get(CG_ALTS[id]);
    if (!row) continue;
    const u7 = num(row.price_change_percentage_7d_in_currency);
    const u30 = num(row.price_change_percentage_30d_in_currency);
    if (u7 === null && u30 === null) continue;
    out[id] = { u7d: u7 === null ? null : u7 / 100, u30d: u30 === null ? null : u30 / 100 };
  }
  return Object.keys(out).length ? out : null;
}

// alt/BTC change = (1 + altUSD) / (1 + btcUSD) - 1.
function altBtcStatsFromMap(map, btc7, btc30) {
  if (!map) return null;
  const items = [];
  for (const id of ALT_BASKET) {
    const m = map[id];
    if (!m) continue;
    const r7 = m.u7d !== null && isFinite(btc7) && 1 + btc7 !== 0 ? (1 + m.u7d) / (1 + btc7) - 1 : null;
    const r30 = m.u30d !== null && isFinite(btc30) && 1 + btc30 !== 0 ? (1 + m.u30d) / (1 + btc30) - 1 : null;
    if (r7 === null && r30 === null) continue;
    items.push({ id, r7d: r7, r30d: r30 });
  }
  return summarizeAlts(items);
}

// ---------------------------------------------------------------- payload
// rows: Coin Metrics daily rows for BTC.
// aux: { series: { dxy, spx, teny, btcgbp, silver }, dominance, altKlines, btcKlines }
// Each series is [{t, v}] or null; missing entries are reported in `missing`.
function buildProfile(rows, aux = {}) {
  const cm = parseCoinMetrics(rows);
  if (!cm.t.length) throw new Error("Coin Metrics returned no priced rows");
  const daily = deriveSeries(cm);
  const dailyRows = cm.t.map((t, i) => ({ t, p: cm.price[i] }));
  const nowT = cm.t[cm.t.length - 1];
  const price = cm.price[cm.price.length - 1];

  // --- BTC cycle models
  const weekly = weeklyCandles(dailyRows);
  const wClose = weekly.map((w) => w.close);
  const sma50 = sma(wClose, 50);
  const sma350 = sma(wClose, 350);
  const quarters = quarterlyCandles(dailyRows);
  const months = aggregatePeriods(dailyRows, monthStart);
  const lastWeek = weekly[weekly.length - 1];
  const lastMonth = months[months.length - 1];
  // Weekly sample of the MVRV Z-Score for the card chart (newest 4 years).
  const zCut = nowT - 4 * 365 * DAY;
  const mvrvZHistory = { t: [], v: [] };
  for (let i = 0; i < weekly.length; i++) {
    if (weekly[i].t < zCut) continue;
    // value of the daily series at the week start (the week's last daily point
    // is not available yet when the week is in progress; use the latest day)
    let j = cm.t.length - 1;
    while (j > 0 && cm.t[j] > weekly[i].t + 6 * DAY) j--;
    for (; j >= 0; j--) {
      if (daily.mvrvZ[j] !== null && cm.t[j] >= weekly[i].t) {
        mvrvZHistory.t.push(weekly[i].t);
        mvrvZHistory.v.push(round5(daily.mvrvZ[j]));
        break;
      }
    }
  }
  const logreg = logRegressionFit(cm.t, cm.price);
  const logNow = logreg
    ? {
        fit: logLevelAt(logreg, nowT, 0),
        resetHigh: logLevelAt(logreg, nowT, LOG_RESET_HIGH_Z),
        resetLow: logLevelAt(logreg, nowT, LOG_RESET_LOW_Z),
        z: logZAt(logreg, nowT, price),
      }
    : null;

  let mvrvZ = null;
  for (let i = daily.mvrvZ.length - 1; i >= 0; i--) {
    if (daily.mvrvZ[i] !== null) {
      mvrvZ = { value: round5(daily.mvrvZ[i]), t: cm.t[i] };
      break;
    }
  }
  let mvrv = null;
  for (let i = daily.mvrv.length - 1; i >= 0; i--) {
    if (daily.mvrv[i] !== null) {
      mvrv = { value: round5(daily.mvrv[i]), t: cm.t[i] };
      break;
    }
  }

  const lm = lowOpenModel(weekly, nowT, price);
  const halving = halvingClock(nowT, dailyRows);

  // --- cross-asset
  const s = aux.series || {};
  const stats = {};
  const seriesOut = {};
  for (const k of ["dxy", "spx", "teny", "btcgbp", "silver"]) {
    const st = seriesStats(s[k]);
    stats[k] = st;
    if (st) seriesOut[k] = st.series;
  }
  const btcDaily = { t: cm.t, v: cm.price };
  const btcSeries = btcDaily.t.map((t, i) => ({ t, v: btcDaily.v[i] })).filter((p) => p.v !== null);
  const ratios = {
    btcspx: stats.spx ? seriesStats(ratioSeries(btcSeries, s.spx)) : null,
    btcsilver: stats.silver ? seriesStats(ratioSeries(btcSeries, s.silver)) : null,
  };

  let tenyDelta30 = null;
  if (s.teny && s.teny.length) {
    const last = s.teny[s.teny.length - 1];
    const target = last.t - 30 * DAY;
    let base = null;
    for (let i = s.teny.length - 1; i >= 0; i--) {
      if (s.teny[i].t <= target) {
        base = s.teny[i];
        break;
      }
    }
    if (base) tenyDelta30 = last.v - base.v; // percentage points
  }

  const btcC7 = changeOver(btcSeries, 7);
  const btcC30 = changeOver(btcSeries, 30);
  const alts = altBtcStats(aux.altKlines, aux.btcKlines) || altBtcStatsFromMap(aux.altGecko, btcC7, btcC30);

  const missing = {};
  for (const k of Object.keys(CROSS_SOURCE)) {
    if (k === "alts") {
      if (!alts) missing.alts = "Alt/BTC klines are unavailable right now";
    } else if (k === "dominance") {
      if (num(aux.dominance) === null) missing.dominance = "CoinGecko global data is unavailable right now";
    } else if (!stats[k]) {
      missing[k] = `${CROSS_SOURCE[k]} is unavailable right now`;
    }
  }

  return {
    asset: "btc",
    updated: new Date(nowT * 1000).toISOString().replace(".000Z", "Z"),
    price: { value: round5(price), t: nowT },
    mvrvZ,
    mvrvZHistory,
    mvrv,
    weekNow: lastWeek
      ? { t: lastWeek.t, open: round5(lastWeek.open), high: round5(lastWeek.high), low: round5(lastWeek.low), close: round5(lastWeek.close) }
      : null,
    monthNow: lastMonth
      ? { t: lastMonth.t, open: round5(lastMonth.open), high: round5(lastMonth.high), low: round5(lastMonth.low), close: round5(lastMonth.close) }
      : null,
    weekly: {
      t: weekly.map((w) => w.t),
      open: weekly.map((w) => round5(w.open)),
      high: weekly.map((w) => round5(w.high)),
      low: weekly.map((w) => round5(w.low)),
      close: weekly.map((w) => round5(w.close)),
      sma50: sma50.map(round5),
      sma350: sma350.map(round5),
    },
    sma50w: { value: round5(sma50[sma50.length - 1] || null), cross: crossStats(weekly, sma50) },
    sma350w: { value: round5(sma350[sma350.length - 1] || null), cross: crossStats(weekly, sma350) },
    logreg: logreg
      ? {
          a: logreg.a,
          b: logreg.b,
          epoch: logreg.epoch,
          sigma: logreg.sigma,
          resetHighZ: LOG_RESET_HIGH_Z,
          resetLowZ: LOG_RESET_LOW_Z,
          now: logNow
            ? {
                fit: round5(logNow.fit),
                resetHigh: round5(logNow.resetHigh),
                resetLow: round5(logNow.resetLow),
                z: round5(logNow.z),
              }
            : null,
        }
      : null,
    quarter: quarterModel(quarters, nowT),
    lowOpen: lm,
    halving,
    cross: {
      dxy: stats.dxy,
      spx: stats.spx,
      teny: stats.teny ? Object.assign({}, stats.teny, { delta30: round5(tenyDelta30) }) : null,
      btcgbp: stats.btcgbp,
      silver: stats.silver,
      btcspx: ratios.btcspx,
      btcsilver: ratios.btcsilver,
      dominance: num(aux.dominance) === null ? null : round5(num(aux.dominance)),
      alts,
    },
    sources: Object.assign({ btc: "Coin Metrics Community", logreg: "Coin Metrics Community (OLS fit)" }, CROSS_SOURCE),
    missing,
  };
}

module.exports = {
  DAY,
  WEEK,
  GENESIS,
  LOG_RESET_HIGH_Z,
  LOG_RESET_LOW_Z,
  HALVINGS,
  NEXT_HALVING,
  ALT_BASKET,
  CG_ALTS,
  CG_ALT_IDS,
  CROSS_SOURCE,
  weekStart,
  monthStart,
  quarterStart,
  nextQuarterStart,
  dateOnly,
  aggregatePeriods,
  weeklyCandles,
  quarterlyCandles,
  crossStats,
  logRegressionFit,
  logLevelAt,
  logZAt,
  quarterModel,
  lowOpenModel,
  halvingClock,
  parseYahooChart,
  parseFredCsv,
  parseBinanceKlines,
  changeOver,
  seriesStats,
  ratioSeries,
  summarizeAlts,
  altBtcStats,
  parseCoingeckoAlts,
  altBtcStatsFromMap,
  buildProfile,
  round5,
};
