// js/profitcircle.js -- plain-language reads for the Mr. P (@ProfitCircle_) BTC
// playbook (data from /api/profitcircle). Pure functions; browser global
// `PulseProfitCircle`, Node `require("./js/profitcircle.js")`.
//
// Each read returns { value, display, zone, tone, score, text }:
//   tone "bull"    supports the accumulation / bullish-turn case
//   tone "bear"    supports caution / overheated / headwind case
//   tone "neutral" mixed, or not directional on its own
//   score in [-1, 1]; cycle() averages the reads by weight.
// The framework is replicated from Mr. P's public posts and charts; bias is not
// forced either way: the same rules flip when price or macro conditions flip.
(function (global) {
  "use strict";

  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const META = {
    mvrvZ: { name: "MVRV Z-Score", short: "MVRV-Z", help: "Market value against realized value, in standard deviations. Below zero is the bottoming zone he watches; above 7 has marked tops." },
    ma350w: { name: "350-week SMA", short: "350W MA", help: "The average weekly close over about 6.7 years. BTC rarely trades around it; he treats a return to it after a deep drawdown as a long-run value region." },
    logreg: { name: "Logarithmic regression", short: "Log trend", help: "A curved long-term trend fitted to all BTC history. The model reset zone is about 1.8 to 2 standard deviations below the fit (around $42.2K-$36.8K in Dec 2026)." },
    sma50w: { name: "50-week SMA reclaim", short: "50W MA", help: "A weekly close back above the 50-week average is his bullish confirmation. In past cycles the ultimate low formed at the reclaim, and ATH followed 86 to 575 days later." },
    quarterly: { name: "Quarterly candles", short: "Quarter", help: "He studies three-month candles instead of daily noise. A red quarter can be the last one; a first green quarter suggests something larger is turning." },
    lowopen: { name: "Lowest weekly opening price", short: "Low weekly open", help: "Cycle bottoms have formed around weeks that opened at the lowest weekly opening price of the bear market. A new lower weekly open is the condition he waits for." },
    halving: { name: "Halving cycle clock", short: "Halving clock", help: "Timing around halvings: ATH reclaim offsets (+91, +179, +204, -43 days) and post-halving peaks 525 to 547 days after the halving." },
    dxy: { name: "US Dollar Index (DXY)", short: "DXY", help: "A rising dollar tightens global conditions and pressures BTC. His 105 target was reached in Dec 2026; he now watches for dollar exhaustion." },
    spx: { name: "S&P 500 and BTC/SPX", short: "S&P / BTC-SPX", help: "Bitcoin trades with risk assets. The BTC/SPX ratio shows whether BTC is genuinely stronger than equities or just moving with them." },
    teny: { name: "US 10Y Treasury yield", short: "10Y yield", help: "The 'real yields' headwind: rising yields tighten financial conditions; falling yields ease them. He pairs this with DXY." },
    silver: { name: "Silver and BTC/silver", short: "Silver", help: "Silver and Bitcoin both respond to liquidity and risk appetite. He tracks silver alongside BTC for liquidity clues." },
    btcgbp: { name: "BTC/GBP", short: "BTC/GBP", help: "Bitcoin priced in British pounds. He uses another currency denomination to see structure that is less obvious on BTC/USD." },
    dominance: { name: "BTC dominance and alt/BTC", short: "Dominance", help: "Near BTC bottoms altcoins often capitulate against BTC by 10-20% over short periods while dominance rises. He prefers BTC until the wider market stabilises." },
  };

  const WEIGHTS = {
    mvrvZ: 1.5, ma350w: 1.25, logreg: 1.25, sma50w: 0.75, quarterly: 0.5, lowopen: 0.5,
    halving: 0.5, dxy: 0.5, spx: 0.5, teny: 0.5, silver: 0.25, btcgbp: 0.25, dominance: 0.5,
  };

  const usd = (v) =>
    "$" + (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : v >= 1 ? v.toFixed(2) : v.toPrecision(3));
  const pct = (r) => `${r >= 0 ? "+" : ""}${(r * 100).toFixed(1)}%`;
  const DAY = 86400;
  const fmtDate = (t) =>
    new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  const fmtWeek = (t) => fmtDate(t);

  function zoneFor(v, zones) {
    return zones.find((z) => z.below === undefined || v < z.below);
  }

  // Each reader returns { value, display, zone, tone, score, text } or null.
  const READERS = {
    mvrvZ(p) {
      const z = p && p.mvrvZ;
      if (!z || !isNum(z.value)) return null;
      const r = zoneFor(z.value, [
        { below: 0, zone: "Bottoming zone", tone: "bull", score: 1, note: "below zero, the green zone he watches for cycle lows; the full bottom can still take weeks" },
        { below: 1, zone: "Near realized value", tone: "bull", score: 0.4, note: "close to realized value; past tops came above 7" },
        { below: 3, zone: "Mid-cycle", tone: "neutral", score: 0, note: "the middle of the range; past tops came above 7" },
        { below: 7, zone: "Elevated", tone: "neutral", score: -0.5, note: "elevated; past tops came above 7" },
        { zone: "Overheated", tone: "bear", score: -1, note: "in the range of past cycle tops" },
      ]);
      return {
        value: z.value,
        display: z.value.toFixed(2),
        zone: r.zone,
        tone: r.tone,
        score: r.score,
        text: `MVRV Z-Score is ${z.value.toFixed(2)}: ${r.note}.`,
      };
    },

    ma350w(p) {
      const sma = p && p.sma350w && p.sma350w.value;
      const price = p && p.price && p.price.value;
      if (!isNum(sma) || !isNum(price) || !(sma > 0)) return null;
      const r = price / sma;
      const z = zoneFor(r, [
        { below: 1, zone: "Below the 350W MA", tone: "bull", score: 1, note: "price is around the rare long-term value region at the 350-week average" },
        { below: 1.25, zone: "Near the 350W MA", tone: "bull", score: 0.6, note: "price is close to the 350-week average" },
        { below: 2, zone: "Mid-range", tone: "neutral", score: 0, note: "price is above the 350-week average but not stretched" },
        { below: 3, zone: "Extended", tone: "neutral", score: -0.4, note: "price is well above the 350-week average" },
        { zone: "Far above the 350W MA", tone: "bear", score: -1, note: "price is far above the 350-week average, as near past tops" },
      ]);
      const where = `${Math.abs(Math.round((r - 1) * 100))}% ${r < 1 ? "below" : "above"} it`;
      return {
        value: r,
        display: `${r.toFixed(2)}×`,
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `The 350-week average is ${usd(sma)} and price is ${where}: ${z.note}.`,
      };
    },

    logreg(p) {
      const lr = p && p.logreg;
      const price = p && p.price && p.price.value;
      const now = lr && lr.now;
      if (!lr || !now || !isNum(now.z) || !isNum(price)) return null;
      const z0 = now.z;
      const r = zoneFor(z0, [
        { below: lr.resetLowZ, zone: "Below the reset band", tone: "bull", score: 1, note: "below the low end of the model reset zone" },
        { below: lr.resetHighZ, zone: "In the reset zone", tone: "bull", score: 1, note: "inside the model reset zone, the deepest model-reset region" },
        { below: -1, zone: "Deep discount", tone: "bull", score: 0.6, note: "well below the long-run log trend, just above the reset zone" },
        { below: -0.5, zone: "Below trend", tone: "bull", score: 0.3, note: "below the long-run log trend" },
        { below: 0.5, zone: "Near trend", tone: "neutral", score: 0, note: "around the long-run log trend" },
        { below: 1, zone: "Above trend", tone: "neutral", score: -0.2, note: "above the long-run log trend" },
        { below: 2, zone: "Expensive vs trend", tone: "bear", score: -0.6, note: "well above the long-run log trend" },
        { zone: "Overheated", tone: "bear", score: -1, note: "far above the log trend, as near past tops" },
      ]);
      let where = "";
      if (price >= now.resetHigh) where = `price is ${Math.round((price / now.resetHigh - 1) * 100)}% above the zone's top`;
      else if (price > now.resetLow) where = "price is inside the zone";
      else where = `price is ${Math.round((1 - price / now.resetLow) * 100)}% below the zone's bottom`;
      return {
        value: z0,
        display: `${z0 < 0 ? "-" : z0 > 0 ? "+" : ""}${Math.abs(z0).toFixed(2)}σ`,
        zone: r.zone,
        tone: r.tone,
        score: r.score,
        text: `Price is ${Math.abs(z0).toFixed(2)} standard deviations ${z0 < 0 ? "below" : "above"} the log trend (${usd(now.fit)}); the reset band is ${usd(now.resetLow)}–${usd(now.resetHigh)} and ${where}: ${r.note}.`,
      };
    },

    sma50w(p) {
      const avg = p && p.sma50w && p.sma50w.value;
      const cross = p && p.sma50w && p.sma50w.cross;
      const price = p && p.price && p.price.value;
      if (!isNum(avg) || !isNum(price) || !(avg > 0)) return null;
      const r = price / avg;
      const above = price > avg;
      const fresh = above && cross && cross.lastUp && cross.lastUp.weeksAgo <= 26;
      let z;
      if (fresh) {
        z = { zone: "Just reclaimed", tone: "bull", score: 0.8, note: `a weekly close moved back above the 50-week average ${cross.lastUp.weeksAgo} week${cross.lastUp.weeksAgo === 1 ? "" : "s"} ago; after the final post-bottom reclaim, ATH followed in 86 to 575 days` };
      } else if (above) {
        z = { zone: "Above the 50W MA", tone: "bull", score: 0.5, note: "price is above its 50-week average, his bullish trend condition" };
      } else {
        z = { zone: "Below the 50W MA", tone: "bear", score: -0.5, note: "price is below its 50-week average; a weekly close back above it is his reclaim confirmation" };
      }
      return {
        value: r,
        display: `${r.toFixed(2)}×`,
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `The 50-week average is ${usd(avg)} and price is ${Math.abs(Math.round((r - 1) * 100))}% ${r < 1 ? "below" : "above"} it: ${z.note}.`,
      };
    },

    quarterly(p) {
      const q = p && p.quarter && p.quarter.current;
      if (!q || !isNum(q.ret)) return null;
      const green = q.ret >= 0;
      const z = green
        ? { zone: "Green quarter so far", tone: "bull", score: 0.4, note: "a first green quarterly close would suggest something larger than a relief rally is turning" }
        : { zone: "Red quarter so far", tone: "bear", score: -0.25, note: "he notes a red final quarter can mark the end of the bear phase and the start of improving quarters" };
      return {
        value: q.ret,
        display: `${pct(q.ret)} QTD`,
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `${q.label} is ${green ? "green" : "red"} so far: opened at ${usd(q.open)}, now ${usd(q.close)} (${pct(q.ret)}): ${z.note}.`,
      };
    },

    lowopen(p) {
      const lo = p && p.lowOpen && p.lowOpen.current;
      if (!lo || !isNum(lo.minOpen)) return null;
      const price = p.price && p.price.value;
      const when = fmtWeek(lo.week);
      let z;
      if (lo.freshLow) {
        z = { zone: "New cycle-low weekly open", tone: "bull", score: 0.5, note: "a new lowest weekly opening price printed, the bottom-structure condition he waits for" };
      } else if (!lo.holding) {
        z = { zone: "Below the cycle-low open", tone: "bear", score: -0.3, note: "price lost the cycle's lowest weekly open, so the bottom structure is not holding" };
      } else if (lo.conditionMet) {
        z = { zone: "Holding above the cycle-low open", tone: "bull", score: 0.35, note: "price holds above the cycle's lowest weekly open" };
      } else {
        z = { zone: "Low open established", tone: "neutral", score: 0.2, note: "the cycle's lowest weekly open is in place; price is above it" };
      }
      return {
        value: lo.minOpen,
        display: usd(lo.minOpen),
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `The lowest weekly open of this cycle is ${usd(lo.minOpen)} (week of ${when}) and price is ${usd(price)} (${lo.holding ? "above" : "below"} it): ${z.note}.`,
      };
    },

    halving(p) {
      const h = p && p.halving;
      if (!h || !h.current || !isNum(h.current.daysSince)) return null;
      const days = h.current.daysSince;
      const ath = h.ath;
      const postPeak = days >= 500 && ath && ath.daysAgo > 90;
      const z = postPeak
        ? { zone: "Post-peak cycle window", tone: "bull", score: 0.25, note: "the cycle is past its usual peak window and in the bottoming part of the cycle" }
        : days < 500
          ? { zone: "Post-halving expansion", tone: "neutral", score: 0.15, note: "inside the window where past cycles made their highs (525 to 547 days after the halving)" }
          : { zone: "Cycle clock", tone: "neutral", score: 0, note: "no directional read from time alone" };
      const peak = ath && isNum(ath.daysFromHalving)
        ? ` Past cycles peaked 525 to 547 days after the halving; this cycle peaked at day ${ath.daysFromHalving} (${usd(ath.price)}, ${ath.date}).`
        : "";
      const nxt = h.next ? ` The next halving is estimated for ${h.next.date} (${h.next.daysTo} days away).` : "";
      const note = z.note.charAt(0).toUpperCase() + z.note.slice(1);
      return {
        value: days,
        display: `Day ${days}`,
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `Day ${days} after the ${h.current.year} halving.${peak}${nxt} ${note}.`,
      };
    },

    dxy(p) {
      const d = p && p.cross && p.cross.dxy;
      if (!d || !isNum(d.last) || !isNum(d.c30d)) return null;
      const c = d.c30d;
      const score = clamp(-(c * 100) / 3, -0.7, 0.7);
      let z;
      if (c <= -0.01) z = { zone: "Falling dollar", tone: "bull", score, note: "a weakening dollar eases global conditions and helps BTC" };
      else if (c >= 0.01) z = { zone: "Rising dollar", tone: "bear", score, note: "a rising dollar tightens global conditions and pressures BTC" };
      else z = { zone: "Steady dollar", tone: "neutral", score: 0, note: "the dollar is roughly flat; not a big driver either way" };
      const lvl = d.last >= 105 ? " That is above his 105 target, where he now watches for signs of exhaustion." : " He watches 105 as a target where a rising dollar could exhaust.";
      return {
        value: d.last,
        display: d.last.toFixed(2),
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `DXY is ${d.last.toFixed(2)} (${pct(c)} over 30 days): ${z.note}.${lvl}`,
      };
    },

    spx(p) {
      const sp = p && p.cross && p.cross.spx;
      const ratio = p && p.cross && p.cross.btcspx;
      if (!sp || !ratio || !isNum(ratio.c30d)) return null;
      const rc = ratio.c30d;
      const sc = isNum(sp.c30d) ? sp.c30d : 0;
      const score = clamp((rc * 100) / 10, -0.7, 0.7) + (sc >= 0 ? 0.1 : -0.1);
      let z;
      if (rc >= 0.03) z = { zone: "BTC outperforming stocks", tone: "bull", score, note: "Bitcoin is holding up better than equities, genuine relative strength" };
      else if (rc <= -0.03) z = { zone: "BTC underperforming stocks", tone: "bear", score, note: "Bitcoin is lagging equities, a risk-off tell" };
      else z = { zone: "In line with stocks", tone: "neutral", score: 0, note: "Bitcoin is moving roughly with equities" };
      return {
        value: ratio.last,
        display: `${ratio.last.toFixed(2)}×`,
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `S&P 500 is ${sp.last.toLocaleString("en-US", { maximumFractionDigits: 1 })} (${pct(sc)} over 30 days) and the BTC/SPX ratio is ${ratio.last.toFixed(2)} (${pct(rc)} over 30 days): ${z.note}.`,
      };
    },

    teny(p) {
      const t = p && p.cross && p.cross.teny;
      if (!t || !isNum(t.last)) return null;
      const bp = isNum(t.delta30) ? Math.round(t.delta30 * 100) : 0;
      const score = clamp(-bp / 30, -0.6, 0.6);
      let z;
      if (bp <= -10) z = { zone: "Yields falling", tone: "bull", score, note: "falling yields ease financial conditions and support risk assets" };
      else if (bp >= 10) z = { zone: "Yields rising", tone: "bear", score, note: "rising yields tighten financial conditions and pressure risk assets" };
      else z = { zone: "Steady yields", tone: "neutral", score: 0, note: "yields are roughly flat over the month" };
      return {
        value: t.last,
        display: `${t.last.toFixed(2)}%`,
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `US 10-year yield is ${t.last.toFixed(2)}% (${bp >= 0 ? "+" : ""}${bp} bp over 30 days): ${z.note}.`,
      };
    },

    silver(p) {
      const s = p && p.cross && p.cross.silver;
      const ratio = p && p.cross && p.cross.btcsilver;
      if (!s || !isNum(s.last) || !isNum(s.c30d)) return null;
      const score = clamp((s.c30d * 100) / 8, -0.4, 0.4);
      let z;
      if (s.c30d >= 0.03) z = { zone: "Silver rising", tone: "bull", score, note: "improving precious-metals momentum has tended to accompany easier liquidity" };
      else if (s.c30d <= -0.03) z = { zone: "Silver falling", tone: "bear", score, note: "weak silver momentum points to tighter liquidity" };
      else z = { zone: "Steady silver", tone: "neutral", score: 0, note: "silver is roughly flat over the month" };
      const rtxt = ratio && isNum(ratio.last) ? ` BTC buys ${ratio.last.toFixed(0)} oz (BTC/silver ratio ${pct(ratio.c30d || 0)} over 30 days).` : "";
      return {
        value: s.last,
        display: usd(s.last),
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `Silver is ${usd(s.last)} (${pct(s.c30d)} over 30 days): ${z.note}.${rtxt}`,
      };
    },

    btcgbp(p) {
      const g = p && p.cross && p.cross.btcgbp;
      if (!g || !isNum(g.last) || !isNum(g.c30d)) return null;
      const score = clamp((g.c30d * 100) / 8, -0.6, 0.6);
      const z =
        g.c30d > 0.005
          ? { zone: "BTC/GBP rising", tone: "bull", score, note: "the pound-denominated chart is trending up, confirming the dollar chart" }
          : g.c30d < -0.005
            ? { zone: "BTC/GBP falling", tone: "bear", score, note: "the pound-denominated chart is trending down, confirming the dollar chart" }
            : { zone: "BTC/GBP flat", tone: "neutral", score: 0, note: "the pound-denominated chart is flat over the month" };
      return {
        value: g.last,
        display: "£" + Math.round(g.last).toLocaleString("en-US"),
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `BTC/GBP is £${Math.round(g.last).toLocaleString("en-US")} (${pct(g.c30d)} over 30 days): ${z.note}.`,
      };
    },

    dominance(p) {
      const dom = p && p.cross && p.cross.dominance;
      const alts = p && p.cross && p.cross.alts;
      if (!isNum(dom) && !alts) return null;
      const avg7 = alts && isNum(alts.avg7d) ? alts.avg7d : null;
      const avg30 = alts && isNum(alts.avg30d) ? alts.avg30d : null;
      const cap = alts ? alts.capCount : 0;
      let z;
      if (alts && cap >= 3) z = { zone: "Alt/BTC capitulation", tone: "bull", score: 0.35, note: "several alts are washing out against BTC at once, the near-bottom capitulation pattern he describes" };
      else if (avg7 !== null && avg7 <= -0.05) z = { zone: "Alts losing to BTC", tone: "neutral", score: 0.2, note: "altcoins are weak against BTC, a late-bottom pattern" };
      else if (avg7 !== null && avg7 >= 0.05) z = { zone: "Alts outperforming BTC", tone: "neutral", score: -0.1, note: "alts are outperforming BTC; he still prefers BTC until the wider market stabilises" };
      else z = { zone: "Mixed alt/BTC", tone: "neutral", score: 0, note: "no clear alt/BTC capitulation wave right now" };
      const parts = [];
      if (isNum(dom)) parts.push(`BTC dominance is ${dom.toFixed(2)}%`);
      if (alts && avg7 !== null) parts.push(`over 7 days the ${alts.n}-alt basket is ${pct(avg7)} against BTC on average (${cap} down 10%+)`);
      if (avg30 !== null) parts.push(`over 30 days ${pct(avg30)}`);
      return {
        value: isNum(dom) ? dom : avg7,
        display: isNum(dom) ? `${dom.toFixed(1)}%` : pct(avg7 || 0),
        zone: z.zone,
        tone: z.tone,
        score: z.score,
        text: `${parts.join(", ")}: ${z.note}.`,
      };
    },
  };

  function read(key, profile) {
    const meta = META[key];
    if (!meta || !profile) return null;
    const r = READERS[key](profile);
    if (!r) return null;
    return { key, value: r.value, display: r.display, zone: r.zone, tone: r.tone, score: Math.round(r.score * 1000) / 1000, text: r.text };
  }

  const CYCLE_LABELS = [
    { min: 0.5, label: "Deep value", tone: "bull" },
    { min: 0.2, label: "Accumulation lean", tone: "bull" },
    { min: -0.2, label: "Mixed / wait", tone: "neutral" },
    { min: -0.5, label: "Caution", tone: "bear" },
    { min: -Infinity, label: "Overheated", tone: "bear" },
  ];

  // Weighted average of every available read: +1 = every model supports the
  // accumulation case, -1 = every model warns of caution / overheating.
  function cycle(profile) {
    let sum = 0;
    let w = 0;
    const pulls = [];
    const counts = { bull: 0, bear: 0, neutral: 0 };
    for (const key of Object.keys(META)) {
      const r = read(key, profile);
      if (!r) continue;
      const wt = WEIGHTS[key];
      sum += wt * r.score;
      w += wt;
      counts[r.tone] = (counts[r.tone] || 0) + 1;
      pulls.push({ key, pull: wt * r.score, text: r.text, tone: r.tone });
    }
    const total = pulls.length;
    if (!w) return { score: 0, label: "Mixed / wait", tone: "neutral", reasons: ["No model data is available right now."], counts, total: 0 };
    const score = Math.max(-1, Math.min(1, sum / w));
    const sign = Math.sign(score);
    const lead = pulls
      .filter((p) => p.pull !== 0 && (sign === 0 || Math.sign(p.pull) === sign))
      .sort((a, b) => Math.abs(b.pull) - Math.abs(a.pull));
    const reasons = (lead.length ? lead : pulls).slice(0, 5).map((p) => p.text);
    const c = CYCLE_LABELS.find((l) => score >= l.min);
    return { score: Math.round(score * 100) / 100, label: c.label, tone: c.tone, reasons, counts, total };
  }

  // Model levels Mr. P published in his Dec 2026 update (shown for reference,
  // labelled as such in the view; the live model reads above stay rule-based).
  const PUBLISHED = [
    { label: "Spot accumulation area", value: "$41K – $47K" },
    { label: "Recovery target", value: "$67K" },
    { label: "Invalidation: weekly close", value: "below $37K" },
    { label: "Invalidation: monthly close", value: "below $42K" },
    { label: "DXY target reached", value: "105" },
    { label: "BTC/GBP recovery target", value: "£63,918" },
    { label: "S&P 500 short target", value: "6,900" },
  ];

  const api = { META, WEIGHTS, READERS, read, cycle, CYCLE_LABELS, PUBLISHED };
  global.PulseProfitCircle = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
