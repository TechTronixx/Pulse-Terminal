// js/onchain-view.js -- Full-screen on-chain view for BTC / ETH (data from /api/onchain).
// Depends on globals `PulseOnchainMetrics` (js/onchain.js) and `LightweightCharts` (v5).
// Exposes global `PulseOnchainView`: open(asset, opts), close(), isOpen(), setTheme(name), setAsset(asset).
// opts: { theme: "dark" | "light", onClose: fn, load: (asset) => Promise<data> }. Without `load`
// the view fetches /api/onchain itself and keeps one request per asset for the page session.
//
// Charts plot one point per week (the Mondays the API keeps for old history, plus the latest
// day) so the time axis has even spacing; the API's newest three years are daily, which would
// otherwise stretch them across most of the axis.
(function (global) {
  "use strict";

  const DAY = 86400;
  const ASSETS = { btc: "BTC", eth: "ETH" };
  const FONT = "'Chivo Mono', ui-monospace, Menlo, Consolas, monospace";
  const SVG = "http://www.w3.org/2000/svg";

  // Chart ink per theme. Grid, axis and crosshair follow js/chart.js THEMES.
  const PAL = {
    dark: {
      bg: "#0d0d0d", axis: "#7c7c7c", grid: "rgba(255, 255, 255, 0.035)", border: "#1c1c1c",
      cross: "rgba(255, 255, 255, 0.28)", label: "#2a2a2a", rbMix: 0.3,
      ink: "#d4d4d4", rp: "#f7931a", band: "#2ec4b6", wma: "#c792ea", fast: "#6ea8fe", slow: "#c792ea",
      bull: "#e8854f", bear: "#f2566f", neutral: "#85857f",
    },
    light: {
      bg: "#fbfbfa", axis: "#7a7a76", grid: "rgba(0, 0, 0, 0.045)", border: "#e7e6e2",
      cross: "rgba(0, 0, 0, 0.3)", label: "#1a1a1a", rbMix: 0.34,
      ink: "#2c2c2c", rp: "#a35500", band: "#08685f", wma: "#8a46c2", fast: "#2a64c4", slow: "#8a46c2",
      bull: "#b44f19", bear: "#c92a46", neutral: "#6b6a65",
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
  // Coin Metrics hash rate is in TH/s.
  const HASH_UNITS = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s", "PH/s", "EH/s", "ZH/s"];
  function hashFmt(v) {
    let h = v * 1e12;
    let u = 0;
    while (h >= 1000 && u < HASH_UNITS.length - 1) {
      h /= 1000;
      u++;
    }
    return `${h >= 100 ? h.toFixed(0) : h >= 10 ? h.toFixed(1) : h.toFixed(2)} ${HASH_UNITS[u]}`;
  }
  const fmtDate = (t) =>
    new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  const toneAttr = (tone) => (tone === "bull" ? "up" : tone === "bear" ? "down" : "flat");
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const alpha = (h, a) => `rgba(${hex(h).join(", ")}, ${a})`;
  const mix = (a, b, t) => {
    const pb = hex(b);
    return "#" + hex(a).map((x, i) => Math.round(x * t + pb[i] * (1 - t)).toString(16).padStart(2, "0")).join("");
  };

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

  // levels: draw META levels on the first line (they apply to the plotted series).
  const CARDS = {
    rp: { log: true, levels: true, lines: [{ label: "Price / RP", v: ratio("price", "rp"), f: x2 }] },
    mvrv: { log: true, levels: true, lines: [{ label: "MVRV", v: col("mvrv"), f: x2 }] },
    // The z-score divides by the spread of all history so far, which is tiny in the first months
    // (ETH opens at ~2500), so the chart skips the first year after the series starts.
    mvrvZ: { levels: true, warmDays: 365, lines: [{ label: "Z-score", v: col("mvrvZ"), f: x2 }] },
    nupl: { levels: true, lines: [{ label: "NUPL", v: col("nupl"), f: x2 }] },
    sopr: { levels: true, lines: [{ label: "SOPR, 7-day avg", v: soprAvg, f: x3 }] },
    pi: {
      log: true,
      lines: [
        { label: "111-day avg", c: "fast", v: col("pi111"), f: usd, ax: usdAxis },
        { label: "2 × 350-day avg", c: "slow", v: col("pi350x2"), f: usd, ax: usdAxis },
      ],
    },
    mayer: { log: true, levels: true, lines: [{ label: "Price / 200-day avg", v: col("mayer"), f: x2 }] },
    puell: { log: true, levels: true, lines: [{ label: "Puell", v: col("puell"), f: x2 }] },
    wma200: {
      log: true,
      lines: [
        { label: "Price", v: col("price"), f: usd, ax: usdAxis },
        { label: "200-week avg", c: "slow", v: col("wma200"), f: usd, ax: usdAxis },
      ],
    },
    rainbow: { strip: true },
    fng: { levels: true, lines: [{ label: "Fear & Greed", v: col("fng"), f: int }] },
    hash: {
      log: true,
      lines: [
        { label: "30-day avg", c: "fast", v: col("hash30"), f: hashFmt, ax: hashFmt },
        { label: "60-day avg", c: "slow", v: col("hash60"), f: hashFmt, ax: hashFmt },
      ],
    },
    rhodl: { log: true, levels: true, lines: [{ label: "RHODL", v: col("rhodl"), f: cmp }] },
    reserveRisk: { log: true, levels: true, lines: [{ label: "Reserve Risk", v: col("reserveRisk"), f: (v) => v.toPrecision(2) }] },
  };
  // Payload series a metric needs, for finding the reason it is missing.
  const DEPS = { pi: ["pi111", "pi350x2"], hash: ["hash30", "hash60"], rp: ["rp", "price"], wma200: ["wma200", "price"] };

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
  function tag(text, tone) {
    const t = el("span", "tag oc-tag", text);
    t.dataset.tone = tone;
    return t;
  }
  function legendItem(label, colorVar) {
    const it = el("span", "oc-lg");
    if (colorVar) it.style.setProperty("--c", `var(${colorVar})`);
    const v = el("span", "oc-lg-v num", "\u2013");
    it.append(el("span", "oc-lg-k", label), v);
    return { it, v };
  }
  const lineVar = (c) => `--oc-${c || "ink"}`;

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
    Object.assign(o.layout, { fontSize: small ? 10 : 11, fontFamily: FONT, attributionLogo: false });
    o.crosshair.mode = L.CrosshairMode.Normal;
    Object.assign(o.crosshair.vertLine, { width: 1, style: L.LineStyle.Dashed });
    Object.assign(o.crosshair.horzLine, { width: 1, style: L.LineStyle.Dashed });
    Object.assign(o.rightPriceScale, {
      mode: log ? L.PriceScaleMode.Logarithmic : L.PriceScaleMode.Normal,
      scaleMargins: { top: small ? 0.24 : 0.14, bottom: 0.06 },
    });
    Object.assign(o.timeScale, {
      timeVisible: false,
      rightOffset: small ? 1 : 3,
      minBarSpacing: 0.05,
      fixLeftEdge: true,
      lockVisibleTimeRangeOnResize: true,
    });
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
    if (sBand) sBand.setData(points(ctx, (i) => (rpv(d, i) === null ? null : 0.7 * rpv(d, i)), true));
    if (sRp) sRp.setData(points(ctx, (i) => rpv(d, i), true));
    sPrice.setData(points(ctx, (i) => price(d, i), true));

    // Legend: latest values, or the hovered week's.
    const date = el("span", "oc-lg-date num");
    const lP = legendItem("Price", "--oc-ink");
    const lR = legendItem("Realized", "--oc-rp");
    const lB = legendItem("0.7× RP", "--oc-band");
    const lW = legendItem("200W MA", "--oc-wma");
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
        dist.textContent = `${Math.abs(Math.round((r - 1) * 100))}% ${r < 1 ? "below" : "above"} realized price`;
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

  function cardChart(ctx, box, lg, key, spec) {
    const L = global.LightweightCharts;
    const { d, idx } = ctx;
    const p0 = PAL[st.theme];
    const chart = L.createChart(box, chartOpts(p0, spec.log, true));
    const two = spec.lines.length > 1;
    const series = spec.lines.map((ln) => {
      const s = chart.addSeries(L.LineSeries, {
        color: p0[ln.c || "ink"],
        lineWidth: two ? 1 : 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerRadius: 3,
        priceFormat: pf(ln.ax || cmp),
      });
      s.setData(points(ctx, (i) => ln.v(d, i), spec.log, spec.warmDays));
      return s;
    });
    const levels = [];
    if (spec.levels) {
      for (const lv of M().META[key].levels || []) {
        if (spec.log && lv.v <= 0) continue;
        const pl = series[0].createPriceLine({
          price: lv.v,
          color: alpha(p0[lv.tone], 0.55),
          lineWidth: 1,
          lineStyle: L.LineStyle.Dashed,
          axisLabelVisible: false,
          title: "",
        });
        levels.push({ pl, tone: lv.tone });
      }
    }

    const date = el("span", "oc-lg-date num");
    const items = spec.lines.map((ln) => legendItem(ln.label, lineVar(ln.c)));
    lg.append(date, ...items.map((x) => x.it));
    const last = idx.length - 1;
    function legendAt(j, hovering) {
      const i = idx[j];
      date.hidden = !hovering;
      date.textContent = hovering ? fmtDate(d.t[i]) : "";
      spec.lines.forEach((ln, n) => {
        const v = ln.v(d, i);
        items[n].v.textContent = v === null ? "\u2013" : ln.f(v);
      });
    }
    legendAt(last, false);
    chart.subscribeCrosshairMove((param) => {
      const j = param && param.time !== undefined ? ctx.tj.get(param.time) : undefined;
      legendAt(j === undefined ? last : j, j !== undefined);
    });

    register({
      chart,
      recolor(p) {
        chart.applyOptions(themeOpts(p));
        spec.lines.forEach((ln, n) => series[n].applyOptions({ color: p[ln.c || "ink"] }));
        for (const { pl, tone } of levels) pl.applyOptions({ color: alpha(p[tone], 0.55) });
      },
    });
  }

  // ---------------------------------------------------------------- sections
  function summaryPanel(ctx, reads) {
    const { d } = ctx;
    const c = M().cycle(d);
    const keys = Object.keys(M().META).filter((k) => M().META[k].assets.includes(d.asset));
    const n = keys.filter((k) => reads[k]).length;
    const tone = toneAttr(c.tone);

    const node = el("section", "oc-panel oc-summary");
    node.setAttribute("aria-label", "Cycle read");
    const hero = el("div", "oc-cycle");
    hero.dataset.tone = tone;
    const label = el("h3", "oc-cycle-label", c.label);
    const side = el("div", "oc-cycle-side");
    const score = el("span", "oc-cycle-score num", `${c.score > 0 ? "+" : ""}${c.score.toFixed(2)}`);
    score.dataset.tip = "Weighted average of the on-chain reads, from -1 (overheated) to +1 (deep value). It moves over months.";
    side.append(el("span", "oc-cycle-cap", "Cycle score"), score);
    hero.append(label, side);

    const scale = el("div", "oc-scale");
    scale.setAttribute("aria-hidden", "true");
    const mark = el("span", "oc-scale-mark");
    mark.style.left = `${((c.score + 1) / 2) * 100}%`;
    scale.append(el("span", "oc-scale-zone oc-scale-bear"), el("span", "oc-scale-zone oc-scale-bull"), mark);
    const legend = el("div", "oc-scale-legend");
    legend.setAttribute("aria-hidden", "true");
    legend.append(el("span", null, "Overheated"), el("span", null, "Neutral"), el("span", null, "Accumulate"));

    const why = el("ul", "oc-why");
    for (const r of c.reasons) why.append(el("li", null, r));
    const basis = el("p", "oc-basis", `Based on ${n} of ${keys.length} reads.`);
    const fine = el("p", "oc-fine", "On-chain readings describe long-run value, not short-term timing. Not financial advice.");
    node.append(hero, scale, legend, why, basis, fine);
    return node;
  }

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

  function heroPanel(ctx) {
    const { d } = ctx;
    const node = el("section", "oc-panel oc-hero");
    node.setAttribute("aria-label", "Realized Price chart");
    const head = el("div", "oc-hero-head");
    const ttl = el("div", "oc-hero-ttl");
    ttl.append(el("h3", "oc-h", "Realized Price"), el("p", "oc-sub", "Price against the average cost basis of all coins. Log scale, weekly."));
    const tools = el("div", "oc-tools");
    if (d.s.wma200) tools.append(toggleBtn("wma", "200W MA", "--oc-wma"));
    if (d.rainbow) tools.append(toggleBtn("rainbow", "Rainbow", null));
    const fit = el("button", "icon-btn oc-fit");
    fit.type = "button";
    fit.dataset.fit = "";
    fit.setAttribute("aria-label", "Show full history");
    fit.dataset.tip = "Show full history";
    fit.append(icon("i-fit"));
    tools.append(fit);
    head.append(ttl, tools);
    const box = el("div", "oc-hero-chart");
    const lg = el("div", "oc-legend oc-legend-hero");
    box.append(lg);
    node.append(head, box);
    return { node, mount: () => heroChart(ctx, box, lg) };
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

  function levelKey(meta, spec) {
    if (spec.strip || !meta.levels || !meta.levels.length) return null;
    const row = el("p", "oc-levels");
    const k = el("span", "oc-levels-k", spec.levels ? "Levels" : "Ratio levels");
    if (!spec.levels && meta.levelsOn) k.dataset.tip = `Levels apply to ${meta.levelsOn}.`;
    row.append(k);
    for (const lv of meta.levels) {
      const s = el("span", "oc-lv num", cmp(lv.v));
      s.dataset.tone = toneAttr(lv.tone);
      s.dataset.tip = lv.label;
      row.append(s);
    }
    return row;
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
    ends.append(el("span", null, bands[0].name), el("span", null, bands[bands.length - 1].name));
    const note = el("p", "oc-rb-note num", `${bands[k].name}: ${usd(bands[k].lo)} to ${usd(bands[k].hi)} today`);
    wrap.append(bar, ends, note);
    return wrap;
  }

  function card(ctx, key, r) {
    const { d } = ctx;
    const meta = M().META[key];
    const spec = CARDS[key] || {};
    const node = el("article", "oc-card");
    node.dataset.key = key;
    const head = el("div", "oc-card-head");
    head.append(el("h4", "oc-card-name", meta.name), helpBtn(meta));
    const foot = el("p", "oc-card-foot", `Source: ${(d.sources && d.sources[key]) || meta.source}`);
    if (!r) {
      node.dataset.state = "missing";
      head.append(tag("Not available", "flat"));
      node.append(head, el("p", "oc-card-text", missingReason(d, key)));
      return { node, mount() {} };
    }
    const zone = key === "rainbow" ? (r.tone === "bull" ? "Cheap" : r.tone === "bear" ? "Expensive" : "Middle") : r.zone;
    head.append(tag(zone, toneAttr(r.tone)));
    node.append(head, el("p", "oc-card-value num", r.display), el("p", "oc-card-text", r.text));
    let mount = () => {};
    if (spec.strip) {
      const strip = rainbowStrip(d);
      if (strip) node.append(strip);
    } else if (spec.lines) {
      const box = el("div", "oc-card-chart");
      const lg = el("div", "oc-legend");
      box.append(lg);
      node.append(box);
      mount = () => cardChart(ctx, box, lg, key, spec);
    }
    const lk = levelKey(meta, spec);
    if (lk) node.append(lk);
    node.append(foot);
    return { node, mount };
  }

  function gridSection(ctx, reads) {
    const { d } = ctx;
    const keys = Object.keys(M().META);
    const ok = keys.filter((k) => reads[k]);
    const off = keys.filter((k) => !reads[k]);
    const node = el("section", "oc-metrics");
    node.setAttribute("aria-label", "Metrics");
    const head = el("div", "oc-metrics-head");
    const applies = keys.filter((k) => M().META[k].assets.includes(d.asset)).length;
    head.append(el("h3", "oc-h", "Metrics"), el("span", "oc-count num", `${ok.length} of ${applies} available`));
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

    const top = el("div", "oc-top");
    const hero = heroPanel(ctx);
    top.append(summaryPanel(ctx, reads), hero.node);
    const grid = gridSection(ctx, reads);
    st.main.replaceChildren(top, grid.node);
    hero.mount();
    grid.mount();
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
    for (const k of ["ink", "rp", "band", "wma", "fast", "slow"]) st.root.style.setProperty(`--oc-${k}`, p[k]);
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
