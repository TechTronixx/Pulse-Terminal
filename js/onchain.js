// js/onchain.js -- On-chain metric reads for BTC and ETH (data from /api/onchain).
// Pure functions; browser global `PulseOnchainMetrics`, Node `require("./js/onchain.js")`.
// These are cycle/value reads: a low valuation reads "bull" (accumulation zone), an extreme
// valuation reads "bear" (overheated). Each read also carries a score in [-1, 1] that
// `cycle()` averages. Levels come from widely shared public charts and are approximate.
(function (global) {
  "use strict";

  const DAY = 86400;
  const BOTH = ["btc", "eth"];
  const BTC = ["btc"];
  const CM = "Coin Metrics Community";
  const BG = "BGeometrics";

  // Zones are checked in order; the first with `v < below` wins (the last has no `below`).
  // `levelsOn` names the quantity the levels apply to when it is not the series itself.
  const META = {
    rp: {
      name: "Realized Price",
      short: "RP",
      assets: BOTH,
      unit: "$",
      help: "The average price at which every coin last moved on-chain, a rough cost basis for all holders. Price below it means the average holder is at a loss, which has marked cycle lows. The 0.7× band has caught the deepest bottoms.",
      levelsOn: "price / realized price",
      levels: [
        { v: 0.7, label: "0.7× band: deep value", tone: "bull" },
        { v: 1, label: "Realized price: holders break even", tone: "bull" },
        { v: 2.4, label: "2.4×: getting rich", tone: "neutral" },
        { v: 3.5, label: "3.5×: past tops", tone: "bear" },
      ],
      source: CM,
    },
    mvrv: {
      name: "MVRV Ratio",
      short: "MVRV",
      assets: BOTH,
      unit: "x",
      help: "Market value divided by realized value, so how far price sits above what holders paid on average. Below 1 the average holder is at a loss. Past cycle tops came above 3.5.",
      levels: [
        { v: 1, label: "Below 1: undervalued", tone: "bull" },
        { v: 2.4, label: "1 to 2.4: fair value", tone: "neutral" },
        { v: 3.5, label: "Above 3.5: overheated", tone: "bear" },
      ],
      source: CM,
    },
    mvrvZ: {
      name: "MVRV Z-Score",
      short: "MVRV-Z",
      assets: BOTH,
      unit: "ratio",
      help: "The gap between market value and realized value, measured in standard deviations of market value up to that day. Below 0 has lined up with cycle lows. Above 7 has lined up with cycle tops.",
      levels: [
        { v: 0, label: "Below 0: undervalued", tone: "bull" },
        { v: 3, label: "Above 3: elevated", tone: "neutral" },
        { v: 7, label: "Above 7: overheated", tone: "bear" },
      ],
      source: CM,
    },
    nupl: {
      name: "Net Unrealized Profit/Loss",
      short: "NUPL",
      assets: BOTH,
      unit: "ratio",
      help: "The share of market value that is paper profit (negative means paper loss). It moves through cycle phases: capitulation below 0, then hope, optimism, belief, and euphoria above 0.75.",
      levels: [
        { v: 0, label: "Below 0: capitulation", tone: "bull" },
        { v: 0.25, label: "0 to 0.25: hope", tone: "bull" },
        { v: 0.5, label: "0.25 to 0.5: optimism", tone: "neutral" },
        { v: 0.75, label: "0.5 to 0.75: belief", tone: "neutral" },
        { v: 1, label: "Above 0.75: euphoria", tone: "bear" },
      ],
      source: CM,
    },
    sopr: {
      name: "Spent Output Profit Ratio",
      short: "SOPR",
      assets: BTC,
      unit: "ratio",
      help: "Sale price divided by purchase price for coins moved that day, shown as a 7-day average. Below 1 sellers are taking losses, which tends to happen near lows. Above 1 they are selling in profit.",
      levels: [{ v: 1, label: "1: sellers break even", tone: "neutral" }],
      source: BG,
    },
    pi: {
      name: "Pi Cycle Top",
      short: "Pi Cycle",
      assets: BOTH,
      unit: "ratio",
      help: "Compares the 111-day average price with twice the 350-day average. When the faster line reaches the slower one (ratio 1), it has flagged past BTC tops within days. Below 0.7 the market is far from that signal.",
      levelsOn: "111-day average / (2 × 350-day average)",
      levels: [
        { v: 0.7, label: "Below 0.7: cool", tone: "neutral" },
        { v: 1, label: "1: top signal", tone: "bear" },
      ],
      source: CM,
    },
    mayer: {
      name: "Mayer Multiple",
      short: "Mayer",
      assets: BOTH,
      unit: "x",
      help: "Price divided by its 200-day average. Below 0.8 price is well under its long trend, which has been a good time to buy. Above 2.4 it has been stretched.",
      levels: [
        { v: 0.8, label: "Below 0.8: deep value", tone: "bull" },
        { v: 1, label: "1: at the 200-day average", tone: "neutral" },
        { v: 2.4, label: "Above 2.4: stretched", tone: "bear" },
      ],
      source: CM,
    },
    puell: {
      name: "Puell Multiple",
      short: "Puell",
      assets: BOTH,
      unit: "x",
      help: "Daily value of newly issued coins divided by its one-year average. Low readings mean miners earn little and some sell less or shut down, which has marked lows. High readings mean miners are flush and often sell.",
      levels: [
        { v: 0.5, label: "Below 0.5: low issuance value", tone: "bull" },
        { v: 1, label: "1: normal", tone: "neutral" },
        { v: 4, label: "Above 4: miners flush", tone: "bear" },
      ],
      source: CM,
    },
    wma200: {
      name: "200-Week Moving Average",
      short: "200W MA",
      assets: BOTH,
      unit: "$",
      help: "The average price over the last 200 weeks (about four years). BTC has rarely closed far below it, so it acts as a long-run floor. Price near or under it has been a value zone.",
      levelsOn: "price / 200-week average",
      levels: [
        { v: 1, label: "Below 1: under the 200-week average", tone: "bull" },
        { v: 1.5, label: "Up to 1.5: near the floor", tone: "neutral" },
        { v: 3, label: "Above 3: far above the floor", tone: "bear" },
      ],
      source: CM,
    },
    rainbow: {
      name: "Rainbow Chart",
      short: "Rainbow",
      assets: BTC,
      unit: "$",
      help: "A log curve fitted to all BTC price history, with colored bands above and below it. Lower bands have been cheap relative to the long trend, upper bands expensive. It is a rough guide fitted after the fact, not a forecast.",
      levelsOn: "band name",
      levels: [
        { v: 0, label: "Fire sale to Accumulate: cheap", tone: "bull" },
        { v: 3, label: "Still cheap to Is this a bubble?: middle", tone: "neutral" },
        { v: 6, label: "FOMO to Maximum bubble: expensive", tone: "bear" },
      ],
      source: `${CM} (log regression fit)`,
    },
    fng: {
      name: "Fear & Greed Index",
      short: "F&G",
      assets: BOTH,
      unit: "index",
      help: "A 0 to 100 crypto sentiment score built from volatility, momentum, social posts and other inputs. It covers the whole crypto market, not just this coin. Extreme fear has often been a better time to buy than extreme greed.",
      levels: [
        { v: 25, label: "Below 25: extreme fear", tone: "bull" },
        { v: 50, label: "50: neutral", tone: "neutral" },
        { v: 75, label: "Above 75: extreme greed", tone: "bear" },
      ],
      source: "alternative.me",
    },
    hash: {
      name: "Hash Ribbons",
      short: "Hash Ribbons",
      assets: BTC,
      unit: "ratio",
      help: "Compares the 30-day and 60-day averages of mining hash rate. When the 30-day falls below the 60-day, miners are shutting machines off (capitulation). The cross back above has been a buy signal.",
      levelsOn: "30-day / 60-day hash rate average",
      levels: [{ v: 1, label: "Below 1: miner capitulation", tone: "neutral" }],
      source: CM,
    },
    rhodl: {
      name: "RHODL Ratio",
      short: "RHODL",
      assets: BTC,
      unit: "index",
      help: "Compares the value held in coins moved in the last week with coins held one to two years. Low readings mean long-term holders dominate, as at cycle lows. Levels follow the common 1k / 10k / 50k chart bands and are approximate; recent peaks have printed lower each cycle.",
      levels: [
        { v: 1000, label: "Below 1k: accumulation", tone: "bull" },
        { v: 10000, label: "Above 10k: late cycle", tone: "bear" },
        { v: 50000, label: "Above 50k: cycle top zone", tone: "bear" },
      ],
      source: BG,
    },
    reserveRisk: {
      name: "Reserve Risk",
      short: "Reserve Risk",
      assets: BTC,
      unit: "ratio",
      help: "Price relative to how strongly long-term holders keep holding. Low readings mean holders are confident while price is low, a good risk/reward to buy. Levels follow the common chart bands (green below 0.0026, red above 0.02) and are approximate.",
      levels: [
        { v: 0.0026, label: "Below 0.0026: attractive", tone: "bull" },
        { v: 0.02, label: "Above 0.02: past tops", tone: "bear" },
      ],
      source: BG,
    },
  };

  // How much each read counts in cycle(). RP repeats MVRV (price / RP = MVRV), so it counts less.
  const WEIGHTS = {
    mvrvZ: 1.5, mvrv: 1, nupl: 1, rp: 0.5, mayer: 1, wma200: 1, puell: 0.75, pi: 0.75,
    rainbow: 0.75, rhodl: 0.75, reserveRisk: 0.75, sopr: 0.5, fng: 0.5, hash: 0.5,
  };

  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const fix = (v, d) => (Math.abs(v) >= 1e-12 ? v.toFixed(d) : (0).toFixed(d));
  const usd = (v) =>
    "$" + (v >= 1000 ? Math.round(v).toLocaleString("en-US") : v >= 1 ? v.toFixed(2) : v.toPrecision(3));
  const pct = (r) => `${Math.abs(Math.round((r - 1) * 100))}%`;

  function latest(data, key) {
    const col = data && data.s && data.s[key];
    if (!col) return null;
    for (let i = col.length - 1; i >= 0; i--) {
      if (isNum(col[i])) return { i, t: data.t[i], v: col[i] };
    }
    return null;
  }

  function valueAt(data, key, i) {
    const col = data.s[key];
    return col && isNum(col[i]) ? col[i] : null;
  }

  // Pick the zone for a value from [{ below, zone, tone, score }] (last entry is the catch-all).
  function zoneFor(v, zones) {
    return zones.find((z) => z.below === undefined || v < z.below);
  }

  function rainbowAt(data, i) {
    const rb = data && data.rainbow;
    if (!rb || !data.t || !isNum(data.t[i])) return null;
    const days = (data.t[i] - rb.epoch) / DAY;
    if (days < 1) return null;
    const base = rb.a * Math.log(days) + rb.b;
    return rb.bands.map((b) => ({ name: b.name, lo: Math.pow(10, base + b.lo), hi: Math.pow(10, base + b.hi) }));
  }

  // Each reader returns { value, display, zone, tone, score, text } or null.
  const READERS = {
    rp(data) {
      const L = latest(data, "rp");
      if (!L) return null;
      const price = valueAt(data, "price", L.i);
      if (price === null) return null;
      const r = price / L.v;
      const z = zoneFor(r, [
        { below: 0.7, zone: "Below the 0.7× band", tone: "bull", score: 1 },
        { below: 1, zone: "Below realized price", tone: "bull", score: 0.8 },
        { below: 1.5, zone: "Near realized price", tone: "bull", score: 0.4 },
        { below: 2.4, zone: "Above realized price", tone: "neutral", score: 0 },
        { below: 3.5, zone: "Well above realized price", tone: "neutral", score: -0.5 },
        { zone: "Far above realized price", tone: "bear", score: -1 },
      ]);
      const where = r < 1 ? `${pct(r)} below it` : `${pct(r)} above it`;
      const tail = r < 1 ? "the average holder is at a loss." : r < 1.5 ? "close to what holders paid on average." : "well above what holders paid on average.";
      return { value: L.v, display: usd(L.v), ...z, text: `Realized price is ${usd(L.v)} and price is ${where}: ${tail}` };
    },
    mvrv(data) {
      const L = latest(data, "mvrv");
      if (!L) return null;
      const z = zoneFor(L.v, [
        { below: 1, zone: "Undervalued", tone: "bull", score: 1, note: "holders are at a loss on average, as at past lows" },
        { below: 1.5, zone: "Fair value", tone: "bull", score: 0.4, note: "holders are slightly in profit; well below past tops (3.5+)" },
        { below: 2.4, zone: "Fair value", tone: "neutral", score: 0, note: "holders are in moderate profit; below past tops (3.5+)" },
        { below: 3.5, zone: "Elevated", tone: "neutral", score: -0.5, note: "holders are in large profit; past tops came above 3.5" },
        { zone: "Overheated", tone: "bear", score: -1, note: "in the range of past cycle tops" },
      ]);
      return { value: L.v, display: fix(L.v, 2), zone: z.zone, tone: z.tone, score: z.score, text: `MVRV is ${fix(L.v, 2)}: ${z.note}.` };
    },
    mvrvZ(data) {
      const L = latest(data, "mvrvZ");
      if (!L) return null;
      const z = zoneFor(L.v, [
        { below: 0, zone: "Undervalued", tone: "bull", score: 1, note: "market value is under realized value, as at past lows" },
        { below: 1, zone: "Low", tone: "bull", score: 0.5, note: "close to realized value; past tops came above 7" },
        { below: 3, zone: "Fair value", tone: "neutral", score: 0, note: "in the middle range; past tops came above 7" },
        { below: 7, zone: "Elevated", tone: "neutral", score: -0.5, note: "elevated; past tops came above 7" },
        { zone: "Overheated", tone: "bear", score: -1, note: "in the range of past cycle tops" },
      ]);
      return { value: L.v, display: fix(L.v, 2), zone: z.zone, tone: z.tone, score: z.score, text: `MVRV Z-Score is ${fix(L.v, 2)}: ${z.note}.` };
    },
    nupl(data) {
      const L = latest(data, "nupl");
      if (!L) return null;
      const z = zoneFor(L.v, [
        { below: 0, zone: "Capitulation", tone: "bull", score: 1, note: "the market as a whole holds a paper loss" },
        { below: 0.25, zone: "Hope", tone: "bull", score: 0.5, note: "a small paper profit, early in a cycle" },
        { below: 0.5, zone: "Optimism", tone: "neutral", score: 0, note: "a moderate paper profit" },
        { below: 0.75, zone: "Belief", tone: "neutral", score: -0.5, note: "a large paper profit, later in a cycle" },
        { zone: "Euphoria", tone: "bear", score: -1, note: "a very large paper profit, as at past tops" },
      ]);
      return { value: L.v, display: fix(L.v, 2), zone: z.zone, tone: z.tone, score: z.score, text: `NUPL is ${fix(L.v, 2)} (${z.zone.toLowerCase()}): ${z.note}.` };
    },
    sopr(data) {
      const L = latest(data, "sopr");
      if (!L) return null;
      // 7-day average of the available daily values ending at the latest one.
      const col = data.s.sopr;
      let sum = 0;
      let n = 0;
      for (let i = L.i; i >= 0 && data.t[L.i] - data.t[i] < 7 * DAY; i--) {
        if (isNum(col[i])) {
          sum += col[i];
          n++;
        }
      }
      const v = sum / n;
      const z = v < 1
        ? { zone: "Selling at a loss", tone: "bull", score: 0.5, note: "coins moved this week sold below their purchase price on average" }
        : { zone: "Selling in profit", tone: "neutral", score: 0, note: "coins moved this week sold above their purchase price on average" };
      return { value: v, display: fix(v, 3), zone: z.zone, tone: z.tone, score: z.score, text: `SOPR (7-day average) is ${fix(v, 3)}: ${z.note}.` };
    },
    pi(data) {
      const L = latest(data, "pi350x2");
      if (!L) return null;
      const fast = valueAt(data, "pi111", L.i);
      if (fast === null) return null;
      const r = fast / L.v;
      const z = zoneFor(r, [
        { below: 0.7, zone: "Cool", tone: "neutral", score: 0.3, note: "far from the top signal at 1" },
        { below: 0.9, zone: "Warming", tone: "neutral", score: -0.2, note: "moving toward the top signal at 1" },
        { below: 1, zone: "Close to signal", tone: "neutral", score: -0.5, note: "close to the top signal at 1" },
        { zone: "Top signal", tone: "bear", score: -1, note: "the 111-day average has crossed above twice the 350-day, which has marked past tops" },
      ]);
      return { value: r, display: fix(r, 2), zone: z.zone, tone: z.tone, score: z.score, text: `Pi Cycle ratio is ${fix(r, 2)}: ${z.note}.` };
    },
    mayer(data) {
      const L = latest(data, "mayer");
      if (!L) return null;
      const z = zoneFor(L.v, [
        { below: 0.8, zone: "Deep value", tone: "bull", score: 1, note: "price is well under its 200-day average" },
        { below: 1, zone: "Below trend", tone: "neutral", score: 0.3, note: "price is under its 200-day average" },
        { below: 1.5, zone: "Above trend", tone: "neutral", score: 0, note: "price is moderately above its 200-day average" },
        { below: 2.4, zone: "Elevated", tone: "neutral", score: -0.5, note: "price is well above its 200-day average" },
        { zone: "Stretched", tone: "bear", score: -1, note: "price is far above its 200-day average, as near past tops" },
      ]);
      return { value: L.v, display: `${fix(L.v, 2)}×`, zone: z.zone, tone: z.tone, score: z.score, text: `Mayer Multiple is ${fix(L.v, 2)}: ${z.note}.` };
    },
    puell(data) {
      const L = latest(data, "puell");
      if (!L) return null;
      const z = zoneFor(L.v, [
        { below: 0.5, zone: "Low", tone: "bull", score: 1, note: "new coins are worth far less than usual, as at past lows" },
        { below: 1, zone: "Below average", tone: "neutral", score: 0.3, note: "new coins are worth less than their one-year average" },
        { below: 2, zone: "Normal", tone: "neutral", score: 0, note: "issuance value is near normal" },
        { below: 4, zone: "Elevated", tone: "neutral", score: -0.5, note: "issuance value is well above normal" },
        { zone: "Miners flush", tone: "bear", score: -1, note: "issuance value is at levels seen near past tops" },
      ]);
      return { value: L.v, display: `${fix(L.v, 2)}×`, zone: z.zone, tone: z.tone, score: z.score, text: `Puell Multiple is ${fix(L.v, 2)}: ${z.note}.` };
    },
    wma200(data) {
      const L = latest(data, "wma200");
      if (!L) return null;
      const price = valueAt(data, "price", L.i);
      if (price === null) return null;
      const r = price / L.v;
      const z = zoneFor(r, [
        { below: 1, zone: "Below the 200W MA", tone: "bull", score: 1 },
        { below: 1.5, zone: "Near the floor", tone: "neutral", score: 0.3 },
        { below: 3, zone: "Above the floor", tone: "neutral", score: 0 },
        { zone: "Far above the floor", tone: "bear", score: -0.7 },
      ]);
      const rare = data.asset === "btc" ? ", rare in BTC history" : "";
      const where = r < 1 ? `${pct(r)} below it${rare}` : `${pct(r)} above it`;
      return { value: L.v, display: usd(L.v), ...z, text: `The 200-week average is ${usd(L.v)} and price is ${where}.` };
    },
    rainbow(data) {
      const L = latest(data, "price");
      const bands = L && rainbowAt(data, L.i);
      if (!bands) return null;
      let k = bands.findIndex((b) => L.v < b.hi);
      if (k < 0) k = bands.length - 1;
      const last = bands.length - 1;
      const score = 1 - (2 * k) / last;
      const tone = k <= 2 ? "bull" : k >= last - 2 ? "bear" : "neutral";
      const name = bands[k].name;
      const side = k <= 2 ? "cheap" : k >= last - 2 ? "expensive" : "near the middle";
      return { value: L.v, display: name, zone: name, tone, score, text: `Price is in the "${name}" band: ${side} relative to the long-run trend.` };
    },
    fng(data) {
      const L = latest(data, "fng");
      if (!L) return null;
      const z = zoneFor(L.v, [
        { below: 25, zone: "Extreme fear", tone: "bull", score: 0.5, note: "sentiment is very poor, which has often been a better time to buy" },
        { below: 45, zone: "Fear", tone: "neutral", score: 0.2, note: "sentiment is cautious" },
        { below: 56, zone: "Neutral", tone: "neutral", score: 0, note: "sentiment is balanced" },
        { below: 76, zone: "Greed", tone: "neutral", score: -0.2, note: "sentiment is upbeat" },
        { zone: "Extreme greed", tone: "bear", score: -0.5, note: "sentiment is euphoric, which has often preceded pullbacks" },
      ]);
      const v = Math.round(L.v);
      return { value: v, display: String(v), zone: z.zone, tone: z.tone, score: z.score, text: `Fear & Greed is ${v} (${z.zone.toLowerCase()}): ${z.note}.` };
    },
    hash(data) {
      const L = latest(data, "hash60");
      if (!L) return null;
      const fast = valueAt(data, "hash30", L.i);
      if (fast === null) return null;
      const r = fast / L.v;
      let z;
      if (r < 1) {
        z = { zone: "Miner capitulation", tone: "neutral", score: 0.3, text: `Hash Ribbons show miner capitulation: the 30-day hash rate is ${pct(r)} below the 60-day. A buy signal comes when it crosses back up.` };
      } else {
        // Buy signal if the 30-day crossed back above the 60-day within the last 30 days.
        let crossed = false;
        for (let i = L.i - 1; i >= 0 && data.t[L.i] - data.t[i] <= 30 * DAY; i--) {
          const a = valueAt(data, "hash30", i);
          const b = valueAt(data, "hash60", i);
          if (a !== null && b !== null && a < b) {
            crossed = true;
            break;
          }
        }
        z = crossed
          ? { zone: "Buy signal", tone: "bull", score: 1, text: "Hash Ribbons gave a buy signal: the 30-day hash rate crossed back above the 60-day after a miner capitulation." }
          : { zone: "Healthy", tone: "neutral", score: 0, text: `Hash Ribbons are healthy: the 30-day hash rate is ${pct(r)} above the 60-day.` };
      }
      return { value: r, display: fix(r, 3), ...z };
    },
    rhodl(data) {
      const L = latest(data, "rhodl");
      if (!L) return null;
      const z = zoneFor(L.v, [
        { below: 1000, zone: "Accumulation", tone: "bull", score: 1, note: "long-term holders dominate, as at past lows" },
        { below: 10000, zone: "Mid-cycle", tone: "neutral", score: 0, note: "in the usual mid-cycle range" },
        { below: 50000, zone: "Late cycle", tone: "bear", score: -0.6, note: "recent buyers hold a large share, as late in past cycles" },
        { zone: "Cycle top zone", tone: "bear", score: -1, note: "in the range of the 2013 and 2017 tops" },
      ]);
      const d = Math.round(L.v).toLocaleString("en-US");
      return { value: L.v, display: d, zone: z.zone, tone: z.tone, score: z.score, text: `RHODL is ${d}: ${z.note}.` };
    },
    reserveRisk(data) {
      const L = latest(data, "reserveRisk");
      if (!L) return null;
      const z = zoneFor(L.v, [
        { below: 0.0026, zone: "Attractive", tone: "bull", score: 1, note: "holders are confident while price is low, a good risk/reward in past cycles" },
        { below: 0.02, zone: "Normal", tone: "neutral", score: 0, note: "between the usual buy and top bands" },
        { zone: "Past tops", tone: "bear", score: -1, note: "in the range of past cycle tops" },
      ]);
      const d = L.v.toPrecision(2);
      return { value: L.v, display: d, zone: z.zone, tone: z.tone, score: z.score, text: `Reserve Risk is ${d}: ${z.note}.` };
    },
  };

  function read(key, data) {
    const meta = META[key];
    if (!meta || !data || !data.s || !meta.assets.includes(data.asset)) return null;
    const r = READERS[key](data);
    if (!r) return null;
    return { key, value: r.value, display: r.display, zone: r.zone, tone: r.tone, score: r.score, text: r.text };
  }

  const CYCLE_LABELS = [
    { min: 0.5, label: "Accumulate", tone: "bull" },
    { min: 0.2, label: "Lean buy", tone: "bull" },
    { min: -0.2, label: "Neutral", tone: "neutral" },
    { min: -0.5, label: "Caution", tone: "bear" },
    { min: -Infinity, label: "Overheated", tone: "bear" },
  ];

  // Weighted average of every available read: +1 = deep value, -1 = overheated.
  // Reasons are the reads that pull the score hardest, strongest first.
  function cycle(data) {
    let sum = 0;
    let w = 0;
    const pulls = [];
    for (const key of Object.keys(META)) {
      const r = read(key, data);
      if (!r) continue;
      const wt = WEIGHTS[key];
      sum += wt * r.score;
      w += wt;
      pulls.push({ pull: wt * r.score, text: r.text });
    }
    if (!w) return { score: 0, label: "Neutral", tone: "neutral", reasons: ["No on-chain data is available right now."] };
    const score = Math.max(-1, Math.min(1, sum / w));
    const sign = Math.sign(score);
    const lead = pulls
      .filter((p) => p.pull !== 0 && (sign === 0 || Math.sign(p.pull) === sign))
      .sort((a, b) => Math.abs(b.pull) - Math.abs(a.pull));
    const reasons = (lead.length ? lead : pulls).slice(0, 4).map((p) => p.text);
    const c = CYCLE_LABELS.find((l) => score >= l.min);
    return { score: Math.round(score * 100) / 100, label: c.label, tone: c.tone, reasons };
  }

  const api = { META, WEIGHTS, read, cycle, rainbowAt, latest };
  global.PulseOnchainMetrics = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
