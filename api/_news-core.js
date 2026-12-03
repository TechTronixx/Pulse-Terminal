// api/_news-core.js -- RSS parsing and keyword sentiment for /api/news.
// Pure functions (no network) so they can be unit-tested. Files starting with "_"
// inside api/ are not deployed as routes by Vercel.
"use strict";

const FEEDS = [
  { source: "CoinDesk", url: "https://www.coindesk.com/arc/outboundfeeds/rss" },
  { source: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  { source: "Decrypt", url: "https://decrypt.co/feed" },
  { source: "Bitcoin.com", url: "https://news.bitcoin.com/feed/" },
];

// Case-insensitive names, case-sensitive tickers (avoids matching "link", "ada", "sol").
const COINS = {
  BTC: { names: /\bbitcoin\b/i, ticker: /\bBTC\b/ },
  ETH: { names: /\b(ethereum|ether)\b/i, ticker: /\bETH\b/ },
  SOL: { names: /\bsolana\b/i, ticker: /\bSOL\b/ },
  BNB: { names: /\b(bnb chain|binance coin)\b/i, ticker: /\bBNB\b/ },
  DOGE: { names: /\bdogecoin\b/i, ticker: /\bDOGE\b/ },
  XRP: { names: /\bripple\b/i, ticker: /\bXRP\b/ },
  ADA: { names: /\bcardano\b/i, ticker: /\bADA\b/ },
  LINK: { names: /\bchainlink\b/i, ticker: /\bLINK\b/ },
  HYPE: { names: /\bhyperliquid\b/i, ticker: /\bHYPE\b/ },
  SUI: { names: /\bsui (network|blockchain|price|token)\b/i, ticker: /\bSUI\b/ },
  AVAX: { names: /\bavalanche\b/i, ticker: /\bAVAX\b/ },
  LTC: { names: /\blitecoin\b/i, ticker: /\bLTC\b/ },
  TRX: { names: /\btron\b/i, ticker: /\bTRX\b/ },
  PEPE: { names: /\bpepe\b/i, ticker: /\bPEPE\b/ },
  ZEC: { names: /\bzcash\b/i, ticker: /\bZEC\b/ },
  NEAR: { names: /\bnear (protocol|foundation|token)\b/i, ticker: /(\$NEAR\b|\bNEAR (price|token)\b)/ },
  BCH: { names: /\bbitcoin cash\b/i, ticker: /\bBCH\b/ },
  XLM: { names: /\bstellar (network|lumens?|development foundation)\b/i, ticker: /\bXLM\b/ },
  UNI: { names: /\buniswap\b/i, ticker: /(\$UNI\b|\bUNI (token|price)\b)/ },
  HBAR: { names: /\bhedera\b/i, ticker: /\bHBAR\b/ },
  SHIB: { names: /\bshiba inu\b/i, ticker: /\bSHIB\b/ },
  TAO: { names: /\bbittensor\b/i, ticker: /(\$TAO\b|\bTAO (token|price)\b)/ },
  QNT: { names: /\bquant network\b/i, ticker: /\bQNT\b/ },
  AAVE: { names: /\baave\b/i, ticker: /\bAAVE\b/ },
  ENA: { names: /\bethena\b/i, ticker: /(\$ENA\b|\bENA (token|price)\b)/ },
  ONDO: { names: /\bondo (finance|token)\b/i, ticker: /\bONDO\b/ },
  DOT: { names: /\bpolkadot\b/i, ticker: /(\$DOT\b|\bDOT (token|price)\b)/ },
  ICP: { names: /\b(internet computer|dfinity)\b/i, ticker: /\bICP\b/ },
  ALGO: { names: /\balgorand\b/i, ticker: /\bALGO\b/ },
  WLD: { names: /\bworldcoin\b/i, ticker: /\bWLD\b/ },
  ETC: { names: /\bethereum classic\b/i, ticker: /(\$ETC\b|\bETC (token|price)\b)/ },
  ARB: { names: /\barbitrum\b/i, ticker: /(\$ARB\b|\bARB (token|price)\b)/ },
  JUP: { names: /\bjupiter (exchange|dex|aggregator|token)\b/i, ticker: /\bJUP\b/ },
  POL: { names: /\bpolygon (network|labs|pos|token)\b|\bmatic\b/i, ticker: /(\$POL\b|\bPOL (token|price)\b)/ },
  RENDER: { names: /\brender (network|token)\b/i, ticker: /(\$RENDER\b|\bRNDR\b)/ },
  INJ: { names: /\binjective\b/i, ticker: /\bINJ\b/ },
  ATOM: { names: /\bcosmos (hub|network|ecosystem)\b/i, ticker: /(\$ATOM\b|\bATOM (token|price)\b)/ },
  STX: { names: /\bstacks (network|blockchain|token)\b/i, ticker: /\bSTX\b/ },
  FIL: { names: /\bfilecoin\b/i, ticker: /(\$FIL\b|\bFIL (token|price)\b)/ },
  DASH: { names: /\bdash (coin|network|token|price)\b/i, ticker: /\$DASH\b/ },
  APT: { names: /\baptos\b/i, ticker: /(\$APT\b|\bAPT (token|price)\b)/ },
  TIA: { names: /\bcelestia\b/i, ticker: /(\$TIA\b|\bTIA (token|price)\b)/ },
  FET: { names: /\b(fetch\.ai|artificial superintelligence alliance)\b/i, ticker: /\bFET\b/ },
  CRV: { names: /\bcurve (finance|dao)\b/i, ticker: /\bCRV\b/ },
  SEI: { names: /\bsei (network|blockchain|token|price)\b/i, ticker: /\$SEI\b/ },
  PENDLE: { names: /\bpendle\b/i, ticker: /\bPENDLE\b/ },
  LDO: { names: /\blido\b/i, ticker: /\bLDO\b/ },
  OP: { names: /\boptimism (network|foundation|collective|mainnet|superchain)\b|\bop mainnet\b/i, ticker: /(\$OP\b|\bOP (token|price)\b)/ },
  WIF: { names: /\bdogwifhat\b/i, ticker: /(\$WIF\b|\bWIF (token|price)\b)/ },
  VET: { names: /\bvechain\b/i, ticker: /(\$VET\b|\bVET (token|price)\b)/ },
  XTZ: { names: /\btezos\b/i, ticker: /(\$XTZ\b|\bXTZ (token|price)\b)/ },
  SKY: { names: /\b(sky (protocol|token|chain)|makerdao|maker dao)\b/i, ticker: /(\$SKY\b|\bSKY (token|price)\b)/ },
  NEO: { names: /\bneo (protocol|token|smart economy)\b/i, ticker: /(\$NEO\b|\bNEO (token|price)\b)/ },
  IOTA: { names: /\biota (foundation|token|price|network)\b/i, ticker: /(\$IOTA\b|\bIOTA (token|price)\b)/ },
  GALA: { names: /\bgala (games|token|price)\b/i, ticker: /(\$GALA\b|\bGALA (token|price)\b)/ },
  SAND: { names: /\b(sandbox|the sandbox)\b/i, ticker: /(\$SAND\b|\bSAND (token|price)\b)/ },
  MANA: { names: /\bdecentraland\b/i, ticker: /(\$MANA\b|\bMANA (token|price)\b)/ },
  AXS: { names: /\baxie infinity\b/i, ticker: /(\$AXS\b|\bAXS (token|price)\b)/ },
  APE: { names: /\bapecoin\b/i, ticker: /(\$APE\b|\bAPE (token|price)\b)/ },
  GRT: { names: /\bthe graph\b/i, ticker: /(\$GRT\b|\bGRT (token|price)\b)/ },
  RUNE: { names: /\bthorchain\b/i, ticker: /(\$RUNE\b|\bRUNE (token|price)\b)/ },
  FLOW: { names: /\bflow (blockchain|network|token|price)\b/i, ticker: /(\$FLOW\b|\bFLOW (token|price)\b)/ },
  DYDX: { names: /\bdydx\b/i, ticker: /\bDYDX\b/ },
  COMP: { names: /\bcompound (finance|protocol|token)\b/i, ticker: /(\$COMP\b|\bCOMP (token|price)\b)/ },
  SNX: { names: /\bsynthetix\b/i, ticker: /\bSNX\b/ },
  EGLD: { names: /\b(multiversx|elrond)\b/i, ticker: /(\$EGLD\b|\bEGLD (token|price)\b)/ },
  ROSE: { names: /\boasis (network|protocol|foundation)\b/i, ticker: /(\$ROSE\b|\bROSE (token|price)\b)/ },
};

// Stocks and commodities: per-symbol Yahoo Finance RSS (every item is about the symbol).
const { LIST } = require("../js/instruments.js");
const YAHOO = Object.fromEntries(LIST.filter((i) => i.group !== "crypto" && i.news).map((i) => [i.id, i.news]));
// Yahoo per-symbol feeds include loosely related stories; keep the ones that name the market.
const NAME_WORDS = {
  SPY: /\b(s&p|s&amp;p|sp ?500|stocks?|wall street|equities)\b/i,
  QQQ: /\b(nasdaq|tech stocks|big tech)\b/i,
  GOOGL: /\b(alphabet|google)\b/i,
  META: /\b(meta|facebook|instagram|zuckerberg)\b/i,
  MSTR: /\b(strategy|microstrategy|saylor)\b/i,
  XAU: /\bgold\b/i,
  XAG: /\bsilver\b/i,
  CL: /\b(oil|crude|wti|opec)\b/i,
  BZ: /\b(oil|crude|brent|opec)\b/i,
  NATGAS: /\b(natural gas|lng|gas prices)\b/i,
  COPPER: /\bcopper\b/i,
  XPT: /\bplatinum\b/i,
};
for (const it of LIST) {
  if (it.group !== "stocks" || NAME_WORDS[it.id]) continue;
  const word = it.name.split(" ")[0].replace(/[^A-Za-z]/g, "");
  NAME_WORDS[it.id] = new RegExp(`\\b${word}\\b`, "i");
}
const yahooFeed = (sym) => ({
  source: "Yahoo Finance",
  url: `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(sym)}&region=US&lang=en-US`,
});

const BULLISH = [
  "surge", "surges", "surged", "soar", "soars", "soared", "rally", "rallies", "rallied", "jump", "jumps", "jumped",
  "gain", "gains", "gained", "rise", "rises", "rising", "rose", "climb", "climbs", "climbed", "record high", "all-time high",
  "bull", "bullish", "breakout", "breaks out", "approve", "approves", "approved", "approval", "inflow", "inflows",
  "adopt", "adopts", "adoption", "accumulate", "accumulates", "accumulation", "upgrade", "partnership", "rebound",
  "rebounds", "recover", "recovers", "recovery", "outperform", "outperforms", "buying", "buys", "boost", "boosts",
  "optimism", "optimistic", "milestone", "green",
];
const BEARISH = [
  "plunge", "plunges", "plunged", "crash", "crashes", "crashed", "drop", "drops", "dropped", "fall", "falls", "fell",
  "slump", "slumps", "tumble", "tumbles", "tumbled", "sink", "sinks", "sank", "decline", "declines", "declined",
  "bear", "bearish", "sell-off", "selloff", "selling", "liquidation", "liquidations", "liquidated", "hack", "hacked",
  "exploit", "exploited", "lawsuit", "sues", "sued", "ban", "bans", "banned", "outflow", "outflows", "fraud", "scam",
  "warning", "warns", "fear", "fears", "dump", "dumps", "dumped", "reject", "rejects", "rejected", "investigation",
  "crackdown", "losses", "loses", "lost", "slide", "slides", "weak", "weakness", "red", "capitulation", "panic",
  "breach", "breached", "vanishes", "threat", "threatens", "hike", "plummets", "slips", "stolen", "drain", "drained",
];
const NEGATIONS = new Set(["not", "no", "never", "without", "fails", "failed"]);

function decodeEntities(s) {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

const stripTags = (s) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? stripTags(decodeEntities(m[1])) : "";
}

function parseRss(xml, source) {
  const items = [];
  const re = /<item[\s>][\s\S]*?<\/item>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const block = m[0];
    const title = tag(block, "title");
    let url = tag(block, "link");
    if (!url) {
      const g = block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i);
      url = g ? stripTags(decodeEntities(g[1])) : "";
    }
    const published = Date.parse(tag(block, "pubDate")) || 0;
    const description = tag(block, "description").slice(0, 400);
    if (!title || !/^https?:\/\//.test(url)) continue;
    items.push({ title, url, source, published, description });
  }
  return items;
}

function countTerms(words, text, list) {
  let n = 0;
  for (const term of list) {
    if (term.includes(" ") || term.includes("-")) {
      if (text.includes(term)) n++;
      continue;
    }
    for (let i = 0; i < words.length; i++) {
      if (words[i] !== term) continue;
      const negated = NEGATIONS.has(words[i - 1]) || NEGATIONS.has(words[i - 2]);
      n += negated ? -1 : 1;
    }
  }
  return n;
}

// Keyword score in [-1, 1]: (bullish - bearish) / (bullish + bearish).
function scoreHeadline(text) {
  const lower = String(text).toLowerCase();
  const words = lower.split(/[^a-z0-9'-]+/).filter(Boolean);
  const pos = countTerms(words, lower, BULLISH);
  const neg = countTerms(words, lower, BEARISH);
  const p = Math.max(0, pos) + Math.max(0, -neg);
  const n = Math.max(0, neg) + Math.max(0, -pos);
  if (p + n === 0) return 0;
  return (p - n) / (p + n);
}

const tagOf = (score) => (score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral");

function mentions(coin, text) {
  const c = COINS[coin];
  if (c) return c.names.test(text) || c.ticker.test(text);
  const w = NAME_WORDS[coin];
  return !!w && (w.test(text) || new RegExp(`\\b${coin}\\b`).test(text));
}

// Merge feeds, dedupe, score, and pick coin-specific items (topped up with general market news).
function buildNews(feedItems, coin, now, limit = 20, specificOnly = false) {
  const seen = new Set();
  const all = [];
  for (const it of feedItems) {
    const key = it.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const text = `${it.title}. ${it.description || ""}`;
    const score = scoreHeadline(it.title) * 0.7 + scoreHeadline(it.description || "") * 0.3;
    all.push({
      title: it.title,
      url: it.url,
      source: it.source,
      published: it.published,
      score: Math.round(score * 100) / 100,
      tag: tagOf(score),
      coinSpecific: mentions(coin, text),
    });
  }
  all.sort((a, b) => b.published - a.published);
  const specific = all.filter((x) => x.coinSpecific);
  const general = all.filter((x) => !x.coinSpecific);
  const items = specific.slice(0, limit);
  for (const g of specificOnly ? [] : general) {
    if (items.length >= Math.max(8, Math.min(limit, specific.length + 6))) break;
    items.push(g);
  }
  items.sort((a, b) => b.published - a.published);

  // Summary over the last 24h, coin-specific items weighted 2x.
  const dayAgo = now - 86400000;
  let w = 0;
  let s = 0;
  const counts = { bullish: 0, bearish: 0, neutral: 0 };
  for (const it of items) {
    counts[it.tag]++;
    if (it.published && it.published < dayAgo) continue;
    const wt = it.coinSpecific ? 2 : 1;
    w += wt;
    s += it.score * wt;
  }
  return {
    coin,
    updated: now,
    items,
    summary: { ...counts, score: w ? Math.round((s / w) * 100) / 100 : 0, sample: items.length },
  };
}

module.exports = { FEEDS, COINS, YAHOO, yahooFeed, parseRss, scoreHeadline, tagOf, mentions, buildNews, decodeEntities };
