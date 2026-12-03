// api/onchain.js -- Vercel serverless function: GET /api/onchain?asset=btc|eth
// On-chain valuation metrics. Coin Metrics Community (price, market cap, supply, MVRV,
// issuance, hash rate) drives every derived series; alternative.me adds Fear & Greed;
// BGeometrics adds SOPR, RHODL and Reserve Risk for BTC. Cached 6 h in memory and at the edge.
"use strict";

const { BGEO, parseFng, parseBgeo, buildPayload } = require("./_onchain-core.js");

const TIMEOUT_MS = 8000;
const CACHE_MS = 6 * 3600 * 1000;
const UA = "PulseTerminal/2.0 (+https://pulse-terminal.vercel.app)";
const ASSETS = {
  btc: { start: "2009-01-01", metrics: "PriceUSD,CapMrktCurUSD,SplyCur,CapMVRVCur,IssTotUSD,HashRate" },
  eth: { start: "2015-07-30", metrics: "PriceUSD,CapMrktCurUSD,SplyCur,CapMVRVCur,IssTotUSD" },
};

const cache = new Map(); // asset -> { at, body }
const inflight = new Map(); // asset -> Promise<body>
const lastBgeo = new Map(); // key -> last good Map, reused when BGeometrics is rate limited
const BGEO_BACKOFF_MS = 3600 * 1000; // free tier allows 10 calls/hour: after a 429, wait an hour
let bgeoBlockedUntil = 0;

class HttpError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function getJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": UA, accept: "application/json" } });
    if (!res.ok) throw new HttpError(res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCoinMetrics(asset) {
  const { start, metrics } = ASSETS[asset];
  let url =
    "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics" +
    `?assets=${asset}&metrics=${metrics}&frequency=1d&page_size=10000&start_time=${start}`;
  const rows = [];
  for (let page = 0; url && page < 10; page++) {
    const json = await getJson(url);
    rows.push(...(json.data || []));
    url = json.next_page_url || null;
  }
  return rows;
}

function bgeoReason(err) {
  if (err && err.status === 429) return "BGeometrics free limit reached; retrying later";
  if (err && err.name === "AbortError") return "BGeometrics timed out; retrying later";
  return "BGeometrics is unavailable right now";
}

async function fetchBgeo(key) {
  const { path, field } = BGEO[key];
  const prev = lastBgeo.get(key);
  // ONCHAIN_SKIP_BGEO=1 keeps local runs from spending the small free quota.
  if (process.env.ONCHAIN_SKIP_BGEO === "1") return { map: null, reason: "BGeometrics is turned off in this environment" };
  if (Date.now() < bgeoBlockedUntil) return prev ? { map: prev } : { map: null, reason: bgeoReason({ status: 429 }) };
  try {
    const map = parseBgeo(await getJson(`https://bitcoin-data.com/v1/${path}`), field);
    if (!map.size) throw new Error("empty");
    lastBgeo.set(key, map);
    return { map };
  } catch (err) {
    if (err && err.status === 429) bgeoBlockedUntil = Date.now() + BGEO_BACKOFF_MS;
    return prev ? { map: prev } : { map: null, reason: bgeoReason(err) };
  }
}

async function load(asset) {
  const bgKeys = asset === "btc" ? Object.keys(BGEO) : [];
  const [cm, fng, ...bg] = await Promise.allSettled([
    fetchCoinMetrics(asset),
    getJson("https://api.alternative.me/fng/?limit=0"),
    ...bgKeys.map(fetchBgeo),
  ]);
  if (cm.status !== "fulfilled") throw cm.reason;
  const bgeo = {};
  bgKeys.forEach((k, i) => (bgeo[k] = bg[i].value));
  return buildPayload(asset, cm.value, {
    fng: fng.status === "fulfilled" ? parseFng(fng.value) : null,
    fngReason: fng.status === "fulfilled" ? null : "Fear & Greed index is unavailable right now",
    bgeo,
  });
}

async function getOnchain(asset) {
  const hit = cache.get(asset);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.body;
  if (!inflight.has(asset)) {
    const p = load(asset)
      .then((body) => {
        cache.set(asset, { at: Date.now(), body });
        return body;
      })
      .catch((err) => {
        if (hit) return hit.body; // upstream down: serve the last good payload
        throw err;
      })
      .finally(() => inflight.delete(asset));
    inflight.set(asset, p);
  }
  return inflight.get(asset);
}

function send(res, status, body, cacheable) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  if (cacheable) res.setHeader("cache-control", "public, s-maxage=21600, stale-while-revalidate=86400");
  res.end(JSON.stringify(body));
}

module.exports = async function handler(req, res) {
  const url = new URL(req.url, "http://localhost");
  const asset = String(url.searchParams.get("asset") || "btc").toLowerCase();
  if (!ASSETS[asset]) return send(res, 400, { error: `Unsupported asset "${asset}". Use btc or eth.` });
  try {
    send(res, 200, await getOnchain(asset), true);
  } catch (err) {
    send(res, 502, { error: "On-chain data is unavailable right now." });
  }
};
