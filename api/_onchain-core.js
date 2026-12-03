// api/_onchain-core.js -- parsing and derived series for /api/onchain.
// Pure functions (no network) so they can be unit-tested. Files starting with "_"
// inside api/ are not deployed as routes by Vercel.
"use strict";

const DAY = 86400;
const DAILY_WINDOW_DAYS = 3 * 365; // newest 3 years stay daily, older rows thin to Mondays
const RAINBOW_EPOCH = 1231459200; // 2009-01-09, first block after genesis; fit uses days since this

const CM_SOURCE = "Coin Metrics Community";
const BG_SOURCE = "BGeometrics (free tier, can lag 7 days)";
const FNG_SOURCE = "alternative.me Fear & Greed";

// Series derived from Coin Metrics rows, in payload order.
const CM_KEYS = ["price", "rp", "mvrv", "mvrvZ", "nupl", "mayer", "sma200", "pi111", "pi350x2", "wma200", "puell", "hash30", "hash60"];
const BTC_ONLY = ["hash30", "hash60", "sopr", "rhodl", "reserveRisk"];
// BGeometrics endpoint path and value field per series.
const BGEO = {
  sopr: { path: "sopr", field: "sopr" },
  rhodl: { path: "rhodl-ratio", field: "rhodlRatio" },
  reserveRisk: { path: "reserve-risk", field: "reserveRisk" },
};

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const dayStart = (sec) => Math.floor(sec / DAY) * DAY;

// Round to 5 significant digits; non-finite values become null.
function round5(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return v === 0 ? 0 : Number(v.toPrecision(5));
}

// Simple moving average over the previous `n` entries. Null until a full window of
// non-null values is available (a null inside the window also yields null).
function sma(arr, n) {
  const out = new Array(arr.length).fill(null);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] !== null) {
      sum += arr[i];
      count++;
    }
    if (i >= n && arr[i - n] !== null) {
      sum -= arr[i - n];
      count--;
    }
    if (i >= n - 1 && count === n) out[i] = sum / n;
  }
  return out;
}

// Population standard deviation of all non-null values up to and including i (Welford).
// Uses no future data, so the Z-score at a past date is what it read on that date.
function expandingStd(arr) {
  const out = new Array(arr.length).fill(null);
  let n = 0;
  let mean = 0;
  let m2 = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v === null) continue;
    n++;
    const d = v - mean;
    mean += d / n;
    m2 += d * (v - mean);
    if (n >= 2) out[i] = Math.sqrt(m2 / n);
  }
  return out;
}

// Coin Metrics rows -> daily columns. Leading rows without a price are dropped.
function parseCoinMetrics(rows) {
  const start = rows.findIndex((r) => num(r.PriceUSD) !== null);
  const kept = start < 0 ? [] : rows.slice(start);
  const col = (k) => kept.map((r) => num(r[k]));
  return {
    t: kept.map((r) => dayStart(Date.parse(r.time) / 1000)),
    price: col("PriceUSD"),
    mc: col("CapMrktCurUSD"),
    sply: col("SplyCur"),
    mvrv: col("CapMVRVCur"),
    iss: col("IssTotUSD"),
    hash: col("HashRate"),
  };
}

// Daily derived series from parsed Coin Metrics columns (full daily resolution).
function deriveSeries(cm) {
  const n = cm.t.length;
  const rc = new Array(n).fill(null);
  const rp = new Array(n).fill(null);
  const nupl = new Array(n).fill(null);
  const mvrvZ = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const mc = cm.mc[i];
    const mv = cm.mvrv[i];
    if (mc === null || mv === null || mv === 0) continue;
    rc[i] = mc / mv; // realized cap
    if (cm.sply[i]) rp[i] = rc[i] / cm.sply[i];
    if (mc !== 0) nupl[i] = (mc - rc[i]) / mc;
  }
  const sd = expandingStd(cm.mc);
  for (let i = 0; i < n; i++) {
    if (rc[i] !== null && sd[i]) mvrvZ[i] = (cm.mc[i] - rc[i]) / sd[i];
  }
  const sma200 = sma(cm.price, 200);
  const sma111 = sma(cm.price, 111);
  const sma350 = sma(cm.price, 350);
  const issAvg = sma(cm.iss, 365);
  const ratio = (a, b) => a.map((v, i) => (v !== null && b[i] ? v / b[i] : null));
  return {
    price: cm.price,
    rp,
    mvrv: cm.mvrv,
    mvrvZ,
    nupl,
    mayer: ratio(cm.price, sma200),
    sma200,
    pi111: sma111,
    pi350x2: sma350.map((v) => (v === null ? null : 2 * v)),
    wma200: sma(cm.price, 1400),
    puell: ratio(cm.iss, issAvg),
    hash30: sma(cm.hash, 30),
    hash60: sma(cm.hash, 60),
  };
}

// alternative.me /fng/?limit=0 -> Map(daySec -> 0..100).
function parseFng(json) {
  const out = new Map();
  for (const r of (json && json.data) || []) {
    const ts = num(r.timestamp);
    const v = num(r.value);
    if (ts !== null && v !== null) out.set(dayStart(ts), v);
  }
  return out;
}

// BGeometrics full history -> Map(daySec -> value). Accepts an array of
// `{ d: "YYYY-MM-DD", unixTs, <field> }` rows or an object wrapping such an array.
function parseBgeo(json, field) {
  let rows = Array.isArray(json) ? json : null;
  if (!rows && json && typeof json === "object") rows = Object.values(json).find(Array.isArray) || null;
  const out = new Map();
  for (const r of rows || []) {
    if (!r || typeof r !== "object") continue;
    const v = num(r[field]);
    let ts = num(r.unixTs);
    if (ts === null && typeof r.d === "string") ts = Date.parse(`${r.d.slice(0, 10)}T00:00:00Z`) / 1000;
    if (v !== null && Number.isFinite(ts)) out.set(dayStart(ts), v);
  }
  return out;
}

// Rainbow chart. Method: ordinary least squares of log10(price) on ln(days since
// 2009-01-09) over every daily BTC price, giving log10(fit) = a*ln(days) + b. The
// residuals (log10(price) - log10(fit)) of all history span roughly -0.7..+1.2; that span,
// widened to the nearest 0.05, is cut into 9 equal bands named after the familiar
// rainbow chart. Band lo/hi are log10 offsets from the fit line.
const RAINBOW_NAMES = ["Fire sale", "Buy", "Accumulate", "Still cheap", "Hold", "Is this a bubble?", "FOMO", "Sell", "Maximum bubble"];
function rainbowFit(t, price) {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  const pts = [];
  for (let i = 0; i < t.length; i++) {
    const days = (t[i] - RAINBOW_EPOCH) / DAY;
    if (price[i] === null || price[i] <= 0 || days < 1) continue;
    const x = Math.log(days);
    const y = Math.log10(price[i]);
    pts.push([x, y]);
    n++;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  if (n < 2) return null;
  const a = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const b = (sy - a * sx) / n;
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, y] of pts) {
    const r = y - (a * x + b);
    if (r < lo) lo = r;
    if (r > hi) hi = r;
  }
  lo = Math.floor(lo / 0.05) * 0.05;
  hi = Math.ceil(hi / 0.05) * 0.05;
  const step = (hi - lo) / RAINBOW_NAMES.length;
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  return {
    a: Number(a.toPrecision(10)),
    b: Number(b.toPrecision(10)),
    epoch: RAINBOW_EPOCH,
    bands: RAINBOW_NAMES.map((name, k) => ({ name, lo: r4(lo + k * step), hi: r4(lo + (k + 1) * step) })),
  };
}

// Indices to keep: every day in the newest DAILY_WINDOW_DAYS, Mondays before that.
function sampleIndices(t) {
  if (!t.length) return [];
  const cutoff = t[t.length - 1] - DAILY_WINDOW_DAYS * DAY;
  const keep = [];
  for (let i = 0; i < t.length; i++) {
    // 1970-01-01 was a Thursday, so day number % 7 === 4 is a Monday.
    if (t[i] >= cutoff || Math.floor(t[i] / DAY) % 7 === 4) keep.push(i);
  }
  return keep;
}

// Assemble the /api/onchain payload.
// extra: { fng: Map|null, fngReason, bgeo: { [key]: { map: Map|null, reason } } }
function buildPayload(asset, rows, extra = {}) {
  const cm = parseCoinMetrics(rows);
  if (!cm.t.length) throw new Error("Coin Metrics returned no priced rows");
  const daily = deriveSeries(cm);
  const missing = {};
  const sources = {};
  const series = {};
  const naReason = asset === "btc" ? null : `Not applicable to ${asset.toUpperCase()}`;

  for (const k of CM_KEYS) {
    if (naReason && BTC_ONLY.includes(k)) missing[k] = naReason;
    else if (daily[k].every((v) => v === null)) missing[k] = "Coin Metrics returned no data for this series";
    else {
      series[k] = daily[k];
      sources[k] = CM_SOURCE;
    }
  }

  const fromMap = (map) => cm.t.map((d) => (map.has(d) ? map.get(d) : null));
  if (extra.fng && extra.fng.size) {
    series.fng = fromMap(extra.fng);
    sources.fng = FNG_SOURCE;
  } else missing.fng = extra.fngReason || "Fear & Greed index is unavailable right now";

  for (const k of Object.keys(BGEO)) {
    if (naReason) {
      missing[k] = naReason;
      continue;
    }
    const got = extra.bgeo && extra.bgeo[k];
    const col = got && got.map && got.map.size ? fromMap(got.map) : null;
    if (col && col.some((v) => v !== null)) {
      series[k] = col;
      sources[k] = BG_SOURCE;
    } else missing[k] = (got && got.reason) || "BGeometrics returned no data for this series";
  }

  const keep = sampleIndices(cm.t);
  const s = {};
  for (const [k, col] of Object.entries(series)) s[k] = keep.map((i) => round5(col[i]));

  const body = {
    asset,
    updated: new Date(cm.t[cm.t.length - 1] * 1000).toISOString().replace(".000Z", "Z"),
    t: keep.map((i) => cm.t[i]),
    s,
  };
  if (asset === "btc") {
    body.rainbow = rainbowFit(cm.t, cm.price);
    sources.rainbow = `${CM_SOURCE} (log regression fit)`;
  } else missing.rainbow = naReason;
  body.sources = sources;
  body.missing = missing;
  return body;
}

module.exports = {
  DAY,
  BGEO,
  RAINBOW_EPOCH,
  round5,
  sma,
  expandingStd,
  parseCoinMetrics,
  deriveSeries,
  parseFng,
  parseBgeo,
  rainbowFit,
  sampleIndices,
  buildPayload,
};
