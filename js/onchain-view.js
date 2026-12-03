// js/onchain-view.js -- Full-screen on-chain view for BTC / ETH (data from /api/onchain).
// Depends on globals `PulseOnchainMetrics` (js/onchain.js) and `LightweightCharts` (v5).
// Exposes global `PulseOnchainView`: open(asset, opts), close(), isOpen(), setTheme(name), setAsset(asset).
// opts: { theme: "dark" | "light", onClose: fn, load: (asset) => Promise<data> }. Without `load`
// the view fetches /api/onchain itself and keeps one request per asset for the page session.
//
// Layout for a newcomer: a verdict (Cheap / Fair / Expensive) with the strongest reasons in one
// sentence, then the metrics in three plain-question sections. Each card leads with the value,
// a verdict chip and the plain read; its chart shades the cheap and expensive zones.
//
// Charts plot one point per week (the Mondays the API keeps for old history, plus the latest
// day) so the time axis has even spacing; the API's newest three years are daily, which would
// otherwise stretch them across most of the axis.
(function (global) {
  "use strict";

  const DAY = 86400;
  const ASSETS = { btc: "BTC", eth: "ETH" };
  const NAMES = { btc: "Bitcoin", eth: "Ether" };
  const FONT = "'Chivo Mono', ui-monospace, Menlo, Consolas, monospace";
  const SVG = "http://www.w3.org/2000/svg";

  // Chart ink per theme. Grid, axis and crosshair follow js/chart.js THEMES.
  const PAL = {
    dark: {
      bg: "#0d0d0d", axis: "#8a8a85", grid: "rgba(255, 255, 255, 0.035)", border: "#1c1c1c",
      cross: "rgba(255, 255, 255, 0.28)", label: "#2a2a2a", rbMix: 0.3,
      ink: "#d4d4d4", rp: "#f7931a", band: "#2ec4b6", wma: "#c792ea",
      cheap: "#4cc38a", hot: "#f2566f", mid: "#85857f",
    },
    light: {
      bg: "#fbfbfa", axis: "#6b6a65", grid: "rgba(0, 0, 0, 0.045)", border: "#e7e6e2",
      cross: "rgba(0, 0, 0, 0.3)", label: "#1a1a1a", rbMix: 0.34,
      ink: "#2c2c2c", rp: "#a35500", band: "#08685f", wma: "#8a46c2",
      cheap: "#13633e", hot: "#c92a46", mid: "#6b6a65",
    },
  };
  // Rainbow bands, cheapest (blue) to most expensive (red).
  const RAINBOW = ["#3b4cc0", "#3f7fd9", "#2aa7c9", "#33b07f", "#8cc63f", "#e3c22f", "#f39b32", "#ec6432", "#d42f3e"];

  // ---------------------------------------------------------------- formatting
  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const usd = (v) =>
    "$" + (v >= 1000 ? Math.round(v).toLocaleString("en-US") : v >= 1 ? v.toFixed(2) : v.toPrecision(3));
  function cmp(v) {
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1) + "B";
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M";
    if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "k";
    if (a >= 100) return v.toFixed(0);
    if (a >= 10) return v.toFixed(1);
    if (a >= 1 || a === 0) return v.toFixed(2);
    return v.toPrecision(2);
  }
  const usdAxis = (v) => "$" + cmp(v);
  const x2 = (v) => v.toFixed(2);
  const x3 = (v) => v.toFixed(3);
  const int = (v) => String(Math.round(v));
  const fmtDate = (t) =>
    new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  const yearOf = (t) => new Date(t * 1000).getUTCFullYear();
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const alpha = (h, a) => `rgba(${hex(h).join(", ")}, ${a})`;
  const mix = (a, b, t) => {
    const pb = hex(b);
    return "#" + hex(a).map((x, i) => Math.round(x * t + pb[i] * (1 - t)).toString(16).padStart(2, "0")).join("");
  };
  // Metric tone -> verdict word and chip tone.
  const VERDICT = { bull: "Cheap", neutral: "Fair", bear: "Expensive" };
  const chipTone = (tone) => (tone === "bull" ? "cheap" : tone === "bear" ? "hot" : "fair");

  // ---------------------------------------------------------------- series per card
  const col = (k) => (d, i) => (d.s[k] && isNum(d.s[k][i]) ? d.s[k][i] : null);
  const ratio = (a, b) => {
    const fa = col(a);
    const fb = col(b);
    return (d, i) => {
      const x = fa(d, i);
      const y = fb(d, i);
      return x !== null && y ? x / y : null;
    };
  };
  // 7-day average of daily SOPR ending at row i (old rows are weekly, so the average is the row itself).
  function soprAvg(d, i) {
    const c = d.s.sopr;
    if (!c) return null;
    let sum = 0;
    let n = 0;
    for (let j = i; j >= 0 && d.t[i] - d.t[j] < 7 * DAY; j--) {
      if (isNum(c[j])) {
        sum += c[j];
        n++;
      }
    }
    return n ? sum / n : null;
  }

  // Card charts. `cheap`: values below it are shaded green; `hot`: values above it are shaded red;
  // `even`: a neutral reference line. Thresholds follow the META levels in js/onchain.js.
  const CARDS = {
    rp: { hero: true },
    mvrv: { label: "MVRV", v: col("mvrv"), f: x2, cheap: 1, hot: 3.5 },
    mvrvZ: { label: "Z-score", v: col("mvrvZ"), f: x2, cheap: 0, hot: 7 },
    nupl: { label: "NUPL", v: col("nupl"), f: x2, cheap: 0, hot: 0.75 },
    mayer: { label: "Price ÷ 200-day average", v: col("mayer"), f: x2, cheap: 0.8, hot: 2.4 },
    wma200: { label: "Price ÷ 200-week average", v: ratio("price", "wma200"), f: x2, cheap: 1, hot: 3, log: true },
    rainbow: { strip: true },
    pi: { label: "111-day ÷ (2 × 350-day average)", v: ratio("pi111", "pi350x2"), f: x2, hot: 1, hotLabel: "Top signal above 1" },
    sopr: { label: "7-day average", v: soprAvg, f: x3, cheap: 1, cheapLabel: "Selling at a loss below 1" },
    rhodl: { label: "RHODL ratio", v: col("rhodl"), f: cmp, cheap: 1000, hot: 10000, log: true },
    reserveRisk: { label: "Reserve Risk", v: col("reserveRisk"), f: (v) => v.toPrecision(2), cheap: 0.0026, hot: 0.02, log: true },
    hash: { label: "30-day ÷ 60-day hash rate", v: ratio("hash30", "hash60"), f: x3, even: 1, evenLabel: "Below 1: miners under stress" },
    puell: { label: "Puell Multiple", v: col("puell"), f: x2, cheap: 0.5, hot: 4 },
    fng: { label: "Index, 0 to 100", v: col("fng"), f: int, cheap: 25, hot: 75, range: [0, 100], cheapLabel: "Extreme fear below 25", hotLabel: "Extreme greed above 75" },
  };
  // Payload series a metric needs, for finding the reason it is missing.
  const DEPS = { pi: ["pi111", "pi350x2"], hash: ["hash30", "hash60"], rp: ["rp", "price"], wma200: ["wma200", "price"] };

  const SECTIONS = [
    {
      title: "Is it cheap right now?",
      sub: "Today's price against what holders paid and against long-run averages.",
      keys: ["rp", "mvrv", "mvrvZ", "nupl", "mayer", "wma200", "rainbow", "pi"],
    },
    {
      title: "What are holders and miners doing?",
      sub: "Whether coins are being sold at a loss, who holds them, and how miners are doing.",
      keys: ["sopr", "rhodl", "reserveRisk", "hash", "puell"],
    },
    {
      title: "How is the mood?",
      sub: "How fearful or greedy the crypto crowd feels today.",
      keys: ["fng"],
    },
  ];

  // One line for newcomers under each metric name.
  const MEANS = {
    rp: "What all holders paid for their coins, on average",
    mvrv: "How far price sits above what holders paid",
    mvrvZ: "MVRV adjusted for how much price usually swings",
    nupl: "Share of market value that is paper profit",
    sopr: "Whether coins sold today were sold at a profit",
    pi: "A moving-average cross that flagged past tops",
    mayer: "Price compared with its 200-day average",
    puell: "Miners' daily income against its one-year average",
    wma200: "Price against its 200-week average, a long-run floor",
    rainbow: "Price against a long-run trend curve",
    fng: "Crowd mood across crypto, from 0 to 100",
    hash: "Whether miners are switching machines off or on",
    rhodl: "Whether long-term holders or recent buyers hold coins",
    reserveRisk: "Holder confidence weighed against today's price",
  };

  // Plain clauses for the verdict sentence, one per metric read.
  function priceOver(d, key) {
    const L = M().latest(d, key);
    const p = L ? col("price")(d, L.i) : null;
    return p !== null && L.v ? p / L.v : null;
  }
  const PHRASE = {
    rp(r, d) {
      const q = priceOver(d, "rp");
      if (q === null) return null;
      if (q < 0.7) return "price is far below what holders paid on average";
      if (q < 1) return "price is below what holders paid on average";
      if (q < 1.5) return "price is close to what holders paid on average";
      return q < 2.4 ? "price is well above what holders paid on average" : "price is far above what holders paid on average";
    },
    mvrv: (r) =>
      r.value < 1 ? "the average holder is at a loss"
        : r.value < 2.4 ? "the average holder is only modestly in profit"
        : r.value < 3.5 ? "the average holder sits on a large profit"
        : "holder profits are at levels seen at past tops",
    mvrvZ: (r) =>
      r.value < 0 ? "market value is under what holders paid, as at past lows"
        : r.value < 3 ? "valuation is far from past top levels"
        : r.value < 7 ? "valuation is high"
        : "valuation is at past top levels",
    nupl: (r) =>
      r.value < 0 ? "the market as a whole is at a paper loss"
        : r.value < 0.25 ? "paper profits are small, as early in past cycles"
        : r.value < 0.5 ? "paper profits are moderate"
        : r.value < 0.75 ? "paper profits are large, as late in past cycles"
        : "paper profits are at euphoric levels",
    sopr: (r) => (r.value < 1 ? "coins moved this week sold at a loss" : "coins moved this week sold at a profit"),
    pi: (r) => (r.value < 0.9 ? "the Pi Cycle top signal is far off" : r.value < 1 ? "the Pi Cycle top signal is close" : "the Pi Cycle top signal has fired"),
    mayer: (r) =>
      r.value < 0.8 ? "price is well under its 200-day average"
        : r.value < 1 ? "price is under its 200-day average"
        : r.value < 2.4 ? "price is above its 200-day average"
        : "price is far above its 200-day average",
    puell: (r) =>
      r.value < 0.5 ? "miners earn far less than usual"
        : r.value < 1 ? "miners earn less than usual"
        : r.value < 4 ? "miners earn more than usual"
        : "miners earn at levels seen near past tops",
    wma200(r, d) {
      const q = priceOver(d, "wma200");
      if (q === null) return null;
      if (q < 1) return "price is below its 200-week average, which is rare";
      if (q < 1.5) return "price is near its 200-week average";
      return q < 3 ? "price is above its 200-week average" : "price is far above its 200-week average";
    },
    rainbow: (r) => `price is in the "${r.zone}" band of its long-run trend`,
    fng: (r) => `the crowd mood is ${r.zone.toLowerCase()}`,
    hash: (r) =>
      r.zone === "Miner capitulation" ? "miners are under stress"
        : r.zone === "Buy signal" ? "miners just recovered from a stress period"
        : "miners are healthy",
    rhodl: (r) =>
      r.tone === "bull" ? "long-term holders hold most coins" : r.tone === "bear" ? "recent buyers hold a large share of coins" : "the holder mix is mid-cycle",
    reserveRisk: (r) =>
      r.tone === "bull" ? "long-term holders are confident while price is low" : r.tone === "bear" ? "holder confidence is low for this price" : "holder confidence is normal",
  };
  // Metrics that say nearly the same thing; the verdict sentence uses one per group.
  const GROUP = {
    rp: "cost", mvrv: "cost", mvrvZ: "cost", nupl: "cost",
    mayer: "trend", wma200: "trend", rainbow: "trend", pi: "trend",
    puell: "miners", hash: "miners", sopr: "holders", rhodl: "holders", reserveRisk: "holders", fng: "mood",
  };

  // ---------------------------------------------------------------- state
  const st = {
    root: null,
    main: null,
    scroll: null,
    updated: null,
    asset: "btc",
    theme: "dark",
    opts: {},
    opener: null,
    data: null,
    gen: 0,
    charts: [], // { chart, recolor(p), dead }
    hero: null, // { setLayer(name, on), fit() }
    layers: { rainbow: false, wma: false },
  };
  const cache = new Map(); // asset -> Promise<data>, own fetch path only
  const sampled = new WeakMap(); // data -> row indices plotted

  const M = () => global.PulseOnchainMetrics;

  function fetchData(asset) {
    if (typeof st.opts.load === "function") return Promise.resolve().then(() => st.opts.load(asset));
    let p = cache.get(asset);
    if (!p) {
      p = fetch(`/api/onchain?asset=${encodeURIComponent(asset)}`).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      });
      cache.set(asset, p);
      p.catch(() => cache.delete(asset));
    }
    return p;
  }

  function sample(d) {
    let idx = sampled.get(d);
    if (idx) return idx;
    idx = [];
    const n = d.t.length;
    // 1970-01-01 was a Thursday, so day number % 7 === 4 is a Monday.
    for (let i = 0; i < n; i++) if (Math.floor(d.t[i] / DAY) % 7 === 4 || i === n - 1) idx.push(i);
    sampled.set(d, idx);
    return idx;
  }

  // ---------------------------------------------------------------- DOM helpers
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function icon(id) {
    const s = document.createElementNS(SVG, "svg");
    s.setAttribute("class", "ic");
    s.setAttribute("aria-hidden", "true");
    const u = document.createElementNS(SVG, "use");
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
  function legendItem(label, colorVar) {
    const it = el("span", "oc-lg");
    if (colorVar) it.style.setProperty("--c", `var(${colorVar})`);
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

  function chartOpts(p, log, small) {
    const L = global.LightweightCharts;
    const o = themeOpts(p);
    o.autoSize = true;
    Object.assign(o.layout, { fontSize: 11, fontFamily: FONT, attributionLogo: false });
    o.crosshair.mode = L.CrosshairMode.Magnet;
    Object.assign(o.crosshair.vertLine, { width: 1, style: L.LineStyle.Dashed });
    Object.assign(o.crosshair.horzLine, { width: 1, style: L.LineStyle.Dashed });
    Object.assign(o.rightPriceScale, {
      mode: log ? L.PriceScaleMode.Logarithmic : L.PriceScaleMode.Normal,
      scaleMargins: small ? { top: 0.12, bottom: 0.1 } : { top: 0.14, bottom: 0.06 },
    });
    Object.assign(o.timeScale, {
      timeVisible: false,
      rightOffset: small ? 1 : 3,
      minBarSpacing: 0.05,
      fixLeftEdge: true,
      lockVisibleTimeRangeOnResize: true,
    });
    if (small) {
      // Thin frame: no grid, no borders, no horizontal crosshair; the zones carry the structure.
      o.grid = { vertLines: { visible: false }, horzLines: { visible: false } };
      o.rightPriceScale.borderVisible = false;
      o.timeScale.borderVisible = false;
      Object.assign(o.crosshair.horzLine, { visible: false, labelVisible: false });
    }
    o.localization = { timeFormatter: fmtDate };
    // Wheel scrolls the page; drag pans, the price axis drags to scale, pinch zooms.
    o.handleScroll = { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false };
    o.handleScale = { mouseWheel: false, pinch: true, axisPressedMouseMove: true, axisDoubleClickReset: true };
    return o;
  }

  const pf = (formatter) => ({ type: "custom", formatter, minMove: 1e-9 });

  function points(ctx, f, log, warmDays) {
    const out = [];
    let from = -Infinity;
    for (let j = 0; j < ctx.idx.length; j++) {
      const v = f(ctx.idx[j]);
      if (v === null || (log && v <= 0)) continue;
      if (warmDays && from === -Infinity) from = ctx.T[j] + warmDays * DAY;
      if (ctx.T[j] >= from) out.push({ time: ctx.T[j], value: v });
    }
    return out;
  }

  // Series primitive that paints under the lines with `draw(scope, chart, series)`.
  function underlay(draw) {
    let chart = null;
    let series = null;
    const view = {
      zOrder: () => "bottom",
      renderer: () => ({
        draw(target) {
          if (series) target.useBitmapCoordinateSpace((scope) => draw(scope, chart, series));
        },
      }),
    };
    return {
      attached(p) {
        chart = p.chart;
        series = p.series;
      },
      detached() {
        chart = series = null;
      },
      paneViews: () => [view],
      updateAllViews() {},
    };
  }

  // Cheap zone (below `cheap`) in green, hot zone (above `hot`) in red. The key under the chart
  // names them. Colors are read at draw time, so a theme change only needs the chart to repaint.
  function zones(spec) {
    return underlay(({ context: c, bitmapSize: size, verticalPixelRatio: vr }, chart, series) => {
      const p = PAL[st.theme];
      const H = size.height;
      const y = (v) => {
        const k = series.priceToCoordinate(v);
        return k === null ? null : Math.max(0, Math.min(H, k * vr));
      };
      if (isNum(spec.cheap)) {
        const y0 = y(spec.cheap);
        if (y0 !== null) {
          c.fillStyle = alpha(p.cheap, st.theme === "dark" ? 0.14 : 0.12);
          c.fillRect(0, y0, size.width, H - y0);
        }
      }
      if (isNum(spec.hot)) {
        const y1 = y(spec.hot);
        if (y1 !== null) {
          c.fillStyle = alpha(p.hot, st.theme === "dark" ? 0.12 : 0.09);
          c.fillRect(0, 0, size.width, y1);
        }
      }
    });
  }

  function zoneKey(spec) {
    const row = el("p", "oc-zkey");
    const item = (tone, text) => {
      const it = el("span", "oc-zk");
      it.dataset.tone = tone;
      it.append(el("span", "oc-zk-sw"), document.createTextNode(text));
      row.append(it);
    };
    if (isNum(spec.cheap)) item("cheap", spec.cheapLabel || `Cheap below ${spec.f(spec.cheap)}`);
    if (isNum(spec.hot)) item("hot", spec.hotLabel || `Expensive above ${spec.f(spec.hot)}`);
    if (isNum(spec.even)) item("mid", spec.evenLabel);
    return row;
  }

  // Shaded area between two price paths given per plotted week: [{ time, a, b }].
  function between(items, colorKey, a) {
    return underlay(({ context: c, horizontalPixelRatio: hr, verticalPixelRatio: vr }, chart, series) => {
      if (!items.length) return;
      const ts = chart.timeScale();
      const top = [];
      const bot = [];
      for (const it of items) {
        const x = ts.timeToCoordinate(it.time);
        const ya = series.priceToCoordinate(it.a);
        const yb = series.priceToCoordinate(it.b);
        if (x === null || ya === null || yb === null) continue;
        top.push([x * hr, ya * vr]);
        bot.push([x * hr, yb * vr]);
      }
      if (top.length < 2) return;
      c.beginPath();
      c.moveTo(top[0][0], top[0][1]);
      for (let k = 1; k < top.length; k++) c.lineTo(top[k][0], top[k][1]);
      for (let k = bot.length - 1; k >= 0; k--) c.lineTo(bot[k][0], bot[k][1]);
      c.closePath();
      c.fillStyle = alpha(PAL[st.theme][colorKey], a);
      c.fill();
    });
  }

  function register(item) {
    st.charts.push(item);
    // autoSize measures the box in a ResizeObserver after the next layout; fit once it has.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!item.dead) item.chart.timeScale().fitContent();
      })
    );
    return item;
  }

  function destroyCharts() {
    for (const c of st.charts) {
      c.dead = true;
      c.chart.remove();
    }
    st.charts = [];
    st.hero = null;
  }

  function heroChart(ctx, box, lg) {
    const L = global.LightweightCharts;
    const { d, idx } = ctx;
    const p0 = PAL[st.theme];
    const chart = L.createChart(box, chartOpts(p0, true, false));
    const quiet = { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };

    // Rainbow: opaque areas from the top band down, then a background-colored area under the
    // lowest band, so each band shows only between its edges. Drawn first so lines sit on top.
    const rb = [];
    if (d.rainbow) {
      const bands = idx.map((i) => M().rainbowAt(d, i));
      for (let k = d.rainbow.bands.length - 1; k >= -1; k--) {
        const s = chart.addSeries(L.AreaSeries, { ...quiet, lineWidth: 1, visible: st.layers.rainbow, priceFormat: pf(usdAxis) });
        const pts = [];
        for (let j = 0; j < idx.length; j++) {
          const b = bands[j];
          if (b) pts.push({ time: ctx.T[j], value: k >= 0 ? b[k].hi : b[0].lo });
        }
        s.setData(pts);
        rb.push({ s, k });
      }
    }
    const paintRainbow = (p) => {
      for (const { s, k } of rb) {
        const c = k >= 0 ? mix(RAINBOW[k], p.bg, p.rbMix) : p.bg;
        s.applyOptions({ lineColor: c, topColor: c, bottomColor: c });
      }
    };
    paintRainbow(p0);

    const line = (color, width, visible) =>
      chart.addSeries(L.LineSeries, {
        color,
        lineWidth: width,
        visible,
        priceLineVisible: false,
        lastValueVisible: true,
        crosshairMarkerRadius: 3,
        priceFormat: pf(usdAxis),
      });
    const price = col("price");
    const rpv = col("rp");
    const wmav = col("wma200");
    const hasRp = !!d.s.rp;
    const hasWma = !!d.s.wma200;
    const sWma = hasWma ? line(p0.wma, 1, st.layers.wma) : null;
    const sBand = hasRp ? line(p0.band, 1, true) : null;
    const sRp = hasRp ? line(p0.rp, 2, true) : null;
    const sPrice = line(p0.ink, 2, true);
    if (sWma) sWma.setData(points(ctx, (i) => wmav(d, i), true));
    if (hasRp) {
      const rpPts = points(ctx, (i) => rpv(d, i), true);
      sBand.setData(rpPts.map((q) => ({ time: q.time, value: 0.7 * q.value })));
      sRp.setData(rpPts);
      // The zone between realized price and its 0.7× band, where past cycle lows formed.
      sRp.attachPrimitive(between(rpPts.map((q) => ({ time: q.time, a: q.value, b: 0.7 * q.value })), "band", 0.16));
    }
    sPrice.setData(points(ctx, (i) => price(d, i), true));

    // Legend: latest values, or the hovered week's.
    const date = el("span", "oc-lg-date num");
    const lP = legendItem("Price", "--oc-ink");
    const lR = legendItem("Realized price", "--oc-rp");
    const lB = legendItem("0.7× band", "--oc-band");
    const lW = legendItem("200-week avg", "--oc-wma");
    const lRb = legendItem("Band", null);
    lRb.it.classList.add("oc-lg-band");
    const dist = el("span", "oc-lg-dist num");
    lW.it.hidden = !st.layers.wma || !hasWma;
    lRb.it.hidden = !st.layers.rainbow || !d.rainbow;
    lg.append(date, lP.it, lR.it, lB.it, lW.it, lRb.it, dist);
    const last = idx.length - 1;
    const show = (v, f) => (v === null ? "\u2013" : f(v));
    function legendAt(j, hovering) {
      const i = idx[j];
      date.textContent = hovering ? fmtDate(d.t[i]) : "";
      date.hidden = !hovering;
      const pv = price(d, i);
      const rv = rpv(d, i);
      lP.v.textContent = show(pv, usd);
      lR.v.textContent = show(rv, usd);
      lB.v.textContent = show(rv === null ? null : 0.7 * rv, usd);
      lW.v.textContent = show(wmav(d, i), usd);
      if (d.rainbow && pv !== null) {
        const bands = M().rainbowAt(d, i);
        let k = bands ? bands.findIndex((b) => pv < b.hi) : -1;
        if (bands && k < 0) k = bands.length - 1;
        lRb.v.textContent = bands ? bands[k].name : "\u2013";
        lRb.it.style.setProperty("--sw", bands ? RAINBOW[k] : "transparent");
      }
      if (pv !== null && rv) {
        const r = pv / rv;
        dist.textContent = `Price is ${Math.abs(Math.round((r - 1) * 100))}% ${r < 1 ? "below" : "above"} realized price`;
      } else dist.textContent = "";
    }
    legendAt(last, false);
    chart.subscribeCrosshairMove((param) => {
      const j = param && param.time !== undefined ? ctx.tj.get(param.time) : undefined;
      legendAt(j === undefined ? last : j, j !== undefined);
    });

    st.hero = {
      setLayer(name, on) {
        st.layers[name] = on;
        if (name === "wma" && sWma) {
          sWma.applyOptions({ visible: on });
          lW.it.hidden = !on;
        }
        if (name === "rainbow" && rb.length) {
          for (const { s } of rb) s.applyOptions({ visible: on });
          lRb.it.hidden = !on;
        }
      },
      fit() {
        chart.timeScale().fitContent();
      },
    };
    register({
      chart,
      recolor(p) {
        chart.applyOptions(themeOpts(p));
        paintRainbow(p);
        if (sWma) sWma.applyOptions({ color: p.wma });
        if (sBand) sBand.applyOptions({ color: p.band });
        if (sRp) sRp.applyOptions({ color: p.rp });
        sPrice.applyOptions({ color: p.ink });
      },
    });
  }

  function cardChart(ctx, box, readout, spec) {
    const L = global.LightweightCharts;
    const { d, idx } = ctx;
    const p0 = PAL[st.theme];
    const chart = L.createChart(box, chartOpts(p0, spec.log, true));
    // Keep both thresholds in view so the zones always show, whatever the data range.
    const marks = [spec.cheap, spec.hot, spec.even].filter(isNum);
    const s = chart.addSeries(L.LineSeries, {
      color: p0.ink,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 3,
      priceFormat: pf(spec.f),
      autoscaleInfoProvider: (orig) => {
        if (spec.range) return { priceRange: { minValue: spec.range[0], maxValue: spec.range[1] } };
        const r = orig();
        if (!r || !r.priceRange) return r;
        const lo = Math.min(r.priceRange.minValue, ...marks);
        const hi = Math.max(r.priceRange.maxValue, ...marks);
        return { priceRange: { minValue: lo, maxValue: hi }, margins: r.margins };
      },
    });
    // The first two years of each series (thin 2010-2011 trading, a z-score with almost no history)
    // swing far outside later cycles and would flatten the chart, so card charts start after them.
    const pts = points(ctx, (i) => spec.v(d, i), spec.log, 730);
    s.setData(pts);
    s.attachPrimitive(zones(spec));
    const lines = [];
    const addLine = (v, key) => {
      if (!isNum(v)) return;
      const pl = s.createPriceLine({ price: v, color: alpha(p0[key], 0.75), lineWidth: 1, lineStyle: L.LineStyle.Dashed, axisLabelVisible: false, title: "" });
      lines.push({ pl, key });
    };
    addLine(spec.cheap, "cheap");
    addLine(spec.hot, "hot");
    addLine(spec.even, "mid");

    const idle = pts.length ? `Weekly, ${yearOf(pts[0].time)} to now` : "";
    readout.textContent = idle;
    chart.subscribeCrosshairMove((param) => {
      const j = param && param.time !== undefined ? ctx.tj.get(param.time) : undefined;
      const v = j === undefined ? null : spec.v(d, idx[j]);
      readout.textContent = v === null ? idle : `${fmtDate(d.t[idx[j]])}: ${spec.f(v)}`;
    });

    register({
      chart,
      recolor(p) {
        chart.applyOptions(themeOpts(p));
        chart.applyOptions({ grid: { vertLines: { visible: false }, horzLines: { visible: false } } });
        s.applyOptions({ color: p.ink });
        for (const { pl, key } of lines) pl.applyOptions({ color: alpha(p[key], 0.75) });
      },
    });
  }

  // ---------------------------------------------------------------- verdict
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  function joinAnd(parts) {
    if (parts.length < 2) return parts.join("");
    return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  }

  // The strongest reads on the verdict's side, one per group, as plain clauses.
  function reasonClauses(d, reads, sign, max) {
    const W = M().WEIGHTS;
    const pulls = Object.keys(reads)
      .filter((k) => reads[k] && PHRASE[k])
      .map((k) => ({ k, pull: (W[k] || 0) * reads[k].score }))
      .filter((p) => p.pull !== 0 && (sign === 0 || Math.sign(p.pull) === sign))
      .sort((a, b) => Math.abs(b.pull) - Math.abs(a.pull));
    const seen = new Set();
    const out = [];
    for (const p of pulls) {
      if (out.length >= max || seen.has(GROUP[p.k])) continue;
      const text = PHRASE[p.k](reads[p.k], d);
      if (!text) continue;
      seen.add(GROUP[p.k]);
      out.push(text);
    }
    return out;
  }

  function verdictPanel(ctx, reads) {
    const { d } = ctx;
    const c = M().cycle(d);
    const keys = Object.keys(M().META).filter((k) => M().META[k].assets.includes(d.asset));
    const n = keys.filter((k) => reads[k]).length;
    const name = NAMES[d.asset];
    const word = c.score >= 0.2 ? "Cheap" : c.score <= -0.2 ? "Expensive" : "Fair";
    const tone = word === "Cheap" ? "cheap" : word === "Expensive" ? "hot" : "fair";
    const strong = Math.abs(c.score) >= 0.5;

    let sentence;
    if (word === "Fair") {
      const up = reasonClauses(d, reads, 1, 1);
      const down = reasonClauses(d, reads, -1, 1);
      const parts = [...up, ...down];
      sentence = `${name} looks fairly priced${parts.length ? `: ${up.length && down.length ? `${up[0]}, but ${down[0]}` : parts[0]}` : ""}.`;
    } else {
      const sign = word === "Cheap" ? 1 : -1;
      const why = reasonClauses(d, reads, sign, 3);
      const how = strong ? "clearly" : "somewhat";
      sentence = `${name} looks ${how} ${word.toLowerCase()}${why.length ? `: ${joinAnd(why)}` : ""}.`;
    }

    const node = el("section", "oc-verdict");
    node.dataset.tone = tone;
    node.setAttribute("aria-label", "Verdict");
    const main = el("div", "oc-v-main");
    const q = el("p", "oc-v-q", `Is ${name} cheap or expensive right now?`);
    const w = el("h3", "oc-v-word", word);
    const why = el("p", "oc-v-why", sentence);
    main.append(q, w, why);

    const side = el("div", "oc-v-side");
    const scale = el("div", "oc-scale");
    scale.setAttribute("role", "img");
    scale.setAttribute("aria-label", `Score ${c.score.toFixed(2)} on a scale from -1, expensive, to +1, cheap`);
    const mark = el("span", "oc-scale-mark");
    mark.style.left = `${((c.score + 1) / 2) * 100}%`;
    scale.append(mark);
    const legend = el("div", "oc-scale-legend");
    legend.setAttribute("aria-hidden", "true");
    legend.append(el("span", "oc-sl-hot", "Expensive"), el("span", null, "Fair"), el("span", "oc-sl-cheap", "Cheap"));
    const score = el("p", "oc-v-score");
    const num = el("span", "num", `${c.score > 0 ? "+" : ""}${c.score.toFixed(2)}`);
    score.append(document.createTextNode("Score "), num, document.createTextNode(` from \u22121 to +1, based on ${n} of ${keys.length} reads.`));
    score.dataset.tip = "A weighted average of every read below: +1 means every read says cheap, \u22121 means every read says expensive. It moves over months, not days.";
    const fine = el("p", "oc-fine", "On-chain readings describe long-run value, not short-term timing. Not financial advice.");
    side.append(scale, legend, score, fine);
    node.append(main, side);
    return node;
  }

  // ---------------------------------------------------------------- cards
  function toggleBtn(name, label, colorVar) {
    const b = el("button", "oc-toggle");
    b.type = "button";
    b.dataset.layer = name;
    b.setAttribute("aria-pressed", String(st.layers[name]));
    const sw = el("span", `oc-sw${name === "rainbow" ? " oc-sw-rb" : ""}`);
    sw.setAttribute("aria-hidden", "true");
    if (colorVar) sw.style.setProperty("--c", `var(${colorVar})`);
    b.append(sw, document.createTextNode(label));
    return b;
  }

  function missingReason(d, key) {
    const meta = M().META[key];
    if (!meta.assets.includes(d.asset)) return `Not available for ${ASSETS[d.asset]}. This read only applies to Bitcoin.`;
    const miss = d.missing || {};
    const dep = [key, ...(DEPS[key] || [])].find((k) => miss[k]);
    if (!dep) return "No recent data for this series.";
    const why = String(miss[dep]);
    return /[.!?]$/.test(why) ? why : `${why}.`;
  }

  function helpBtn(meta) {
    const b = el("button", "icon-btn oc-help");
    b.type = "button";
    b.setAttribute("aria-label", `About ${meta.name}`);
    b.setAttribute("aria-description", meta.help);
    b.dataset.tip = meta.help;
    b.append(icon("i-help"));
    return b;
  }

  function rainbowStrip(d) {
    const L = M().latest(d, "price");
    const bands = L && M().rainbowAt(d, L.i);
    if (!bands) return null;
    let k = bands.findIndex((b) => L.v < b.hi);
    if (k < 0) k = bands.length - 1;
    const wrap = el("div", "oc-rb");
    const bar = el("div", "oc-rb-bar");
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", `Band ${k + 1} of ${bands.length}: ${bands[k].name}`);
    bands.forEach((b, i) => {
      const s = el("span");
      s.style.setProperty("--c", RAINBOW[i]);
      s.dataset.tip = `${b.name}: ${usd(b.lo)} to ${usd(b.hi)} today`;
      if (i === k) s.setAttribute("aria-current", "true");
      bar.append(s);
    });
    const ends = el("div", "oc-rb-ends");
    ends.setAttribute("aria-hidden", "true");
    ends.append(el("span", "oc-sl-cheap", `Cheap: ${bands[0].name}`), el("span", "oc-sl-hot", `${bands[bands.length - 1].name}`));
    const note = el("p", "oc-rb-note");
    note.append(document.createTextNode(`Today's "${bands[k].name}" band runs from `), el("span", "num", usd(bands[k].lo)), document.createTextNode(" to "), el("span", "num", usd(bands[k].hi)), document.createTextNode("."));
    wrap.append(bar, ends, note);
    return wrap;
  }

  function cardHead(meta, key, chipEl) {
    const head = el("div", "oc-card-head");
    const ttl = el("div", "oc-card-ttl");
    const nameRow = el("div", "oc-card-name-row");
    nameRow.append(el("h4", "oc-card-name", meta.name), helpBtn(meta));
    ttl.append(nameRow, el("p", "oc-card-means", MEANS[key] || ""));
    head.append(ttl, chipEl);
    return head;
  }

  function card(ctx, key, r) {
    const { d } = ctx;
    const meta = M().META[key];
    const spec = CARDS[key] || {};
    const node = el("article", "oc-card");
    node.dataset.key = key;
    if (!r) {
      node.dataset.state = "missing";
      node.append(cardHead(meta, key, chip("Not available", "off")), el("p", "oc-card-text", missingReason(d, key)));
      return { node, mount() {} };
    }
    const verdict = VERDICT[r.tone] || "Fair";
    node.append(cardHead(meta, key, chip(verdict, chipTone(r.tone), `Reading: ${r.zone}`)));
    const valRow = el("div", "oc-card-value-row");
    valRow.append(el("p", "oc-card-value num", r.display));
    if (r.zone !== r.display) valRow.append(el("span", "oc-card-zone", r.zone));
    node.append(valRow, el("p", "oc-card-text", r.text));

    let mount = () => {};
    if (spec.hero) {
      node.classList.add("oc-card-hero");
      const tools = el("div", "oc-tools");
      if (d.s.wma200) tools.append(toggleBtn("wma", "200-week avg", "--oc-wma"));
      if (d.rainbow) tools.append(toggleBtn("rainbow", "Rainbow bands", null));
      const fit = el("button", "icon-btn oc-fit");
      fit.type = "button";
      fit.dataset.fit = "";
      fit.setAttribute("aria-label", "Show full history");
      fit.dataset.tip = "Show full history";
      fit.append(icon("i-fit"));
      tools.append(fit);
      const how = el(
        "p",
        "oc-hero-how",
        "The orange line is what holders paid on average. The shaded teal zone below it, down to 0.7\u00d7, is where the deepest past lows formed. Price near or inside that zone has been a cheap time to buy."
      );
      const bar = el("div", "oc-hero-bar");
      bar.append(how, tools);
      const box = el("div", "oc-hero-chart");
      const lg = el("div", "oc-legend");
      box.append(lg);
      node.append(bar, box);
      mount = () => heroChart(ctx, box, lg);
    } else if (spec.strip) {
      const strip = rainbowStrip(d);
      if (strip) node.append(strip);
    } else if (spec.v) {
      const wrap = el("div", "oc-spark");
      const capRow = el("div", "oc-spark-cap");
      const readout = el("span", "oc-spark-read num");
      capRow.append(el("span", "oc-spark-label", spec.label), readout);
      const box = el("div", "oc-spark-chart");
      wrap.append(capRow, box, zoneKey(spec));
      node.append(wrap);
      mount = () => cardChart(ctx, box, readout, spec);
    }
    node.append(el("p", "oc-card-foot", `Source: ${(d.sources && d.sources[key]) || meta.source}`));
    return { node, mount };
  }

  function section(ctx, reads, sec, n) {
    const { d } = ctx;
    const keys = sec.keys.filter((k) => M().META[k]);
    const ok = keys.filter((k) => reads[k]);
    const off = keys.filter((k) => !reads[k]);
    const node = el("section", "oc-sec");
    const id = `oc-sec-${n}`;
    node.setAttribute("aria-labelledby", id);
    const head = el("div", "oc-sec-head");
    const h = el("h3", "oc-sec-title", sec.title);
    h.id = id;
    const applies = keys.filter((k) => M().META[k].assets.includes(d.asset)).length;
    head.append(h, el("p", "oc-sec-sub", sec.sub), el("p", "oc-sec-count", `${ok.length} of ${applies} reads available`));
    const grid = el("div", "oc-grid");
    const cards = [...ok, ...off].map((k) => card(ctx, k, reads[k]));
    for (const c of cards) grid.append(c.node);
    node.append(head, grid);
    return { node, mount: () => cards.forEach((c) => c.mount()) };
  }

  // ---------------------------------------------------------------- states
  function renderLoading() {
    const box = el("div", "oc-state");
    box.setAttribute("role", "status");
    box.append(el("span", "oc-spinner"), el("p", "oc-state-title", `Loading ${ASSETS[st.asset]} on-chain history\u2026`));
    st.main.replaceChildren(box);
    st.updated.textContent = "";
    st.updated.removeAttribute("data-tip");
  }

  function renderError() {
    const box = el("div", "oc-state");
    box.setAttribute("role", "alert");
    const btn = el("button", "oc-btn", "Retry");
    btn.type = "button";
    btn.dataset.retry = "";
    box.append(
      el("p", "oc-state-title", "On-chain data didn't load."),
      el("p", "oc-state-text", "The data source didn't answer. Check your connection, then try again."),
      btn
    );
    st.main.replaceChildren(box);
    st.updated.textContent = "";
  }

  function renderData() {
    const d = st.data;
    const idx = sample(d);
    const T = idx.map((i) => d.t[i]);
    const tj = new Map();
    T.forEach((t, j) => tj.set(t, j));
    const ctx = { d, idx, T, tj };
    const reads = {};
    for (const k of Object.keys(M().META)) reads[k] = M().read(k, d);

    const upd = Date.parse(d.updated);
    st.updated.textContent = Number.isFinite(upd) ? `Data to ${fmtDate(upd / 1000)}` : "";
    const src = [...new Set(Object.values(d.sources || {}))].join(", ");
    st.updated.dataset.tip = `Daily data${src ? ` from ${src}` : ""}. Charts plot one point per week.`;

    const secs = SECTIONS.map((s, n) => section(ctx, reads, s, n));
    st.main.replaceChildren(verdictPanel(ctx, reads), ...secs.map((s) => s.node));
    for (const s of secs) s.mount();
  }

  function load() {
    const gen = ++st.gen;
    const asset = st.asset;
    st.data = null;
    destroyCharts();
    renderLoading();
    fetchData(asset)
      .then((d) => {
        if (gen !== st.gen || !st.root) return;
        if (!d || !d.s || !Array.isArray(d.t) || !d.t.length || d.asset !== asset) throw new Error("Unexpected on-chain payload");
        st.data = d;
        renderData();
      })
      .catch((err) => {
        if (gen !== st.gen || !st.root) return;
        console.warn("[onchain-view]", err);
        destroyCharts();
        renderError();
      });
  }

  // ---------------------------------------------------------------- shell
  function applyThemeVars() {
    const p = PAL[st.theme];
    for (const k of ["ink", "rp", "band", "wma"]) st.root.style.setProperty(`--oc-${k}`, p[k]);
  }

  function syncAssetSeg() {
    for (const b of st.root.querySelectorAll("[data-asset]")) {
      const on = b.dataset.asset === st.asset;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }

  function trapTab(e) {
    const f = [...st.root.querySelectorAll("button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter(
      (x) => x.getClientRects().length
    );
    if (!f.length) return;
    const first = f[0];
    const lastEl = f[f.length - 1];
    const a = document.activeElement;
    if (e.shiftKey && (a === first || a === st.root)) {
      e.preventDefault();
      lastEl.focus();
    } else if (!e.shiftKey && a === lastEl) {
      e.preventDefault();
      first.focus();
    }
  }

  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === "Tab") trapTab(e);
    const seg = e.target.closest && e.target.closest("[data-asset]");
    if (seg && (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const next = st.asset === "btc" ? "eth" : "btc";
      setAsset(next);
      const b = st.root.querySelector(`[data-asset="${next}"]`);
      if (b) b.focus();
    }
    // Keep the terminal's shortcuts (watchlist, palette) from firing behind the view.
    e.stopPropagation();
  }

  function onClick(e) {
    const t = e.target.closest("button");
    if (!t || !st.root.contains(t)) return;
    if (t.dataset.asset) setAsset(t.dataset.asset);
    else if (t.classList.contains("oc-close")) close();
    else if (t.dataset.retry !== undefined) load();
    else if (t.dataset.fit !== undefined && st.hero) st.hero.fit();
    else if (t.dataset.layer && st.hero) {
      const on = t.getAttribute("aria-pressed") !== "true";
      t.setAttribute("aria-pressed", String(on));
      st.hero.setLayer(t.dataset.layer, on);
    }
  }

  function build() {
    const root = el("div", "oc-view");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "On-chain metrics");
    root.tabIndex = -1;

    const head = el("header", "oc-head");
    const title = el("h2", "oc-title", "On-chain");
    const seg = el("div", "seg oc-assets");
    seg.setAttribute("role", "radiogroup");
    seg.setAttribute("aria-label", "Asset");
    for (const [a, name] of Object.entries(ASSETS)) {
      const b = el("button", null, name);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.asset = a;
      seg.append(b);
    }
    const updated = el("span", "oc-updated num");
    const close = el("button", "icon-btn oc-close");
    close.type = "button";
    close.setAttribute("aria-label", "Close on-chain view");
    close.dataset.tip = "Close (Esc)";
    close.append(icon("i-x"));
    head.append(title, seg, updated, el("span", "oc-spacer"), close);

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

  // ---------------------------------------------------------------- public API
  const norm = (a) => (ASSETS[String(a || "").toLowerCase()] ? String(a).toLowerCase() : "btc");

  function setTheme(name) {
    if (!PAL[name] || name === st.theme) return;
    st.theme = name;
    if (!st.root) return;
    applyThemeVars();
    for (const c of st.charts) c.recolor(PAL[name]);
  }

  function setAsset(asset) {
    const a = norm(asset);
    if (a === st.asset) return;
    st.asset = a;
    if (!st.root) return;
    syncAssetSeg();
    st.scroll.scrollTop = 0;
    load();
  }

  function open(asset, opts) {
    st.opts = opts || {};
    const theme = st.opts.theme || document.documentElement.getAttribute("data-theme") || "dark";
    if (st.root) {
      setTheme(theme);
      setAsset(asset);
      return;
    }
    st.theme = PAL[theme] ? theme : "dark";
    st.asset = norm(asset);
    st.opener = document.activeElement;
    build();
    syncAssetSeg();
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

  global.PulseOnchainView = { open, close, isOpen: () => !!st.root, setTheme, setAsset };
})(window);
