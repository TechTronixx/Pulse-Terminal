// js/profitcircle-view.js -- Full-screen "Mr. P playbook" for BTC (data from /api/profitcircle).
// Replicates the public framework of @ProfitCircle_ (Mr. P): cycle valuation
// (MVRV Z, 350-week SMA, log regression reset band, 50-week SMA reclaim),
// time and structure (quarterly candles, lowest weekly open, halving clock),
// and the cross-asset reads he pairs with them (DXY, S&P 500 and BTC/SPX,
// 10Y yield, silver and BTC/silver, BTC/GBP, dominance and alt/BTC).
// Depends on globals `PulseProfitCircle` (js/profitcircle.js) and `LightweightCharts` (v5).
// Exposes global `PulseProfitCircleView`: open(opts), close(), isOpen(), setTheme(name).
// opts: { theme, onClose, load: () => Promise<profile> }.
(function (global) {
  "use strict";

  const FONT = "'Chivo Mono', ui-monospace, Menlo, Consolas, monospace";
  const DAY = 86400;

  const PAL = {
    dark: {
      bg: "#0d0d0d", axis: "#8a8a85", grid: "rgba(255, 255, 255, 0.035)", border: "#1c1c1c",
      cross: "rgba(255, 255, 255, 0.28)", label: "#2a2a2a",
      ink: "#d4d4d4", up: "#e2783f", down: "#d4d4d4",
      ma50: "#4cc38a", ma350: "#c792ea", fit: "#8a8a85", reset: "#f7931a",
      bull: "#4cc38a", bear: "#f2566f", mid: "#85857f",
    },
    light: {
      bg: "#fbfbfa", axis: "#6b6a65", grid: "rgba(0, 0, 0, 0.045)", border: "#e7e6e2",
      cross: "rgba(0, 0, 0, 0.3)", label: "#1a1a1a",
      ink: "#2c2c2c", up: "#c4561d", down: "#2c2c2c",
      ma50: "#13633e", ma350: "#8a46c2", fit: "#6b6a65", reset: "#a35500",
      bull: "#13633e", bear: "#c92a46", mid: "#6b6a65",
    },
  };

  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const usd = (v) =>
    isNum(v) ? "$" + (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : v >= 1 ? v.toFixed(2) : v.toPrecision(3)) : "\u2013";
  const int = (v) => (isNum(v) ? Math.round(v).toLocaleString("en-US") : "\u2013");
  const pct = (r) => (isNum(r) ? `${r >= 0 ? "+" : ""}${(r * 100).toFixed(1)}%` : "\u2013");
  const fix2 = (v) => (isNum(v) ? v.toFixed(2) : "\u2013");
  const fmtDate = (t) => new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  const fmtDateShort = (t) => new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const alpha = (h, a) => `rgba(${hex(h).join(", ")}, ${a})`;
  const joinAnd = (parts) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);
  const toneChip = (tone) => (tone === "bull" ? "cheap" : tone === "bear" ? "hot" : "fair");
  const toneWord = (tone) => (tone === "bull" ? "Bullish" : tone === "bear" ? "Bearish" : "Neutral");

  const st = {
    root: null, main: null, scroll: null, updated: null,
    theme: "dark", opts: {}, opener: null, data: null, gen: 0, charts: [],
  };
  let pendingMounts = [];
  const P = () => global.PulseProfitCircle;

  function fetchData() {
    if (typeof st.opts.load === "function") return Promise.resolve().then(() => st.opts.load());
    return fetch("/api/profitcircle").then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
  }

  // ---------------------------------------------------------------- DOM helpers
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function icon(id) {
    const ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("class", "ic");
    s.setAttribute("aria-hidden", "true");
    const u = document.createElementNS(ns, "use");
    u.setAttribute("href", `#${id}`);
    s.appendChild(u);
    return s;
  }
  function chip(text, tone, tip) {
    const t = el("span", "oc-chip", text);
    t.dataset.tone = tone;
    if (tip) t.dataset.tip = tip;
    return t;
  }
  function helpBtn(meta) {
    const b = el("button", "oc-help");
    b.type = "button";
    b.setAttribute("aria-label", `What is ${meta.name}?`);
    b.dataset.tip = meta.help;
    b.append(icon("i-help"));
    return b;
  }
  function legendItem(label, colorVar) {
    const it = el("span", "oc-lg");
    if (colorVar) it.style.setProperty("--c", colorVar);
    const v = el("span", "oc-lg-v num", "\u2013");
    it.append(el("span", "oc-lg-k", label), v);
    return { it, v };
  }

  // ---------------------------------------------------------------- charts
  function themeOpts(p) {
    const L = global.LightweightCharts;
    return {
      layout: { background: { type: L.ColorType.Solid, color: p.bg }, textColor: p.axis },
      grid: { vertLines: { color: p.grid }, horzLines: { color: p.grid } },
      crosshair: {
        vertLine: { color: p.cross, labelBackgroundColor: p.label },
        horzLine: { color: p.cross, labelBackgroundColor: p.label },
      },
      rightPriceScale: { borderColor: p.border },
      timeScale: { borderColor: p.border },
    };
  }

  function chartOpts(p, small) {
    const L = global.LightweightCharts;
    const o = themeOpts(p);
    o.autoSize = true;
    Object.assign(o.layout, { fontSize: 11, fontFamily: FONT, attributionLogo: false });
    o.crosshair.mode = L.CrosshairMode.Magnet;
    Object.assign(o.crosshair.vertLine, { width: 1, style: L.LineStyle.Dashed });
    Object.assign(o.crosshair.horzLine, { width: 1, style: L.LineStyle.Dashed });
    Object.assign(o.rightPriceScale, { scaleMargins: small ? { top: 0.12, bottom: 0.1 } : { top: 0.14, bottom: 0.06 } });
    Object.assign(o.timeScale, {
      timeVisible: false,
      rightOffset: small ? 1 : 3,
      minBarSpacing: 0.05,
      fixLeftEdge: true,
      lockVisibleTimeRangeOnResize: true,
    });
    if (small) {
      o.grid = { vertLines: { visible: false }, horzLines: { visible: false } };
      o.rightPriceScale.borderVisible = false;
      o.timeScale.borderVisible = false;
      Object.assign(o.crosshair.horzLine, { visible: false, labelVisible: false });
    }
    o.localization = { timeFormatter: fmtDateShort };
    o.handleScroll = { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false };
    o.handleScale = { mouseWheel: false, pinch: true, axisPressedMouseMove: true, axisDoubleClickReset: true };
    return o;
  }

  const pf = (formatter) => ({ type: "custom", formatter, minMove: 1e-9 });
  const priceAxis = (v) => (v >= 1000 ? "$" + Math.round(v / 1000) + "K" : "$" + (Math.abs(v) < 10 ? v.toFixed(2) : Math.round(v)));

  function register(item) {
    st.charts.push(item);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!item.dead) item.chart.timeScale().fitContent();
      }),
    );
    return item;
  }
  function destroyCharts() {
    for (const c of st.charts) {
      c.dead = true;
      c.chart.remove();
    }
    st.charts = [];
  }

  // Log fit / band value at a timestamp from the payload regression params.
  function logAt(lr, t, offset) {
    const days = (t - lr.epoch) / DAY;
    if (!(days > 0)) return null;
    return Math.pow(10, lr.a * Math.log(days) + lr.b + offset * lr.sigma);
  }

  // ---- hero: weekly price, 50W / 350W SMA, log trend and reset band ----
  function heroChart(app, box, lg) {
    const L = global.LightweightCharts;
    const d = st.data;
    const w = d.weekly;
    const lr = d.logreg;
    const p0 = PAL[st.theme];
    const chart = L.createChart(box, chartOpts(p0, false));
    const candles = chart.addSeries(L.CandlestickSeries, {
      upColor: p0.up, downColor: p0.down, borderVisible: false, wickUpColor: p0.up, wickDownColor: p0.down,
      priceFormat: pf(priceAxis),
    });
    const n = w.t.length;
    const idx = [];
    for (let i = 0; i < n; i++) idx.push(i);
    candles.setData(idx.map((i) => ({ time: w.t[i], open: w.open[i], high: w.high[i], low: w.low[i], close: w.close[i] })));
    const mk = (color, width, opts) =>
      chart.addSeries(L.LineSeries, Object.assign({ color, lineWidth: width, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: pf(priceAxis) }, opts || {}), 0);
    const s50 = mk(p0.ma50, 2);
    const s350 = mk(p0.ma350, 2);
    s50.setData(idx.filter((i) => isNum(w.sma50[i])).map((i) => ({ time: w.t[i], value: w.sma50[i] })));
    s350.setData(idx.filter((i) => isNum(w.sma350[i])).map((i) => ({ time: w.t[i], value: w.sma350[i] })));
    let fit = null, rHi = null, rLo = null;
    if (lr) {
      fit = mk(p0.fit, 1, { lineStyle: L.LineStyle.Dashed });
      rHi = mk(p0.reset, 1, { lineStyle: L.LineStyle.Dashed });
      rLo = mk(p0.reset, 1, { lineStyle: L.LineStyle.Dashed });
      fit.setData(idx.map((i) => ({ time: w.t[i], value: logAt(lr, w.t[i], 0) })).filter((p) => isNum(p.value)));
      rHi.setData(idx.map((i) => ({ time: w.t[i], value: logAt(lr, w.t[i], lr.resetHighZ) })).filter((p) => isNum(p.value)));
      rLo.setData(idx.map((i) => ({ time: w.t[i], value: logAt(lr, w.t[i], lr.resetLowZ) })).filter((p) => isNum(p.value)));
    }

    // legend (values follow the crosshair)
    const lPrice = legendItem("BTC", "--pc-ink");
    const l50 = legendItem("50W", "--pc-ma50");
    const l350 = legendItem("350W", "--pc-ma350");
    const lFit = legendItem("Log trend", "--pc-fit");
    const lBand = legendItem("Reset band", "--pc-reset");
    lg.append(lPrice.it, l50.it, l350.it, lFit.it, lBand.it);
    const tj = new Map(idx.map((i) => [w.t[i], i]));
    const update = (i) => {
      const k = i === undefined || i < 0 ? n - 1 : i;
      if (k < 0) return;
      const t = w.t[k];
      lPrice.v.textContent = usd(w.close[k]);
      l50.v.textContent = isNum(w.sma50[k]) ? usd(w.sma50[k]) : "\u2013";
      l350.v.textContent = isNum(w.sma350[k]) ? usd(w.sma350[k]) : "\u2013";
      if (lr) {
        lFit.v.textContent = usd(logAt(lr, t, 0));
        lBand.v.textContent = `${usd(logAt(lr, t, lr.resetLowZ))}–${usd(logAt(lr, t, lr.resetHighZ))}`;
      } else {
        lFit.v.textContent = lBand.v.textContent = "\u2013";
      }
    };
    update();
    chart.subscribeCrosshairMove((param) => {
      const i = param && param.time !== undefined ? tj.get(param.time) : undefined;
      update(i);
    });

    register({
      chart,
      recolor(p) {
        chart.applyOptions(themeOpts(p));
        candles.applyOptions({ upColor: p.up, downColor: p.down, wickUpColor: p.up, wickDownColor: p.down });
        s50.applyOptions({ color: p.ma50 });
        s350.applyOptions({ color: p.ma350 });
        if (fit) fit.applyOptions({ color: p.fit });
        if (rHi) rHi.applyOptions({ color: p.reset });
        if (rLo) rLo.applyOptions({ color: p.reset });
        box.style.setProperty("--pc-ink", p.ink);
      },
    });
    return { candles };
  }

  // ---- generic small line chart ----
  function lineChart(box, series, opts) {
    const L = global.LightweightCharts;
    const p0 = PAL[st.theme];
    const chart = L.createChart(box, chartOpts(p0, true));
    const fmt = opts.fmt || ((v) => v.toFixed(2));
    const s = chart.addSeries(L.LineSeries, {
      color: opts.color ? p0[opts.color] : p0.ink,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 3,
      priceFormat: pf(fmt),
    });
    const getV = opts.v || ((p) => p.v);
    const ptsOf = (arr, get) => {
      const out = [];
      for (const p of arr || []) {
        if (p && isNum(p.t)) {
          const v = get(p);
          if (isNum(v)) out.push({ time: p.t, value: v });
        }
      }
      return out;
    };
    s.setData(ptsOf(opts.points || series, getV));
    let s2 = null;
    if (opts.second) {
      s2 = chart.addSeries(L.LineSeries, {
        color: p0[opts.second.color],
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        priceFormat: pf(fmt),
      });
      s2.setData(ptsOf(opts.second.points || opts.points || series, opts.second.v || getV));
    }
    if (isNum(opts.line)) {
      s.createPriceLine({ price: opts.line, color: alpha(p0.mid, 0.8), lineWidth: 1, lineStyle: L.LineStyle.Dashed, axisLabelVisible: false, title: "" });
    }
    register({
      chart,
      recolor(p) {
        chart.applyOptions(themeOpts(p));
        chart.applyOptions({ grid: { vertLines: { visible: false }, horzLines: { visible: false } } });
        s.applyOptions({ color: opts.color ? p[opts.color] : p.ink });
        if (s2) s2.applyOptions({ color: p[opts.second.color] });
      },
    });
    return { chart, series: s };
  }

  // ---- quarterly candle chart ----
  function quarterChart(box) {
    const L = global.LightweightCharts;
    const d = st.data;
    const p0 = PAL[st.theme];
    const chart = L.createChart(box, chartOpts(p0, true));
    const cs = chart.addSeries(L.CandlestickSeries, {
      upColor: p0.bull, downColor: p0.bear, borderVisible: false, wickUpColor: p0.bull, wickDownColor: p0.bear,
      priceFormat: pf(priceAxis),
    });
    cs.setData(d.quarter.quarters.map((q) => ({ time: q.t, open: q.open, high: q.high, low: q.low, close: q.close })));
    register({
      chart,
      recolor(p) {
        chart.applyOptions(themeOpts(p));
        chart.applyOptions({ grid: { vertLines: { visible: false }, horzLines: { visible: false } } });
        cs.applyOptions({ upColor: p.bull, downColor: p.bear, wickUpColor: p.bull, wickDownColor: p.bear });
      },
    });
  }

  // ---------------------------------------------------------------- cards
  function cardShell(meta, r, opts) {
    const node = el("article", "oc-card");
    node.dataset.key = opts.key;
    const head = el("div", "oc-card-head");
    const ttl = el("div", "oc-card-ttl");
    const nameRow = el("div", "oc-card-name-row");
    nameRow.append(el("h4", "oc-card-name", meta.name), helpBtn(meta));
    ttl.append(nameRow, el("p", "oc-card-means", opts.means || ""));
    head.append(ttl, chip(toneWord(r.tone), toneChip(r.tone), `Reading: ${r.zone}`));
    node.append(head);
    const valRow = el("div", "oc-card-value-row");
    valRow.append(el("p", "oc-card-value num", r.display));
    if (r.zone && r.zone !== r.display) valRow.append(el("span", "oc-card-zone", r.zone));
    node.append(valRow, el("p", "oc-card-text", r.text));
    if (opts.extra) node.append(opts.extra);
    if (opts.chart) {
      const box = el("div", "pc-mini");
      node.append(box);
      pendingMounts.push(() => opts.chart(box));
    }
    if (opts.foot) node.append(el("p", "oc-card-foot", `Source: ${opts.foot}`));
    return node;
  }

  // short clause for the verdict sentence
  const CLAUSE = {
    mvrvZ: (r) => `MVRV Z is ${r.display} (${r.zone.toLowerCase()})`,
    ma350w: (r) => `price trades at ${r.display} the 350-week average`,
    logreg: (r) => `${Math.abs(r.value).toFixed(2)}\u03c3 ${r.value < 0 ? "below" : "above"} the log trend`,
    sma50w: (r) => `price trades at ${r.display} the 50-week average`,
    quarterly: (r) => `the quarter is ${isNum(r.value) ? pct(r.value) : r.display} so far`,
    lowopen: (r) => `the cycle-low weekly open is ${r.display}`,
    halving: (r) => `${r.display} after the 2024 halving`,
    dxy: (r) => `DXY is ${r.display}`,
    spx: (r) => `the BTC/SPX ratio is ${r.display}`,
    teny: (r) => `the 10Y yield is ${r.display}`,
    silver: (r) => `silver is ${r.display}`,
    btcgbp: (r) => `BTC/GBP is ${r.display}`,
    dominance: (r) => `BTC dominance is ${r.display}`,
  };

  function verdictPanel(d, reads, cyc) {
    const word = cyc.label;
    const tone = cyc.tone === "bull" ? "cheap" : cyc.tone === "bear" ? "hot" : "fair";
    const sign = Math.sign(cyc.score);
    const top = Object.keys(reads)
      .filter((k) => reads[k] && CLAUSE[k])
      .map((k) => ({ k, pull: (P().WEIGHTS[k] || 0) * reads[k].score }))
      .filter((x) => x.pull !== 0 && (sign === 0 || Math.sign(x.pull) === sign))
      .sort((a, b) => Math.abs(b.pull) - Math.abs(a.pull))
      .slice(0, 3);
    const clauses = top.map((x) => CLAUSE[x.k](reads[x.k]));
    let sentence;
    if (!clauses.length) sentence = "The models are split, with no strong signal either way.";
    else if (sign === 0) sentence = `The models are split: ${joinAnd(clauses)}.`;
    else sentence = `${clauses[0].charAt(0).toUpperCase()}${clauses[0].slice(1)}${clauses.length > 1 ? ", " + joinAnd(clauses.slice(1)) : ""}.`;

    const node = el("section", "oc-verdict");
    node.dataset.tone = tone;
    node.setAttribute("aria-label", "Verdict");
    const main = el("div", "oc-v-main");
    main.append(
      el("p", "oc-v-q", "Where do Mr. P's models point right now?"),
      el("h3", "oc-v-word", word),
      el("p", "oc-v-why", sentence),
    );

    const side = el("div", "oc-v-side");
    const scale = el("div", "oc-scale");
    scale.setAttribute("role", "img");
    scale.setAttribute("aria-label", `Score ${cyc.score.toFixed(2)} on a scale from -1, bearish, to +1, bullish`);
    const mark = el("span", "oc-scale-mark");
    mark.style.left = `${((cyc.score + 1) / 2) * 100}%`;
    scale.append(mark);
    const legend = el("div", "oc-scale-legend");
    legend.setAttribute("aria-hidden", "true");
    legend.append(el("span", "oc-sl-hot", "Bearish"), el("span", null, "Mixed"), el("span", "oc-sl-cheap", "Bullish"));
    const score = el("p", "oc-v-score");
    const num = el("span", "num", `${cyc.score > 0 ? "+" : ""}${cyc.score.toFixed(2)}`);
    score.append(document.createTextNode("Score "), num, document.createTextNode(` from \u22121 to +1, based on ${cyc.total} models.`));
    score.dataset.tip = "Weighted average of every model read: +1 means every model supports the accumulation case, -1 means every model warns of caution. Moves over weeks and months.";
    const counts = el("div", "pc-counts");
    counts.append(
      chip(`${cyc.counts.bull} bullish`, "cheap"),
      chip(`${cyc.counts.neutral} neutral`, "fair"),
      chip(`${cyc.counts.bear} bearish`, "hot"),
    );
    const fine = el("p", "oc-fine", "Rule-based replication of his public framework. Not financial advice, not affiliated with ProfitCircle.");
    side.append(scale, legend, score, counts, fine);
    node.append(main, side);
    return node;
  }

  function sectionHead(title, sub, count) {
    const head = el("div", "oc-sec-head");
    head.append(el("h3", "oc-sec-title", title), el("p", "oc-sec-sub", sub));
    if (count) head.append(el("p", "oc-sec-count", count));
    return head;
  }

  // ---------------------------------------------------------------- render
  function renderData() {
    pendingMounts = [];
    const d = st.data;
    const reads = {};
    for (const k of Object.keys(P().META)) reads[k] = P().read(k, d);
    const cyc = P().cycle(d);
    const upd = Date.parse(d.updated);
    st.updated.textContent = Number.isFinite(upd) ? `Data to ${fmtDate(upd / 1000)}` : "";
    st.updated.dataset.tip = "Coin Metrics Community daily data for BTC; cross-asset data from Yahoo Finance, FRED, Binance and CoinGecko.";

    const frag = el("div", "pc-main");

    // ---- verdict
    frag.append(verdictPanel(d, reads, cyc));

    // ---- section 1: cycle models
    const sec1 = el("section", "oc-sec");
    sec1.append(sectionHead(
      "Where is Bitcoin in its cycle?",
      "The valuation, average and time models he leads with: is the market cheap, and has the bottom structure formed?",
      `${Object.keys(reads).filter((k) => reads[k]).length} of ${Object.keys(reads).length} models available`,
    ));
    const grid1 = el("div", "oc-grid");

    // long-term framework chart (full width hero card)
    const heroCard = el("article", "oc-card oc-card-hero");
    const heroHead = el("div", "oc-card-head");
    const hTtl = el("div", "oc-card-ttl");
    const hRow = el("div", "oc-card-name-row");
    hRow.append(el("h4", "oc-card-name", "Long-term framework"), helpBtn({ name: "Long-term framework", help: "Weekly BTC candles with the 50-week and 350-week averages, a logarithmic trend fitted to all history (dashed grey), and the model reset band at -1.8 to -2 standard deviations below that trend (orange dashes)." }));
    hTtl.append(hRow, el("p", "oc-card-means", "Weekly candles, 50W and 350W averages, log trend and reset band"));
    heroHead.append(hTtl, chip(
      d.sma350w && d.price.value < d.sma350w.value ? "Below 350W" : "Above 350W",
      d.sma350w && d.price.value < d.sma350w.value ? "cheap" : "fair",
      "Where price sits against the 350-week average",
    ));
    const how = el("p", "oc-hero-how", "Weekly closes only, the timeframe he trades on. Green: 50-week average, his reclaim confirmation. Purple: 350-week average, the rare long-term value region. Grey dashes: log trend across all history. Orange dashes: the model reset band, about -1.8 to -2 standard deviations below the trend.");
    const lg = el("div", "oc-legend");
    const hBox = el("div", "oc-hero-chart pc-hero-chart");
    hBox.append(lg);
    heroCard.append(heroHead, how, hBox);
    grid1.append(heroCard);

    // MVRV Z card
    const rz = reads.mvrvZ;
    if (rz) {
      grid1.append(cardShell(P().META.mvrvZ, rz, {
        key: "mvrvZ",
        means: "Market value against realized value, in standard deviations",
        chart: (box) => lineChart(box, null, { points: d.mvrvZHistory.t.map((t, i) => ({ t, v: d.mvrvZHistory.v[i] })), v: (p) => p.v, fmt: (v) => v.toFixed(2), line: 0 }),
        foot: d.sources.btc,
      }));
    }
    // 350W + 50W + log cards
    const wkPoints = d.weekly.t.map((t, i) => ({ t, close: d.weekly.close[i], sma50: d.weekly.sma50[i], sma350: d.weekly.sma350[i] }));
    const avgChart = (avgKey, colorKey) => (box) =>
      lineChart(box, null, {
        points: wkPoints,
        v: (p) => p.close,
        color: "ink",
        fmt: priceAxis,
        second: { points: wkPoints, v: (p) => p[avgKey], color: colorKey },
      });
    if (reads.ma350w) {
      grid1.append(cardShell(P().META.ma350w, reads.ma350w, { key: "ma350w", means: MEANS.ma350w, chart: avgChart("sma350", "ma350"), foot: "Coin Metrics Community" }));
    }
    if (reads.sma50w) {
      grid1.append(cardShell(P().META.sma50w, reads.sma50w, { key: "sma50w", means: MEANS.sma50w, chart: avgChart("sma50", "ma50"), foot: "Coin Metrics Community" }));
    }
    if (reads.logreg) grid1.append(cardShell(P().META.logreg, reads.logreg, { key: "logreg", means: MEANS.logreg, foot: "Coin Metrics Community" }));
    // quarterly card with candle chart
    if (reads.quarterly) {
      const meta = P().META.quarterly;
      grid1.append(cardShell(meta, reads.quarterly, {
        key: "quarterly",
        means: "Three-month candles (open = prior quarter close, range from daily closes)",
        chart: (box) => quarterChart(box),
        foot: "Coin Metrics Community",
      }));
    }
    if (reads.lowopen) grid1.append(cardShell(P().META.lowopen, reads.lowopen, { key: "lowopen", means: "The cycle's lowest weekly opening price", foot: "Coin Metrics Community" }));
    // halving card with timeline
    if (reads.halving) {
      const h = d.halving;
      const extra = el("div", "pc-timeline");
      const rows = [
        ["Halving", h.current.date, `day ${h.current.daysSince} today`],
        ["Cycle peak", `${h.ath ? h.ath.date : "\u2013"} (${h.ath ? "$" + Math.round(h.ath.price).toLocaleString("en-US") : "\u2013"})`, h.ath ? `day ${h.ath.daysFromHalving} after the halving` : ""],
        ["Next halving (est.)", h.next.date, `${h.next.daysTo} days away`],
        ["ATH reclaim windows", `${h.next.reclaimBefore.date} (2024-style) or ${h.next.reclaimTraditional.from} to ${h.next.reclaimTraditional.to}`, "past cycles took 91 to 204 days after"],
        ["Next peak window", `${h.next.peakWindow.from} to ${h.next.peakWindow.to}`, "525 to 547 days after the halving"],
      ];
      for (const [k, v, s] of rows) {
        const row = el("div", "pc-tl-row");
        row.append(el("span", "pc-tl-k", k), el("span", "pc-tl-v num", v), el("span", "pc-tl-s", s));
        extra.append(row);
      }
      grid1.append(cardShell(P().META.halving, reads.halving, { key: "halving", means: "Time since the halving and historical windows", extra, foot: "Halving dates and offsets he cites" }));
    }
    sec1.append(grid1);
    frag.append(sec1);

    // ---- section 2: macro
    const sec2 = el("section", "oc-sec");
    sec2.append(sectionHead(
      "What does the macro say?",
      "Cross-asset reads he pairs with Bitcoin: dollar, stocks, yields, metals, the pound and altcoins.",
      "",
    ));
    const grid2 = el("div", "oc-grid");
    const c = d.cross;
    if (reads.dxy && c.dxy) {
      grid2.append(cardShell(P().META.dxy, reads.dxy, {
        key: "dxy",
        means: `Dollar index, ${pct(c.dxy.c30d)} over 30 days`,
        chart: (box) => lineChart(box, c.dxy.series, { fmt: (v) => v.toFixed(2) }),
        foot: d.sources.dxy,
      }));
    }
    if (reads.spx && c.spx && c.btcspx) {
      grid2.append(cardShell(P().META.spx, reads.spx, {
        key: "spx",
        means: `S&P 500 ${int(c.spx.last)} (${pct(c.spx.c30d)} 30d); BTC/SPX ratio chart`,
        chart: (box) => lineChart(box, c.btcspx.series, { fmt: (v) => v.toFixed(2) }),
        foot: `${d.sources.spx}; ratio from Coin Metrics BTC`,
      }));
    }
    if (reads.teny && c.teny) {
      grid2.append(cardShell(P().META.teny, reads.teny, {
        key: "teny",
        means: "Real-yield headwind proxy",
        chart: (box) => lineChart(box, c.teny.series, { fmt: (v) => v.toFixed(2) + "%" }),
        foot: d.sources.teny,
      }));
    }
    if (reads.silver && c.silver) {
      grid2.append(cardShell(P().META.silver, reads.silver, {
        key: "silver",
        means: `Silver ${usd(c.silver.last)} (${pct(c.silver.c30d)} 30d); BTC buys ${c.btcsilver && isNum(c.btcsilver.last) ? Math.round(c.btcsilver.last) : "\u2013"} oz`,
        chart: (box) => lineChart(box, c.silver.series, { fmt: (v) => "$" + v.toFixed(2) }),
        foot: d.sources.silver,
      }));
    }
    if (reads.btcgbp && c.btcgbp) {
      grid2.append(cardShell(P().META.btcgbp, reads.btcgbp, {
        key: "btcgbp",
        means: "Bitcoin priced in British pounds",
        chart: (box) => lineChart(box, c.btcgbp.series, { fmt: (v) => "£" + Math.round(v).toLocaleString("en-US") }),
        foot: d.sources.btcgbp,
      }));
    }
    if (reads.dominance) {
      const extra = el("div", "pc-altlist");
      if (c.alts && c.alts.items) {
        const hdr = el("div", "pc-alt-row pc-alt-head");
        hdr.append(el("span", "pc-alt-id", "Alt"), el("span"), el("span", "pc-alt-h", "7d"), el("span", "pc-alt-h", "30d"));
        extra.append(hdr);
        const sorted = c.alts.items.slice().sort((a, b) => (a.r7d || 0) - (b.r7d || 0));
        for (const it of sorted) {
          const row = el("div", "pc-alt-row");
          row.append(el("span", "pc-alt-id", it.id));
          const bar = el("span", "pc-alt-bar");
          const fill = el("i");
          const r = it.r7d || 0;
          fill.style.width = `${Math.min(100, Math.abs(r) * 400)}%`;
          fill.dataset.tone = r < 0 ? "neg" : "pos";
          bar.append(fill);
          row.append(bar, el("b", "num", pct(it.r7d)), el("span", "pc-alt-r30 num", pct(it.r30d)));
          extra.append(row);
        }
        extra.append(el("p", "pc-alt-cap", `7d and 30d change of each alt against BTC. Red = losing to BTC.`));
      }
      grid2.append(cardShell(P().META.dominance, reads.dominance, {
        key: "dominance",
        means: "BTC dominance and alt/BTC moves",
        extra,
        foot: `${d.sources.dominance}; ${d.sources.alts}`,
      }));
    }
    sec2.append(grid2);
    frag.append(sec2);

    // ---- section 3: levels
    const sec3 = el("section", "oc-sec");
    sec3.append(sectionHead(
      "Levels and closing conditions",
      "He trades candle closes near a level, not wicks. A close near the level opens the next target; a close through a weekly or monthly level can invalidate the thesis.",
      "",
    ));
    const grid3 = el("div", "oc-grid");
    const lvCard = el("article", "oc-card oc-card-hero");
    lvCard.append(el("h4", "oc-card-name", "Live model levels"), el("p", "oc-card-means", "Computed from the latest daily close"));
    const table = el("div", "pc-levels");
    const price = d.price.value;
    const row = (k, v, s, tone) => {
      const r = el("div", "pc-lv-row");
      r.append(el("span", "pc-lv-k", k), el("b", "pc-lv-v num", v), el("span", "pc-lv-s", s));
      if (tone) r.dataset.tone = tone;
      table.append(r);
    };
    const diffPct = (lvl) => (lvl ? `${Math.abs((price / lvl - 1) * 100).toFixed(0)}%` : "");
    if (d.sma50w && isNum(d.sma50w.value)) row("50-week SMA", usd(d.sma50w.value), `price is ${diffPct(d.sma50w.value)} ${price < d.sma50w.value ? "below" : "above"}; a weekly close above it is his reclaim confirmation`, price < d.sma50w.value ? "bear" : "bull");
    if (d.sma350w && isNum(d.sma350w.value)) row("350-week SMA", usd(d.sma350w.value), `price is ${diffPct(d.sma350w.value)} ${price < d.sma350w.value ? "below" : "above"}; the long-run value region`, price < d.sma350w.value ? "bull" : "mid");
    if (d.logreg && d.logreg.now) row("Log reset band", `${usd(d.logreg.now.resetLow)} \u2013 ${usd(d.logreg.now.resetHigh)}`, `price is ${price >= d.logreg.now.resetHigh ? Math.round((price / d.logreg.now.resetHigh - 1) * 100) + "% above the top" : price > d.logreg.now.resetLow ? "inside the band" : Math.round((1 - price / d.logreg.now.resetLow) * 100) + "% below the bottom"}`, price <= d.logreg.now.resetHigh ? "bull" : "mid");
    if (d.lowOpen && d.lowOpen.current) row("Cycle-low weekly open", usd(d.lowOpen.current.minOpen), `week of ${fmtDate(d.lowOpen.current.week)}; price is ${d.lowOpen.current.holding ? "above" : "below"} it`, d.lowOpen.current.holding ? "bull" : "bear");
    if (d.quarter && d.quarter.current) row("Quarter open", usd(d.quarter.current.open), `${d.quarter.current.label}: range ${usd(d.quarter.current.low)} \u2013 ${usd(d.quarter.current.high)}, ${pct(d.quarter.current.ret)} so far`, d.quarter.current.ret >= 0 ? "bull" : "bear");
    if (d.weekNow) row("Week open", usd(d.weekNow.open), `this week: range ${usd(d.weekNow.low)} \u2013 ${usd(d.weekNow.high)}`, price >= d.weekNow.open ? "bull" : "bear");
    if (d.monthNow) row("Month open", usd(d.monthNow.open), `this month: range ${usd(d.monthNow.low)} \u2013 ${usd(d.monthNow.high)}`, price >= d.monthNow.open ? "bull" : "bear");
    row("Price", usd(price), `Coin Metrics close, ${fmtDate(d.price.t)}`, "mid");
    lvCard.append(table);
    grid3.append(lvCard);

    const pub = el("article", "oc-card");
    pub.append(el("h4", "oc-card-name", "Published levels (Dec 2026 update)"), el("p", "oc-card-means", "Levels Mr. P stated in his \"87K to 40K Completed... What's Next?\" update; shown for reference, not recalculated"));
    const pubList = el("div", "pc-levels");
    for (const it of P().PUBLISHED) {
      const r = el("div", "pc-lv-row");
      r.append(el("span", "pc-lv-k", it.label), el("b", "pc-lv-v num", it.value), el("span", "pc-lv-s", ""));
      pubList.append(r);
    }
    pub.append(pubList);
    grid3.append(pub);
    sec3.append(grid3);
    frag.append(sec3);

    // ---- section 4: method
    const sec4 = el("section", "oc-sec");
    sec4.append(sectionHead("How this was replicated", "Every read is rule-based and recalculated from live data. The same rules turn bearish when price or macro flips.", ""));
    const notes = el("article", "oc-card oc-card-hero pc-notes");
    const ul = el("ul", "pc-list");
    for (const t of [
      "MVRV Z-Score below zero as the bottoming zone, with the caveat from his own post that a bottoming formation can take weeks.",
      "350-week SMA: a return to this rarely-touched average as a long-term value region.",
      "Logarithmic regression on all BTC history (OLS of log price on log time). The reset band at -1.8σ to -2σ reproduces his published Dec 2026 reset zone ($42.2K-$37.2K) from live Coin Metrics closes.",
      "50-week SMA reclaim: a weekly close back above it is the confirmation; past ultimate lows formed at reclaim and ATH followed 86-575 days later.",
      "Quarterly candles: three-month open, close and return; a red quarter can be the final one, a first green quarter supports the turn.",
      "Lowest weekly opening price: the cycle's lowest weekly open is the bottom-structure line.",
      "Halving clock: ATH reclaim offsets (+91, +179, +204, -43 days) and post-halving peaks 525-547 days after the halving (next halving estimated Apr 12, 2028).",
      "Macro: DXY (105 target/exhaustion), S&P 500 and BTC/SPX, 10Y yield (real-yield headwind), silver and BTC/silver, BTC/GBP, BTC dominance and alt/BTC capitulation.",
      "Closing Theory: a close near a key level implies continuation to the next level; candle closes, not wicks, decide.",
    ]) {
      const li = el("li");
      li.textContent = t;
      ul.append(li);
    }
    notes.append(ul, el("p", "oc-card-foot", "Sources: public posts and articles of Mr. P (@ProfitCircle_; Profit Circle), Dec 2026 and earlier. Data: Coin Metrics Community, Yahoo Finance, FRED, Binance, CoinGecko. Not financial advice and not affiliated with Profit Circle."));
    sec4.append(notes);
    frag.append(sec4);

    st.main.replaceChildren(frag);
    // charts mount after the DOM is in the document so autoSize can measure boxes
    heroChart(d, hBox, lg);
    for (const fn of pendingMounts) fn();
    pendingMounts = [];
  }

  // The card callbacks create charts at build time; boxes are not in the DOM yet at
  // that moment, so their autoSize observer picks them up once appended. Recolour
  // needs the container CSS vars set on the root.
  const MEANS = {
    mvrvZ: "Market value against realized value, in standard deviations",
    ma350w: "Price against its 350-week average (about 6.7 years)",
    logreg: "Price against a curved long-term trend, in standard deviations",
    sma50w: "Price against its 50-week average and the reclaim signal",
    logregNote: "",
    quarterly: "Three-month candles (open = prior quarter close, range from daily closes)",
    lowopen: "The cycle's lowest weekly opening price",
    halving: "Time since the halving and historical windows",
  };

  // ---------------------------------------------------------------- theme + shell
  function applyThemeVars() {
    const p = PAL[st.theme];
    for (const k of ["ink", "ma50", "ma350", "fit", "reset"]) st.root.style.setProperty(`--pc-${k}`, p[k]);
  }
  function setTheme(name) {
    if (!PAL[name] || name === st.theme) return;
    st.theme = name;
    if (!st.root) return;
    applyThemeVars();
    for (const c of st.charts) c.recolor(PAL[name]);
  }

  function renderLoading() {
    const box = el("div", "oc-state");
    box.setAttribute("role", "status");
    box.append(el("span", "oc-spinner"), el("p", "oc-state-title", "Loading the Mr. P playbook\u2026"));
    st.main.replaceChildren(box);
    st.updated.textContent = "";
  }
  function renderError() {
    const box = el("div", "oc-state");
    box.setAttribute("role", "alert");
    const btn = el("button", "oc-btn", "Retry");
    btn.type = "button";
    btn.dataset.retry = "";
    box.append(
      el("p", "oc-state-title", "The playbook data didn't load."),
      el("p", "oc-state-text", "The data source didn't answer. Check your connection, then try again."),
      btn,
    );
    st.main.replaceChildren(box);
  }

  function load() {
    const gen = ++st.gen;
    destroyCharts();
    renderLoading();
    fetchData()
      .then((d) => {
        if (gen !== st.gen || !st.root) return;
        if (!d || !d.price || !d.weekly || !d.quarter) throw new Error("Unexpected profitcircle payload");
        st.data = d;
        renderData();
      })
      .catch((err) => {
        if (gen !== st.gen || !st.root) return;
        console.warn("[profitcircle-view]", err);
        destroyCharts();
        renderError();
      });
  }

  function build() {
    const root = el("div", "oc-view pc-view");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "Mr. P playbook");
    root.tabIndex = -1;
    const head = el("header", "oc-head");
    const title = el("h2", "oc-title", "Mr. P playbook");
    const tag = el("span", "pc-tag", "Replicating @ProfitCircle_'s framework");
    const updated = el("span", "oc-updated num");
    const close = el("button", "icon-btn oc-close");
    close.type = "button";
    close.setAttribute("aria-label", "Close Mr. P playbook");
    close.dataset.tip = "Close (Esc)";
    close.append(icon("i-x"));
    head.append(title, tag, updated, el("span", "oc-spacer"), close);
    const scroll = el("div", "oc-scroll");
    const main = el("div", "oc-main");
    scroll.append(main);
    root.append(head, scroll);
    root.addEventListener("keydown", onKey);
    root.addEventListener("click", onClick);
    st.root = root;
    st.main = main;
    st.scroll = scroll;
    st.updated = updated;
  }

  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    e.stopPropagation();
  }
  function onClick(e) {
    const t = e.target.closest("button");
    if (!t || !st.root.contains(t)) return;
    if (t.classList.contains("oc-close")) close();
    else if (t.dataset.retry !== undefined) load();
  }

  function open(opts) {
    st.opts = opts || {};
    const theme = st.opts.theme || document.documentElement.getAttribute("data-theme") || "dark";
    if (st.root) {
      setTheme(theme);
      return;
    }
    st.theme = PAL[theme] ? theme : "dark";
    st.opener = document.activeElement;
    build();
    applyThemeVars();
    document.body.appendChild(st.root);
    st.root.focus({ preventScroll: true });
    load();
  }

  function close() {
    if (!st.root) return;
    st.gen++;
    destroyCharts();
    st.root.remove();
    st.root = st.main = st.scroll = st.updated = null;
    st.data = null;
    const opener = st.opener;
    const onClose = st.opts.onClose;
    st.opener = null;
    st.opts = {};
    if (opener && opener.isConnected && typeof opener.focus === "function") opener.focus({ preventScroll: true });
    if (typeof onClose === "function") onClose();
  }

  global.PulseProfitCircleView = { open, close, isOpen: () => !!st.root, setTheme };
})(window);
