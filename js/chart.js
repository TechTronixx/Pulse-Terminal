// js/chart.js -- Lightweight Charts v5 wiring for Pulse Terminal.
// Owns the chart, its panes, and every series. Indicator values come in already
// computed (js/indicators.js); this module only maps them onto series.
// Exposes global `PulseChart`.
(function (global) {
  "use strict";

  const LWC = global.LightweightCharts;
  const isNa = (v) => v === null || v === undefined || Number.isNaN(v);

  // Pine `color.new(hex, transp)` -> rgba with alpha = 1 - transp / 100
  function pine(hex, transp) {
    const n = parseInt(hex.slice(1), 16);
    const a = 1 - (transp || 0) / 100;
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${+a.toFixed(3)})`;
  }

  // Colors from the Market Cipher B source. White levels follow the theme ink so they
  // stay visible in light mode; every other color is the script's own.
  const MCB_COLORS = {
    fast: pine("#c1cbff", 25),
    slow: pine("#0019fa", 32),
    vwap: pine("#ffeb3b", 40),
    mfUp: pine("#53ff1e", 53),
    mfDown: pine("#ff1100", 50),
    bandUp: pine("#3cff00", 70),
    bandDown: pine("#ff1100", 70),
    rsi: "#E040FB", // color.fuchsia
    stochUp: pine("#00e676", 0),
    stochDown: pine("#ff5252", 0),
    dotBuy: pine("#00e676", 0),
    dotSell: pine("#ff5252", 0),
    sigBuy: "#4CAF50", // color.green
    sigSell: "#F23645", // color.red
  };

  const THEMES = {
    dark: {
      bg: "#0d0d0d",
      text: "#7c7c7c",
      grid: "rgba(255, 255, 255, 0.035)",
      border: "#1c1c1c",
      crosshair: "rgba(255, 255, 255, 0.28)",
      label: "#2a2a2a",
      separator: "#1c1c1c",
      separatorHover: "rgba(226, 120, 63, 0.35)",
      up: "#e2783f",
      down: "#d4d4d4",
      volUp: "rgba(226, 120, 63, 0.42)",
      volDown: "rgba(212, 212, 212, 0.2)",
      line: "#e2783f",
      ink: "#ffffff",
      vwap: "#f0a95a",
      ema9: "#6ea8fe",
      ema21: "#c792ea",
      rsi: "#b9b9b9",
      rsiLevel: "rgba(255, 255, 255, 0.22)",
      tenkan: "#4f8cff",
      kijun: "#e5484d",
      chikou: "#9ccc65",
      rp: "#f7931a",
      rp70: "#2ec4b6",
      mrm50: "#4cc38a",
      mrm350: "#c792ea",
      lgfit: "#9a9a95",
      lgreset: "#f7931a",
      spanA: "rgba(102, 187, 106, 0.85)",
      spanB: "rgba(239, 83, 80, 0.85)",
      cloudUp: "rgba(76, 175, 80, 0.15)",
      cloudDown: "rgba(239, 83, 80, 0.15)",
    },
    light: {
      bg: "#fbfbfa",
      text: "#7a7a76",
      grid: "rgba(0, 0, 0, 0.045)",
      border: "#e7e6e2",
      crosshair: "rgba(0, 0, 0, 0.3)",
      label: "#1a1a1a",
      separator: "#e7e6e2",
      separatorHover: "rgba(196, 86, 29, 0.3)",
      up: "#c4561d",
      down: "#2c2c2c",
      volUp: "rgba(196, 86, 29, 0.35)",
      volDown: "rgba(44, 44, 44, 0.18)",
      line: "#c4561d",
      ink: "#151515",
      vwap: "#b8741f",
      ema9: "#2f6fd6",
      ema21: "#8a46c2",
      rsi: "#4a4a4a",
      rsiLevel: "rgba(0, 0, 0, 0.25)",
      tenkan: "#2962ff",
      kijun: "#b71c1c",
      chikou: "#558b2f",
      rp: "#d9770b",
      mrm50: "#13633e",
      mrm350: "#8a46c2",
      lgfit: "#6b6a65",
      lgreset: "#a35500",
      rp70: "#0f8f84",
      spanA: "rgba(56, 142, 60, 0.85)",
      spanB: "rgba(211, 47, 47, 0.85)",
      cloudUp: "rgba(56, 142, 60, 0.13)",
      cloudDown: "rgba(211, 47, 47, 0.13)",
    },
  };

  // Pine `fill(p, p2, color=...)` between the constant -95 and -105 plots: one band
  // segment per bar, colored by the sign of mf on that bar.
  class BandFill {
    constructor() {
      this._items = [];
      this._chart = null;
      this._series = null;
      this._request = null;
      const self = this;
      this._view = {
        zOrder: () => "normal",
        renderer: () => ({ draw: (target) => self._draw(target) }),
      };
    }
    attached({ chart, series, requestUpdate }) {
      this._chart = chart;
      this._series = series;
      this._request = requestUpdate;
    }
    detached() {
      this._chart = this._series = this._request = null;
    }
    paneViews() {
      return [this._view];
    }
    updateAllViews() {}
    setItems(items) {
      this._items = items;
      if (this._request) this._request();
    }
    _draw(target) {
      if (!this._chart || !this._series || !this._items.length) return;
      const ts = this._chart.timeScale();
      const yTop = this._series.priceToCoordinate(-95);
      const yBot = this._series.priceToCoordinate(-105);
      if (yTop === null || yBot === null) return;
      const spacing = ts.options().barSpacing;
      const range = ts.getVisibleLogicalRange();
      if (!range) return;
      const from = Math.max(0, Math.floor(range.from) - 1);
      const to = Math.min(this._items.length - 1, Math.ceil(range.to) + 1);
      target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
        const top = Math.round(Math.min(yTop, yBot) * vr);
        const h = Math.max(1, Math.round(Math.abs(yBot - yTop) * vr));
        for (let i = from; i <= to; i++) {
          const it = this._items[i];
          const x = ts.logicalToCoordinate(i);
          if (x === null) continue;
          const left = Math.round((x - spacing / 2) * hr);
          const right = Math.round((x + spacing / 2) * hr);
          context.fillStyle = it.color;
          context.fillRect(left, top, Math.max(1, right - left), h);
        }
      });
    }
  }

  // Ichimoku cloud: fills between Senkou A and Senkou B, green where A >= B, red where B > A.
  // items[j] = { a, b } for logical index j (bars plus the projected future slots).
  class CloudFill {
    constructor() {
      this._items = [];
      this._colors = { up: "rgba(67,160,71,0.16)", down: "rgba(239,83,80,0.16)" };
      this._chart = null;
      this._series = null;
      this._request = null;
      const self = this;
      this._view = { zOrder: () => "bottom", renderer: () => ({ draw: (target) => self._draw(target) }) };
    }
    attached({ chart, series, requestUpdate }) {
      this._chart = chart;
      this._series = series;
      this._request = requestUpdate;
    }
    detached() {
      this._chart = this._series = this._request = null;
    }
    paneViews() {
      return [this._view];
    }
    updateAllViews() {}
    setItems(items) {
      this._items = items;
      if (this._request) this._request();
    }
    setColors(colors) {
      this._colors = colors;
      if (this._request) this._request();
    }
    _draw(target) {
      if (!this._chart || !this._series || !this._items.length) return;
      const ts = this._chart.timeScale();
      const range = ts.getVisibleLogicalRange();
      if (!range) return;
      const s = this._series;
      const items = this._items;
      const from = Math.max(0, Math.floor(range.from) - 1);
      const to = Math.min(items.length - 2, Math.ceil(range.to) + 1);
      target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
        const poly = (pts, color) => {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(pts[0][0] * hr, pts[0][1] * vr);
          for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0] * hr, pts[k][1] * vr);
          ctx.closePath();
          ctx.fill();
        };
        for (let j = from; j <= to; j++) {
          const p = items[j];
          const q = items[j + 1];
          if (!p || !q || !Number.isFinite(p.a) || !Number.isFinite(p.b) || !Number.isFinite(q.a) || !Number.isFinite(q.b)) continue;
          const x0 = ts.logicalToCoordinate(j);
          const x1 = ts.logicalToCoordinate(j + 1);
          const ya0 = s.priceToCoordinate(p.a);
          const yb0 = s.priceToCoordinate(p.b);
          const ya1 = s.priceToCoordinate(q.a);
          const yb1 = s.priceToCoordinate(q.b);
          if ([x0, x1, ya0, yb0, ya1, yb1].some((v) => v === null)) continue;
          const d0 = p.a - p.b;
          const d1 = q.a - q.b;
          if (d0 * d1 >= 0) {
            poly([[x0, ya0], [x1, ya1], [x1, yb1], [x0, yb0]], d0 + d1 >= 0 ? this._colors.up : this._colors.down);
          } else {
            // the spans cross inside this segment: split at the crossing
            const t = d0 / (d0 - d1);
            const xc = x0 + (x1 - x0) * t;
            const yc = ya0 + (ya1 - ya0) * t;
            poly([[x0, ya0], [xc, yc], [x0, yb0]], d0 > 0 ? this._colors.up : this._colors.down);
            poly([[xc, yc], [x1, ya1], [x1, yb1]], d1 > 0 ? this._colors.up : this._colors.down);
          }
        }
      });
    }
  }

  // UTC time (s) of logical slot j: real bars first, then projected future candles.
  const FIXED_STEP = { "1s": 1, "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400, "1w": 604800 };
  function slotTime(model, j) {
    const bars = model.bars;
    const n = bars.length;
    if (j < n) return bars[j].time;
    const last = bars[n - 1].time;
    const k = j - (n - 1);
    if (model.tf === "1M") {
      const d = new Date(last * 1000);
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1) / 1000;
    }
    return last + k * (FIXED_STEP[model.tf] || 60);
  }

  function create(container, opts) {
    let themeName = opts && opts.theme === "light" ? "light" : "dark";
    let t = THEMES[themeName];
    let precision = 2;
    let minMove = 0.01;
    let chartType = "candlestick";

    const chart = LWC.createChart(container, {
      autoSize: true,
      layout: {
        background: { type: LWC.ColorType.Solid, color: t.bg },
        textColor: t.text,
        fontSize: 11,
        fontFamily: "'Chivo Mono', ui-monospace, Menlo, Consolas, monospace",
        attributionLogo: false,
        panes: { enableResize: true, separatorColor: t.separator, separatorHoverColor: t.separatorHover },
      },
      grid: {
        vertLines: { color: t.grid },
        horzLines: { color: t.grid },
      },
      crosshair: {
        mode: LWC.CrosshairMode.Normal,
        vertLine: { color: t.crosshair, width: 1, style: LWC.LineStyle.Dashed, labelBackgroundColor: t.label },
        horzLine: { color: t.crosshair, width: 1, style: LWC.LineStyle.Dashed, labelBackgroundColor: t.label },
      },
      rightPriceScale: { borderColor: t.border, scaleMargins: { top: 0.14, bottom: 0.06 } },
      timeScale: {
        borderColor: t.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 7,
        minBarSpacing: 1.5,
      },
      kineticScroll: { mouse: true, touch: true },
      // wheel zoom / scroll are handled by smoothWheel() below
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: true, mouseWheel: false, pinch: true },
    });

    // ---- smooth wheel / trackpad zoom and scroll ----
    // Wheel or pinch zooms around the cursor; horizontal swipe or Shift+wheel scrolls.
    // Trackpads already send smooth, small deltas, so they move the chart directly (no lag).
    // A mouse wheel moves in notches, so each notch eases toward its target with a
    // frame-rate independent exponential curve (same feel at 60 Hz and 144 Hz).
    const reduceMotion = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let dataLen = 0;
    (function smoothWheel() {
      const ts = chart.timeScale();
      const TAU = 70; // ms; ~95% of the way in 210 ms
      let target = null;
      let raf = 0;
      let last = 0;

      function step(now) {
        raf = 0;
        const cur = ts.getVisibleLogicalRange();
        if (!cur || !target) return;
        const dt = Math.min(50, now - (last || now - 16));
        last = now;
        const a = 1 - Math.exp(-dt / TAU);
        const from = cur.from + (target.from - cur.from) * a;
        const to = cur.to + (target.to - cur.to) * a;
        const done = Math.abs(target.from - from) < 0.02 && Math.abs(target.to - to) < 0.02;
        ts.setVisibleLogicalRange(done ? target : { from, to });
        if (done) {
          target = null;
          last = 0;
        } else raf = global.requestAnimationFrame(step);
      }

      function stop() {
        target = null;
        if (raf) global.cancelAnimationFrame(raf);
        raf = 0;
      }

      container.addEventListener(
        "wheel",
        (e) => {
          const base = target || ts.getVisibleLogicalRange();
          if (!base) return;
          const rect = container.getBoundingClientRect();
          let psW = 0;
          try {
            psW = chart.priceScale("right", 0).width();
          } catch (_) {}
          const plotW = rect.width - psW;
          const x = e.clientX - rect.left;
          if (x > plotW || plotW <= 0) return;
          e.preventDefault();

          let dx = e.deltaX;
          let dy = e.deltaY;
          if (e.deltaMode === 1) {
            dx *= 16;
            dy *= 16;
          }
          if (e.shiftKey && !dx) {
            dx = dy;
            dy = 0;
          }
          let { from, to } = base;
          const width = to - from;
          if (Math.abs(dx) > Math.abs(dy)) {
            const shift = dx * (width / plotW);
            from += shift;
            to += shift;
          } else {
            // trackpad pinch arrives as ctrl+wheel with small deltas
            const intensity = e.ctrlKey ? 0.012 : 0.0016;
            const newW = Math.min(4000, Math.max(12, width * Math.exp(dy * intensity)));
            const f = newW / width;
            const anchor = from + (x / plotW) * width;
            from = anchor - (anchor - from) * f;
            to = anchor + (to - anchor) * f;
          }
          // keep some data in view
          const n = dataLen;
          const w = to - from;
          if (n) {
            const maxTo = n - 1 + w * 0.6;
            const minFrom = -w * 0.6;
            if (to > maxTo) {
              from -= to - maxTo;
              to = maxTo;
            }
            if (from < minFrom) {
              to += minFrom - from;
              from = minFrom;
            }
          }
          // mouse wheel notches ease; trackpad deltas apply directly
          const notch = e.deltaMode !== 0 || (Math.abs(dx) < 1 && Math.abs(dy) >= 50 && Number.isInteger(dy) && !e.ctrlKey);
          if (reduceMotion || !notch) {
            stop();
            ts.setVisibleLogicalRange({ from, to });
            return;
          }
          target = { from, to };
          if (!raf) raf = global.requestAnimationFrame(step);
        },
        { passive: false },
      );
      container.addEventListener("pointerdown", stop);
    })();

    // ---- smooth price autoscale ----
    // Lightweight Charts re-fits the price axis on every frame, so scrolling makes the
    // candles jump up and down. The main series' autoscale eases toward the true range
    // instead; overlays (VWAP / EMA) report their range here and are folded in.
    const yAuto = { overlays: new Map(), cur: null, at: 0, snap: true, request: null, raf: 0 };
    function requestY() {
      if (yAuto.raf || !yAuto.request) return;
      yAuto.raf = global.requestAnimationFrame(() => {
        yAuto.raf = 0;
        if (yAuto.request) yAuto.request();
      });
    }
    function mainAutoscale(orig) {
      const r = orig();
      if (!r || !r.priceRange) return r;
      let lo = r.priceRange.minValue;
      let hi = r.priceRange.maxValue;
      for (const v of yAuto.overlays.values()) {
        if (!v) continue;
        if (v.lo < lo) lo = v.lo;
        if (v.hi > hi) hi = v.hi;
      }
      const now = global.performance ? global.performance.now() : Date.now();
      const span = hi - lo || Math.abs(hi) * 0.001 || 1;
      const c = yAuto.cur;
      if (!c || yAuto.snap || reduceMotion || lo > c.hi + span || hi < c.lo - span) {
        yAuto.cur = { lo, hi };
        yAuto.snap = false;
      } else {
        const dt = Math.min(64, now - yAuto.at);
        const a = 1 - Math.exp(-dt / 90);
        c.lo += (lo - c.lo) * a;
        c.hi += (hi - c.hi) * a;
        if (Math.abs(c.lo - lo) > span * 0.001 || Math.abs(c.hi - hi) > span * 0.001) requestY();
        else yAuto.cur = { lo, hi };
      }
      yAuto.at = now;
      return { priceRange: { minValue: yAuto.cur.lo, maxValue: yAuto.cur.hi }, margins: r.margins };
    }
    function overlayAutoscale(key) {
      return (orig) => {
        const r = orig();
        yAuto.overlays.set(key, r && r.priceRange ? { lo: r.priceRange.minValue, hi: r.priceRange.maxValue } : null);
        return null;
      };
    }
    // a no-op primitive that gives us requestUpdate() for the main series
    function redrawHook() {
      return {
        attached: ({ requestUpdate }) => (yAuto.request = requestUpdate),
        detached: () => (yAuto.request = null),
        updateAllViews() {},
        paneViews: () => [],
      };
    }

    let main = null;
    let volume = null;
    let vwap = null;
    let ema9 = null;
    let ema21 = null;
    let rsiGroup = null;
    let mcbGroup = null;
    let mcbParams = null;
    let ichiGroup = null;
    let rpGroup = null;
    let cycleGroup = null;
    let logGroup = null;

    // ---- helpers ----
    const lineOpts = (color, extra) =>
      Object.assign(
        {
          color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        },
        extra,
      );

    function priceFormat() {
      return { type: "price", precision, minMove };
    }

    function paneIndexOf(series) {
      try {
        return series.getPane().paneIndex();
      } catch (_) {
        return 0;
      }
    }

    function nextPane() {
      return chart.panes().length;
    }

    function setStretch() {
      const panes = chart.panes();
      const compact = global.matchMedia && global.matchMedia("(max-width: 900px)").matches;
      panes.forEach((p, i) => p.setStretchFactor(i === 0 ? (compact ? 2.2 : 3.2) : 1.25));
    }

    // ---- main + overlay series ----
    // ---- Williams fractals (price pane markers) ----
    let fracMarkers = null;
    function applyFractals(model) {
      const fr = model && model.fractals;
      if (!fr || !model.bars.length || !LWC.createSeriesMarkers) {
        if (fracMarkers) fracMarkers.setMarkers([]);
        return;
      }
      const marks = [];
      for (const f of fr.up.slice(-80)) marks.push({ time: f.time, position: "aboveBar", color: t.down, shape: "arrowDown" });
      for (const f of fr.down.slice(-80)) marks.push({ time: f.time, position: "belowBar", color: t.up, shape: "arrowUp" });
      marks.sort((a, b) => a.time - b.time);
      if (!fracMarkers) fracMarkers = LWC.createSeriesMarkers(main, marks);
      else fracMarkers.setMarkers(marks);
    }

    function buildMain() {
      if (main) chart.removeSeries(main);
      fracMarkers = null;
      if (chartType === "line") {
        main = chart.addSeries(LWC.LineSeries, {
          color: t.line,
          lineWidth: 2,
          priceFormat: priceFormat(),
          crosshairMarkerRadius: 3,
          lastPriceAnimation: LWC.LastPriceAnimationMode.OnDataUpdate,
          autoscaleInfoProvider: mainAutoscale,
        }, 0);
      } else {
        main = chart.addSeries(LWC.CandlestickSeries, {
          upColor: t.up,
          downColor: t.down,
          borderVisible: false,
          wickUpColor: t.up,
          wickDownColor: t.down,
          priceFormat: priceFormat(),
          autoscaleInfoProvider: mainAutoscale,
        }, 0);
      }
      main.attachPrimitive(redrawHook());
      yAuto.snap = true;
      try {
        main.setSeriesOrder(0);
      } catch (_) {}
    }

    function buildOverlays(ind) {
      if (!volume) {
        volume = chart.addSeries(LWC.HistogramSeries, {
          priceFormat: { type: "volume" },
          priceScaleId: "vol",
          priceLineVisible: false,
          lastValueVisible: false,
        }, 0);
        chart.priceScale("vol", 0).applyOptions({ visible: false, scaleMargins: { top: 0.82, bottom: 0 } });
      }
      if (!vwap) vwap = chart.addSeries(LWC.LineSeries, lineOpts(t.vwap, { lineWidth: 2, priceFormat: priceFormat(), autoscaleInfoProvider: overlayAutoscale("vwap") }), 0);
      if (!ema9) ema9 = chart.addSeries(LWC.LineSeries, lineOpts(t.ema9, { lineWidth: 1, priceFormat: priceFormat(), autoscaleInfoProvider: overlayAutoscale("ema9") }), 0);
      if (!ema21) ema21 = chart.addSeries(LWC.LineSeries, lineOpts(t.ema21, { lineWidth: 1, priceFormat: priceFormat(), autoscaleInfoProvider: overlayAutoscale("ema21") }), 0);
      if (!ind.vwap) yAuto.overlays.delete("vwap");
      if (!ind.ema) {
        yAuto.overlays.delete("ema9");
        yAuto.overlays.delete("ema21");
      }
      volume.applyOptions({ visible: !!ind.vol });
      vwap.applyOptions({ visible: !!ind.vwap });
      ema9.applyOptions({ visible: !!ind.ema });
      ema21.applyOptions({ visible: !!ind.ema });
    }

    // ---- Realized Price overlay (price pane, BTC / ETH) ----
    function addRp() {
      if (rpGroup) return;
      // Orange: realized price, the market's average cost basis. Teal: the 0.7x band
      // BTC has historically bottomed near after losing realized price.
      const mk = (color, width) =>
        chart.addSeries(
          LWC.LineSeries,
          lineOpts(color, { lineWidth: width, priceFormat: priceFormat() }),
          0,
        );
      rpGroup = { rp: mk(t.rp, 2), band: mk(t.rp70, 1) };
      try {
        rpGroup.rp.setSeriesOrder(1);
        rpGroup.band.setSeriesOrder(2);
      } catch (_) {}
    }

    function removeRp() {
      if (!rpGroup) return;
      chart.removeSeries(rpGroup.rp);
      chart.removeSeries(rpGroup.band);
      rpGroup = null;
    }

    function rpSetData(model) {
      if (!rpGroup) return;
      const idx = Array.from({ length: model.bars.length }, (_, i) => i);
      if (model.rp) {
        rpGroup.rp.setData(idx.map((i) => val(model.bars[i].time, model.rp[i])));
        rpGroup.band.setData(idx.map((i) => val(model.bars[i].time, model.rp[i] * 0.7)));
      } else {
        rpGroup.rp.setData([]);
        rpGroup.band.setData([]);
      }
    }

    // ---- Mr. P cycle MAs (50W / 350W) and log regression (price pane, BTC) ----
    function addCycle() {
      if (cycleGroup) return;
      const mk = (color, width) => chart.addSeries(LWC.LineSeries, lineOpts(color, { lineWidth: width, priceFormat: priceFormat() }), 0);
      cycleGroup = { s50: mk(t.mrm50, 2), s350: mk(t.mrm350, 2) };
      try {
        cycleGroup.s50.setSeriesOrder(1);
        cycleGroup.s350.setSeriesOrder(2);
      } catch (_) {}
    }
    function removeCycle() {
      if (!cycleGroup) return;
      chart.removeSeries(cycleGroup.s50);
      chart.removeSeries(cycleGroup.s350);
      cycleGroup = null;
    }
    function cycleSetData(model) {
      if (!cycleGroup) return;
      const idx = Array.from({ length: model.bars.length }, (_, i) => i);
      if (model.mrm) {
        cycleGroup.s50.setData(idx.map((i) => val(model.bars[i].time, model.mrm.s50[i])));
        cycleGroup.s350.setData(idx.map((i) => val(model.bars[i].time, model.mrm.s350[i])));
      } else {
        cycleGroup.s50.setData([]);
        cycleGroup.s350.setData([]);
      }
    }

    function addLog() {
      if (logGroup) return;
      const mk = (color, width, style) =>
        chart.addSeries(LWC.LineSeries, lineOpts(color, { lineWidth: width, lineStyle: style === undefined ? LWC.LineStyle.Dashed : style, priceFormat: priceFormat() }), 0);
      logGroup = { fit: mk(t.lgfit, 1), hi: mk(t.lgreset, 1), lo: mk(t.lgreset, 1) };
      try {
        logGroup.fit.setSeriesOrder(1);
        logGroup.hi.setSeriesOrder(2);
        logGroup.lo.setSeriesOrder(2);
      } catch (_) {}
    }
    function removeLog() {
      if (!logGroup) return;
      chart.removeSeries(logGroup.fit);
      chart.removeSeries(logGroup.hi);
      chart.removeSeries(logGroup.lo);
      logGroup = null;
    }
    function logSetData(model) {
      if (!logGroup) return;
      const idx = Array.from({ length: model.bars.length }, (_, i) => i);
      if (model.mrl) {
        logGroup.fit.setData(idx.map((i) => val(model.bars[i].time, model.mrl.fit[i])));
        logGroup.hi.setData(idx.map((i) => val(model.bars[i].time, model.mrl.hi[i])));
        logGroup.lo.setData(idx.map((i) => val(model.bars[i].time, model.mrl.lo[i])));
      } else {
        logGroup.fit.setData([]);
        logGroup.hi.setData([]);
        logGroup.lo.setData([]);
      }
    }

    // ---- Ichimoku (price pane) ----
    function addIchi() {
      if (ichiGroup) return;
      const mk = (color, key, extra) =>
        chart.addSeries(
          LWC.LineSeries,
          lineOpts(color, Object.assign({ priceFormat: priceFormat(), autoscaleInfoProvider: overlayAutoscale(key) }, extra)),
          0,
        );
      const spanA = mk(t.spanA, "ichiA");
      const spanB = mk(t.spanB, "ichiB");
      const cloud = new CloudFill();
      cloud.setColors({ up: t.cloudUp, down: t.cloudDown });
      spanA.attachPrimitive(cloud);
      const tenkan = mk(t.tenkan, "ichiT", { lineWidth: 1 });
      const kijun = mk(t.kijun, "ichiK", { lineWidth: 2 });
      const chikou = mk(t.chikou, "ichiC");
      ichiGroup = { spanA, spanB, tenkan, kijun, chikou, cloud, last: {} };
    }

    function removeIchi() {
      if (!ichiGroup) return;
      for (const k of ["spanA", "spanB", "tenkan", "kijun", "chikou"]) chart.removeSeries(ichiGroup[k]);
      ["ichiA", "ichiB", "ichiT", "ichiK", "ichiC"].forEach((k) => yAuto.overlays.delete(k));
      ichiGroup = null;
    }

    function ichiSetData(model) {
      if (!ichiGroup) return;
      const g = ichiGroup;
      const ich = model.ichi;
      if (!ich || !model.bars.length) {
        ["spanA", "spanB", "tenkan", "kijun", "chikou"].forEach((k) => g[k].setData([]));
        g.cloud.setItems([]);
        return;
      }
      const n = model.bars.length;
      const s = ich.shift;
      const tk = [];
      const kj = [];
      const a = [];
      const b = [];
      const ch = [];
      const items = new Array(n + s);
      for (let i = 0; i < n; i++) {
        const tm = model.bars[i].time;
        tk.push(val(tm, ich.tenkan[i]));
        kj.push(val(tm, ich.kijun[i]));
        const ft = slotTime(model, i + s);
        a.push(val(ft, ich.spanA[i]));
        b.push(val(ft, ich.spanB[i]));
        if (i >= s) ch.push(val(model.bars[i - s].time, model.bars[i].close));
        items[i + s] = { a: ich.spanA[i], b: ich.spanB[i] };
      }
      g.tenkan.setData(tk);
      g.kijun.setData(kj);
      g.spanA.setData(a);
      g.spanB.setData(b);
      g.chikou.setData(ch);
      g.cloud.setItems(items);
      g.last = { a: a.length ? a[a.length - 1].time : 0, c: ch.length ? ch[ch.length - 1].time : 0, n, s };
    }

    function ichiUpdate(model, from) {
      if (!ichiGroup) return;
      const g = ichiGroup;
      const ich = model.ichi;
      const n = model.bars.length;
      if (!ich || !n) return;
      const s = ich.shift;
      if (g.last.s !== s || n < g.last.n) return ichiSetData(model);
      const put = (series, key, p) => {
        series.update(p, p.time < g.last[key]);
        if (p.time > g.last[key]) g.last[key] = p.time;
      };
      for (let i = Math.max(0, from); i < n; i++) {
        const tm = model.bars[i].time;
        const hist = i < n - 1;
        g.tenkan.update(val(tm, ich.tenkan[i]), hist);
        g.kijun.update(val(tm, ich.kijun[i]), hist);
        const ft = slotTime(model, i + s);
        put(g.spanA, "a", val(ft, ich.spanA[i]));
        g.spanB.update(val(ft, ich.spanB[i]), ft < g.last.a);
        if (i >= s) put(g.chikou, "c", val(model.bars[i - s].time, model.bars[i].close));
      }
      g.last.n = n;
      const items = g.cloud._items.slice(0, n + s);
      for (let i = Math.max(0, from); i < n; i++) items[i + s] = { a: ich.spanA[i], b: ich.spanB[i] };
      g.cloud.setItems(items);
    }

    // ---- RSI pane ----
    function addRsi() {
      if (rsiGroup) return;
      const pane = nextPane();
      const line = chart.addSeries(LWC.LineSeries, lineOpts(t.rsi, {
        lineWidth: 1,
        lastValueVisible: true,
        priceFormat: { type: "price", precision: 2, minMove: 0.01 },
        autoscaleInfoProvider: (orig) => {
          const r = orig();
          return { priceRange: { minValue: 0, maxValue: 100 }, margins: r ? r.margins : undefined };
        },
      }), pane);
      const lines = [70, 30].map((price) =>
        line.createPriceLine({ price, color: t.rsiLevel, lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: false }),
      );
      line.priceScale().applyOptions({ scaleMargins: { top: 0.22, bottom: 0.06 } });
      rsiGroup = { line, lines };
      setStretch();
    }

    function removeRsi() {
      if (!rsiGroup) return;
      chart.removeSeries(rsiGroup.line);
      rsiGroup = null;
      setStretch();
    }

    // ---- Market Cipher B pane ----
    function addMcb() {
      if (mcbGroup) return;
      const pane = nextPane();
      const pf = { type: "price", precision: 2, minMove: 0.01 };
      const add = (def, o) => chart.addSeries(def, Object.assign({ priceFormat: pf }, o), pane);
      const area = (color) => ({
        baseValue: { type: "price", price: 0 },
        topLineColor: color,
        topFillColor1: color,
        topFillColor2: color,
        bottomLineColor: color,
        bottomFillColor1: color,
        bottomFillColor2: color,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });

      // ===== OB/OS Levels =====  (plotted first in the source, so drawn underneath)
      // Pine draws the constant plot.style_circles levels as a dot per bar; a sparse
      // dotted price line is the closest native rendering.
      const levels = add(LWC.LineSeries, lineOpts("rgba(0,0,0,0)", {
        lineVisible: false,
        autoscaleInfoProvider: () => ({ priceRange: { minValue: -105, maxValue: 100 } }),
      }));
      const ink = t.ink;
      const levelLines = [
        { price: 60, lineWidth: 2, lineStyle: LWC.LineStyle.Solid },
        { price: -60, lineWidth: 2, lineStyle: LWC.LineStyle.Solid },
        { price: 53, lineWidth: 1, lineStyle: LWC.LineStyle.SparseDotted },
        { price: -53, lineWidth: 1, lineStyle: LWC.LineStyle.SparseDotted },
        { price: 100, lineWidth: 1, lineStyle: LWC.LineStyle.SparseDotted },
      ].map((l) => levels.createPriceLine(Object.assign({ color: ink, axisLabelVisible: false }, l)));

      // ===== Plot Wave =====
      const fast = add(LWC.BaselineSeries, area(MCB_COLORS.fast));
      const slow = add(LWC.BaselineSeries, area(MCB_COLORS.slow));
      const wtVwap = add(LWC.BaselineSeries, area(MCB_COLORS.vwap));

      // ===== Money Flow =====
      const mf = add(LWC.BaselineSeries, Object.assign(area(MCB_COLORS.mfUp), {
        bottomLineColor: MCB_COLORS.mfDown,
        bottomFillColor1: MCB_COLORS.mfDown,
        bottomFillColor2: MCB_COLORS.mfDown,
      }));
      const band = new BandFill();
      mf.attachPrimitive(band);

      // ===== Zero Line =====
      const zero = mf.createPriceLine({ price: 0, color: ink, lineWidth: 1, lineStyle: LWC.LineStyle.Solid, axisLabelVisible: false });

      // ===== Stochastic =====
      const rsi = add(LWC.LineSeries, lineOpts(MCB_COLORS.rsi));
      const stoch = add(LWC.LineSeries, lineOpts(MCB_COLORS.stochUp));

      // ===== Buy/Sell Signals (WaveTrend Cross) =====
      const dots = (color, radius) =>
        add(LWC.LineSeries, lineOpts(color, {
          lineVisible: false,
          pointMarkersVisible: true,
          pointMarkersRadius: radius,
        }));
      const dotBuy = dots(MCB_COLORS.dotBuy, 3);
      const dotSell = dots(MCB_COLORS.dotSell, 3);
      // ===== Plot Oversold / Overbought Signals =====
      const sigBuy = dots(MCB_COLORS.sigBuy, 4);
      const sigSell = dots(MCB_COLORS.sigSell, 4);

      levels.priceScale().applyOptions({ scaleMargins: { top: 0.16, bottom: 0.04 } });
      mcbGroup = { levels, levelLines, zero, fast, slow, wtVwap, mf, band, rsi, stoch, dotBuy, dotSell, sigBuy, sigSell };
      setStretch();
    }

    function removeMcb() {
      if (!mcbGroup) return;
      const g = mcbGroup;
      [g.levels, g.fast, g.slow, g.wtVwap, g.mf, g.rsi, g.stoch, g.dotBuy, g.dotSell, g.sigBuy, g.sigSell].forEach((s) =>
        chart.removeSeries(s),
      );
      mcbGroup = null;
      setStretch();
    }

    // ---- data mapping ----
    const val = (time, v) => (isNa(v) ? { time } : { time, value: v });

    function mainPoint(model, i) {
      const b = chartType === "heikinAshi" ? model.ha[i] : model.bars[i];
      if (chartType === "line") return { time: b.time, value: b.close };
      return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close };
    }

    function volPoint(model, i) {
      const b = model.bars[i];
      return { time: b.time, value: b.volume, color: b.close >= b.open ? t.volUp : t.volDown };
    }

    function mcbPoints(model, i) {
      const m = model.mcb;
      const time = model.bars[i].time;
      const p = mcbParams || {};
      return {
        levels: { time, value: 0 },
        fast: val(time, m.fast[i]),
        slow: val(time, m.slow[i]),
        wtVwap: val(time, m.vwap[i]),
        mf: val(time, m.mf[i]),
        rsi: val(time, m.rsi[i]),
        stoch: isNa(m.stoch[i])
          ? { time }
          : { time, value: m.stoch[i], color: m.stoch[i] < m.rsi[i] ? MCB_COLORS.stochUp : MCB_COLORS.stochDown },
        dotBuy: m.buy[i] ? val(time, m.slow[i]) : { time },
        dotSell: m.sell[i] ? val(time, m.slow[i]) : { time },
        sigBuy: p.showBuySignal !== false && m.buySignal[i] ? { time, value: -108 } : { time },
        sigSell: p.showSellSignal !== false && m.sellSignal[i] ? { time, value: 105 } : { time },
      };
    }

    function bandItems(model) {
      // `mf > 0` is false when mf is na, so warm-up bars take the red band, as in Pine.
      return model.mcb.mf.map((v) => ({ color: v > 0 ? MCB_COLORS.bandUp : MCB_COLORS.bandDown }));
    }

    const MCB_KEYS = ["levels", "fast", "slow", "wtVwap", "mf", "rsi", "stoch", "dotBuy", "dotSell", "sigBuy", "sigSell"];

    function setData(model) {
      const n = model.bars.length;
      dataLen = n;
      yAuto.snap = true;
      const idx = Array.from({ length: n }, (_, i) => i);
      main.setData(idx.map((i) => mainPoint(model, i)));
      volume.setData(idx.map((i) => volPoint(model, i)));
      vwap.setData(idx.map((i) => val(model.bars[i].time, model.vwap[i])));
      ema9.setData(idx.map((i) => val(model.bars[i].time, model.ema9[i])));
      ema21.setData(idx.map((i) => val(model.bars[i].time, model.ema21[i])));
      if (rsiGroup) rsiGroup.line.setData(idx.map((i) => val(model.bars[i].time, model.rsi[i])));
      rpSetData(model);
      cycleSetData(model);
      logSetData(model);
      ichiSetData(model);
      if (mcbGroup && model.mcb) {
        const cols = {};
        MCB_KEYS.forEach((k) => (cols[k] = new Array(n)));
        for (let i = 0; i < n; i++) {
          const p = mcbPoints(model, i);
          MCB_KEYS.forEach((k) => (cols[k][i] = p[k]));
        }
        MCB_KEYS.forEach((k) => mcbGroup[k].setData(cols[k]));
        mcbGroup.band.setItems(bandItems(model));
      }
      applyFractals(model);
    }

    function update(model, from) {
      const n = model.bars.length;
      dataLen = n;
      for (let i = Math.max(0, from); i < n; i++) {
        const hist = i < n - 1;
        main.update(mainPoint(model, i), hist);
        volume.update(volPoint(model, i), hist);
        vwap.update(val(model.bars[i].time, model.vwap[i]), hist);
        ema9.update(val(model.bars[i].time, model.ema9[i]), hist);
        ema21.update(val(model.bars[i].time, model.ema21[i]), hist);
        if (rsiGroup) rsiGroup.line.update(val(model.bars[i].time, model.rsi[i]), hist);
        if (rpGroup && model.rp) {
          rpGroup.rp.update(val(model.bars[i].time, model.rp[i]), hist);
          rpGroup.band.update(val(model.bars[i].time, model.rp[i] * 0.7), hist);
        }
        if (cycleGroup && model.mrm) {
          cycleGroup.s50.update(val(model.bars[i].time, model.mrm.s50[i]), hist);
          cycleGroup.s350.update(val(model.bars[i].time, model.mrm.s350[i]), hist);
        }
        if (logGroup && model.mrl) {
          logGroup.fit.update(val(model.bars[i].time, model.mrl.fit[i]), hist);
          logGroup.hi.update(val(model.bars[i].time, model.mrl.hi[i]), hist);
          logGroup.lo.update(val(model.bars[i].time, model.mrl.lo[i]), hist);
        }
        if (mcbGroup && model.mcb) {
          const p = mcbPoints(model, i);
          MCB_KEYS.forEach((k) => mcbGroup[k].update(p[k], hist));
        }
      }
      if (mcbGroup && model.mcb) mcbGroup.band.setItems(bandItems(model));
      ichiUpdate(model, from);
    }

    // ---- theme ----
    function applyTheme(name) {
      themeName = name === "light" ? "light" : "dark";
      t = THEMES[themeName];
      chart.applyOptions({
        layout: {
          background: { type: LWC.ColorType.Solid, color: t.bg },
          textColor: t.text,
          panes: { separatorColor: t.separator, separatorHoverColor: t.separatorHover },
        },
        grid: { vertLines: { color: t.grid }, horzLines: { color: t.grid } },
        crosshair: {
          vertLine: { color: t.crosshair, labelBackgroundColor: t.label },
          horzLine: { color: t.crosshair, labelBackgroundColor: t.label },
        },
        rightPriceScale: { borderColor: t.border },
        timeScale: { borderColor: t.border },
      });
      if (chartType === "line") main.applyOptions({ color: t.line });
      else main.applyOptions({ upColor: t.up, downColor: t.down, wickUpColor: t.up, wickDownColor: t.down });
      vwap.applyOptions({ color: t.vwap });
      ema9.applyOptions({ color: t.ema9 });
      ema21.applyOptions({ color: t.ema21 });
      if (rpGroup) {
        rpGroup.rp.applyOptions({ color: t.rp });
        rpGroup.band.applyOptions({ color: t.rp70 });
      }
      if (cycleGroup) {
        cycleGroup.s50.applyOptions({ color: t.mrm50 });
        cycleGroup.s350.applyOptions({ color: t.mrm350 });
      }
      if (logGroup) {
        logGroup.fit.applyOptions({ color: t.lgfit });
        logGroup.hi.applyOptions({ color: t.lgreset });
        logGroup.lo.applyOptions({ color: t.lgreset });
      }
      if (ichiGroup) {
        ichiGroup.tenkan.applyOptions({ color: t.tenkan });
        ichiGroup.kijun.applyOptions({ color: t.kijun });
        ichiGroup.chikou.applyOptions({ color: t.chikou });
        ichiGroup.spanA.applyOptions({ color: t.spanA });
        ichiGroup.spanB.applyOptions({ color: t.spanB });
        ichiGroup.cloud.setColors({ up: t.cloudUp, down: t.cloudDown });
      }
      if (rsiGroup) {
        rsiGroup.line.applyOptions({ color: t.rsi });
        rsiGroup.lines.forEach((l) => l.applyOptions({ color: t.rsiLevel }));
      }
      if (mcbGroup) {
        mcbGroup.levelLines.forEach((l) => l.applyOptions({ color: t.ink }));
        mcbGroup.zero.applyOptions({ color: t.ink });
      }
    }

    buildMain();
    buildOverlays({});

    return {
      chart,
      get main() {
        return main;
      },
      theme: () => t,
      setTheme(name, model) {
        applyTheme(name);
        if (model && model.bars.length) {
          volume.setData(model.bars.map((_, i) => volPoint(model, i)));
          applyFractals(model);
        }
      },
      setPrecision(p, move) {
        precision = p;
        minMove = move;
        [main, vwap, ema9, ema21].forEach((s) => s && s.applyOptions({ priceFormat: priceFormat() }));
        if (rpGroup) [rpGroup.rp, rpGroup.band].forEach((s) => s.applyOptions({ priceFormat: priceFormat() }));
        if (cycleGroup) [cycleGroup.s50, cycleGroup.s350].forEach((s) => s.applyOptions({ priceFormat: priceFormat() }));
        if (logGroup) [logGroup.fit, logGroup.hi, logGroup.lo].forEach((s) => s.applyOptions({ priceFormat: priceFormat() }));
        if (ichiGroup) ["spanA", "spanB", "tenkan", "kijun", "chikou"].forEach((k) => ichiGroup[k].applyOptions({ priceFormat: priceFormat() }));
      },
      setChartType(type, model) {
        chartType = type;
        buildMain();
        if (model && model.bars.length) {
          main.setData(model.bars.map((_, i) => mainPoint(model, i)));
          applyFractals(model);
        }
      },
      setSecondsVisible(v) {
        chart.applyOptions({ timeScale: { secondsVisible: v } });
      },
      // daily and longer candles show dates only; intraday shows the time too
      setTimeframe(tf) {
        const intraday = !["1d", "3d", "1w", "1M"].includes(tf);
        chart.applyOptions({ timeScale: { timeVisible: intraday, secondsVisible: tf === "1s" } });
      },
      setIndicators(ind) {
        buildOverlays(ind);
        if (ind.rp) addRp();
        else removeRp();
        if (ind.mrm) addCycle();
        else removeCycle();
        if (ind.mrl) addLog();
        else removeLog();
        if (ind.ichi) addIchi();
        else removeIchi();
        if (ind.mcb) addMcb();
        else removeMcb();
        if (ind.rsi) addRsi();
        else removeRsi();
        if (!ind.frac && fracMarkers) fracMarkers.setMarkers([]);
      },
      setMcbParams(p) {
        mcbParams = p;
      },
      setData,
      update,
      updateLive(model) {
        const i = model.bars.length - 1;
        if (i < 0) return;
        main.update(mainPoint(model, i));
        volume.update(volPoint(model, i));
      },
      relayout: setStretch,
      fit() {
        yAuto.snap = true;
        chart.timeScale().fitContent();
      },
      reset() {
        yAuto.snap = true;
        chart.timeScale().resetTimeScale();
        chart.timeScale().applyOptions({ barSpacing: 7, rightOffset: 8 });
        chart.panes().forEach((p) => p.priceScale("right").setAutoScale(true));
      },
      scrollToRealtime() {
        chart.timeScale().scrollToRealTime();
      },
      // pixel layout of panes (top offset + height) for the DOM legends
      paneLayout() {
        const out = [];
        let top = 0;
        for (const p of chart.panes()) {
          const h = p.getHeight();
          const series = p.getSeries();
          let id = "price";
          if (mcbGroup && series.includes(mcbGroup.fast)) id = "mcb";
          else if (rsiGroup && series.includes(rsiGroup.line)) id = "rsi";
          out.push({ id, top, height: h });
          top += h + 1;
        }
        return out;
      },
      paneIndexOf,
      priceScaleWidth() {
        try {
          return chart.priceScale("right", 0).width();
        } catch (_) {
          return 0;
        }
      },
      colors: MCB_COLORS,
    };
  }

  global.PulseChart = { create, THEMES, MCB_COLORS };
})(typeof window !== "undefined" ? window : globalThis);
