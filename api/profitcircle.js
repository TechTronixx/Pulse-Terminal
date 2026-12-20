// api/profitcircle.js -- Vercel serverless function: GET /api/profitcircle
// Mr. P (@ProfitCircle_) BTC cycle playbook: Coin Metrics price/MVRV history drives the
// cycle models (350W/50W SMA, log regression reset band, quarterly candles, lowest
// weekly open, halving clock) and Yahoo Finance + FRED + Binance + CoinGecko add the
// cross-asset reads (DXY, S&P 500, 10Y yield, silver, BTC/GBP, dominance, alt/BTC).
// Cached 1 h in memory and at the edge.
"use strict";

const {
  ALT_BASKET,
  CG_ALT_IDS,
  parseYahooChart,
  parseFredCsv,
  parseBinanceKlines,
  parseCoingeckoAlts,
  buildProfile,
} = require("./_profitcircle-core.js");

const TIMEOUT_MS = 8000;
const CACHE_MS = 3600 * 1000;
const UA = "Mozilla/5.0 (compatible; PulseTerminal/2.0; +https://pulse-terminal.vercel.app)";
const CM_URL =
  "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics" +
  "?assets=btc&metrics=PriceUSD,CapMrktCurUSD,SplyCur,CapMVRVCur&frequency=1d&page_size=10000&start_time=2010-07-01";

let cache = null; // { at, body }
let inflight = null;
let lastGood = null; // last good payload, served if upstream is down

async function getText(url, accept) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": UA, accept: accept || "application/json" } });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}
async function getJson(url) {
  const text = await getText(url, "application/json");
  return JSON.parse(text);
}

async function fetchCoinMetrics() {
  const rows = [];
  let url = CM_URL;
  for (let page = 0; url && page < 10; page++) {
    const json = await getJson(url);
    rows.push(...(json.data || []));
    url = json.next_page_url || null;
  }
  if (!rows.length) throw new Error("Coin Metrics returned no rows");
  return rows;
}

// Yahoo chart with a FRED CSV fallback (same underlying series, daily).
async function fetchMacro(yahooSymbol, fredId) {
  try {
    const s = parseYahooChart(await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${yahooSymbol}?range=2y&interval=1d`));
    if (s && s.length) return s;
  } catch (_) {}
  if (fredId) {
    try {
      const s = parseFredCsv(await getText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${fredId}`, "text/csv"));
      if (s && s.length) return s;
    } catch (_) {}
  }
  return null;
}

async function fetchSilver() {
  // COMEX silver (Yahoo SI=F) first: the Binance XAGUSDT perp trades at a sizeable basis
  // some months (30d move differed by ~8 points in Dec 2026), which would flip the read.
  try {
    const s = parseYahooChart(await getJson("https://query1.finance.yahoo.com/v8/finance/chart/SI%3DF?range=2y&interval=1d"));
    if (s && s.length) return s;
  } catch (_) {}
  try {
    const rows = parseBinanceKlines(
      await getJson("https://fapi.binance.com/fapi/v1/klines?symbol=XAGUSDT&interval=1d&limit=500"),
    );
    if (rows && rows.length) return rows.map((k) => ({ t: k.t, v: k.close }));
  } catch (_) {}
  return null;
}

async function fetchBtcGbp() {
  const yahoo = await fetchMacro("BTC-GBP", null);
  if (yahoo) return yahoo;
  try {
    const rows = parseBinanceKlines(await getJson("https://api.binance.com/api/v3/klines?symbol=BTCGBP&interval=1d&limit=500"));
    if (rows && rows.length) return rows.map((k) => ({ t: k.t, v: k.close }));
  } catch (_) {}
  return null;
}

async function fetchAlts() {
  const out = {};
  const jobs = ALT_BASKET.map((id) =>
    getJson(`https://api.binance.com/api/v3/klines?symbol=${id}USDT&interval=1d&limit=31`)
      .then((rows) => {
        out[id] = parseBinanceKlines(rows);
      })
      .catch(() => {}),
  );
  await Promise.all(jobs);
  return out;
}

async function fetchGeckoAlts() {
  try {
    const url = `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${CG_ALT_IDS}&price_change_percentage=7d,30d&per_page=20&page=1`;
    return parseCoingeckoAlts(await getJson(url));
  } catch (_) {
    return null;
  }
}

async function fetchBtcKlines() {
  try {
    return parseBinanceKlines(await getJson("https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=31"));
  } catch (_) {
    return null;
  }
}

async function load() {
  const [cm, dxy, spx, teny, btcgbp, silver, dominance, altKlines, btcKlines, altGecko] = await Promise.allSettled([
    fetchCoinMetrics(),
    fetchMacro("DX-Y.NYB", null), // ICE DXY only; the FRED broad index is a different series
    fetchMacro("%5EGSPC", "SP500"),
    fetchMacro("%5ETNX", "DGS10"),
    fetchBtcGbp(),
    fetchSilver(),
    getJson("https://api.coingecko.com/api/v3/global").then((j) => {
      const v = j && j.data && j.data.market_cap_percentage && j.data.market_cap_percentage.btc;
      return typeof v === "number" ? v : null;
    }),
    fetchAlts(),
    fetchBtcKlines(),
    fetchGeckoAlts(),
  ]);
  if (cm.status !== "fulfilled") throw cm.reason;
  const val = (r) => (r.status === "fulfilled" ? r.value : null);
  return buildProfile(cm.value, {
    series: { dxy: val(dxy), spx: val(spx), teny: val(teny), btcgbp: val(btcgbp), silver: val(silver) },
    dominance: val(dominance),
    altKlines: val(altKlines),
    btcKlines: val(btcKlines),
    altGecko: val(altGecko),
  });
}

async function getProfile() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.body;
  if (!inflight) {
    inflight = load()
      .then((body) => {
        cache = { at: Date.now(), body };
        lastGood = body;
        return body;
      })
      .catch((err) => {
        if (lastGood) return lastGood;
        throw err;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

function send(res, status, body, cacheable) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  if (cacheable) res.setHeader("cache-control", "public, s-maxage=3600, stale-while-revalidate=86400");
  res.end(JSON.stringify(body));
}

module.exports = async function handler(req, res) {
  if (req.method && req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "Method not allowed" }, false);
  try {
    send(res, 200, await getProfile(), true);
  } catch (err) {
    send(res, 502, { error: "Mr. P model data is unavailable right now." }, false);
  }
};
