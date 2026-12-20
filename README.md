# Pulse Terminal

[![Live Demo](https://img.shields.io/badge/Live_Demo-green?style=for-the-badge)](https://pulse-terminal.vercel.app)
[![GitHub](https://img.shields.io/badge/GitHub-100000?style=for-the-badge&logo=github&logoColor=white)](https://github.com/TechTronixx/Pulse-Terminal)
![Issues](https://img.shields.io/github/issues/TechTronixx/Pulse-Terminal)
![Stars](https://img.shields.io/github/stars/TechTronixx/Pulse-Terminal)
![Last commit](https://img.shields.io/github/last-commit/TechTronixx/Pulse-Terminal)
![License](https://img.shields.io/github/license/TechTronixx/Pulse-Terminal)

A fast, single-view terminal for crypto, US stocks and commodities in real time, powered by Binance's public WebSocket and REST APIs.

## Screenshots

|              Light Mode               |              Dark Mode              |
| :-----------------------------------: | :---------------------------------: |
| ![Light Mode](./screenshot-light.png) | ![Dark Mode](./screenshot-dark.png) |

|                    On-chain view (BTC)                     |
| :--------------------------------------------------------: |
| ![On-chain view](./screenshot-onchain.png) |

## Live Demo

**https://pulse-terminal.vercel.app**

## Key Features

- **Crypto, stocks and commodities**: 67 crypto pairs on Binance spot, covering majors, L1/L2s, DeFi, memes and long-standing tokens (NEAR, OP, SOL, ARB, INJ, TIA and more); SPY, QQQ, NVIDIA, Tesla, Apple, Microsoft, Amazon, Alphabet, Meta, AMD, Strategy and Coinbase; gold, silver, WTI and Brent crude, natural gas, copper and platinum. Stocks and commodities come from Binance USD-M perpetuals that track the real price and trade 24/7 (they can drift from the official price outside market hours).

- **On-chain view (BTC and ETH)**: a full-screen cycle dashboard that answers "Is Bitcoin cheap or expensive right now?" with a verdict word and a one-sentence explanation, then explains 14 metrics in plain English: Realized Price with the 0.7× downside band, MVRV ratio and Z-Score, NUPL, SOPR, Pi Cycle Top, Mayer Multiple, Puell Multiple, 200-week MA, Rainbow bands, Fear & Greed, Hash Ribbons, RHODL and Reserve Risk. Each card shows what the metric means, its value, a Cheap / Fair / Expensive chip, and a one-line read; charts shade the cheap zone green and the hot zone red. Open it from the On-chain button (BTC and ETH) or the Long-run value strip on the Signal tab; the main chart can also overlay Realized Price and its 0.7× band.

- **Mr. P playbook (BTC)**: a full-screen replication of the public framework of @ProfitCircle_ (Mr. P): a weighted verdict (Deep value to Overheated) over 13 rule-based models, weekly candles with the 50-week and 350-week averages, an all-history logarithmic regression with the model reset band (-1.8 to -2 standard deviations, the $42.2K-$37.2K zone from his Dec 2026 update), quarterly candles, the cycle's lowest weekly open, the halving clock (ATH reclaim offsets and post-halving peak windows), plus the cross-asset reads he pairs with them: DXY, S&P 500 and the BTC/SPX ratio, US 10Y yield, silver and BTC/silver, BTC/GBP, BTC dominance and alt/BTC pairs. Each model card states what it means, its live value, a Bullish / Neutral / Bearish chip and a plain read. Open it from the Mr. P button (BTC), the Mr. P playbook strip on the Signal tab, or the command palette.

- **Mr. P chart overlays (BTC)**: Cycle MAs draws the 50-week (green) and 350-week (purple) averages on the price pane; Log regression draws the fitted log trend and the reset band. Both have legend values, plain reads in the Signal tab, and follow the BTC spot chart across timeframes.

- **Trade-speed chart**: Candles move on every Binance trade (`@aggTrade`) and are reconciled against Binance's own klines, so OHLCV matches the exchange.
- **Live order book**: Top 20 levels every 100 ms over the same WebSocket, with spread and bid/ask pressure.
- **Market Cipher B**: Line-for-line port of the Pine Script v6 source: WaveTrend fast/slow/VWAP areas, MFI band, RSI and Stoch lines, cross dots, bottom/top signals, editable inputs, and its four alert conditions (in-app and browser notifications, on bar close).
- **Indicators**: Volume, session VWAP (seeded from 00:00 UTC), EMA 9/21, RSI 14 in its own pane, VPVR, Ichimoku Cloud, Williams Fractals, and the Mr. P cycle overlays (Cycle MAs, Log regression; BTC only).
- **Ichimoku Cloud**: TradingView formulas with the cloud projected ahead of price. Auto settings per market: 20 / 60 / 120 / 30 for 24/7 crypto (Josh Olszewicz's doubled crypto set), Hosoda's classic 9 / 26 / 52 / 26 for stocks and commodities; Crypto, Classic and Custom presets in its settings. The read covers price versus the cloud, fresh Tenkan/Kijun crosses, Kumo breakouts, the lagging span, and flat Kumo magnet levels.
- **Williams Fractals**: 5-bar pivot highs and lows drawn as arrows on the price pane. The read gives the last confirmed fractal low and high as trailing stop guides, matching Bill Williams' rule that a pivot only prints two bars after it forms.
- **What the indicators say**: Every enabled indicator is read in plain words on the latest bar (Signal tab), with bullish / bearish tags and short reading chips in the chart legends.
- **Pulse verdict (Signal tab)**: says **Buy now**, **Wait**, or **Sell / short**, with a confidence %, the reasons behind it, what would change its mind, entry, invalidation, and a 1:2 target, plus a Long-run value strip that opens the on-chain view. Built from Market Cipher B on 5m, 15m, 1h, 4h, and 1d plus the chart's classic indicators (55%), Fear & Greed sentiment (15%), news tone (15%), and CoinGecko fundamentals (15%). Rule-based, not financial advice.
- **Market Cipher B by timeframe**: Zone, last dot, and read for every timeframe, with the reasons in a tooltip.
- **Market tab**: Crypto Fear & Greed Index, coin headlines from CoinDesk, Cointelegraph, Decrypt, and Bitcoin.com tagged bullish / bearish, and fundamentals (market cap, FDV, supply, distance from ATH, 7d / 30d trend).
- **Insights**: Chart-timeframe indicator summary, order-book pressure, activity, MACD momentum, and Bollinger volatility.
- **Watchlist**: Star any market (or press `W`) and follow crypto, stocks and commodities side by side: live price, 24h change and the 1h Market Cipher B read (Long / Short / Wait). Click a row to open it.
- **Built-in help**: ? explanations for every indicator, a Market Cipher B guide in its settings, and tooltips across the UI.
- **Timeframes**: 1s (crypto only), 1m, 3m, 5m, 15m, 30m, 1h, 4h, 8h, 12h, 1D, 3D, 1W and 1M, with up to 1,000 bars of history. Charts open on 4h by default; the legend in the chart corner collapses to a single line with the chevron next to the symbol.
- **Keyboard first**: `Ctrl K` / `⌘K` or `/` opens a command palette for pairs, timeframes, indicators, and views.
- **Smooth navigation**: Trackpad scroll and pinch move the chart directly, mouse-wheel notches ease in, the price axis rescales smoothly instead of jumping, and drag keeps kinetic momentum. Indicator panes resize by dragging their divider; the right panel resizes by dragging its left edge or with the wide-panel button, which puts the verdict and timeframes side by side.

## Tech Stack

- **Core**: Vanilla HTML5, CSS3, JavaScript (ES6+). No build step.
- **Charting**: [Lightweight Charts](https://www.tradingview.com/lightweight-charts/) v5.3.0 (panes, custom series primitives).
- **Icons**: Tabler UI icons and Cryptocurrency Color coin icons from [Iconify](https://iconify.design), stored locally. The favicon is the PulseRectangle01 glyph from [Hugeicons Free](https://hugeicons.com) (MIT, see `icons/LICENSE-hugeicons.txt`).
- **Fonts**: Roobert, Satoshi (Fontshare) and Chivo Mono (Google Fonts), self-hosted in `fonts/`.
- **News**: `api/news.js`, a Vercel serverless function that reads public RSS feeds and scores headlines. No API key needed.
- **Market data**: [alternative.me Fear & Greed](https://alternative.me/crypto/fear-and-greed-index/) and [CoinGecko](https://www.coingecko.com/) public APIs.
- **On-chain data**: [Coin Metrics Community](https://coinmetrics.io/) CSVs (price, realized cap, market cap, used for Realized Price, MVRV and NUPL), [bitcoin-data.com / BGeometrics](https://bitcoin-data.com/) (SOPR, RHODL, Reserve Risk, Puell) and [blockchain.com charts](https://www.blockchain.com/explorer/charts/hash-rate) (hash rate, used for Hash Ribbons). All read-only and free.
- **Mr. P playbook data**: Coin Metrics Community daily history drives the BTC cycle models (MVRV Z-Score, weekly and quarterly candles, 50W / 350W SMA, log regression, halving clock). Cross-asset reads come from [Yahoo Finance](https://finance.yahoo.com/) charts (ICE DXY, S&P 500, US 10Y yield, BTC/GBP; FRED CSVs as fallback for the S&P 500 and 10Y yield), Yahoo `SI=F` (silver, Binance `XAGUSDT` fallback), Binance spot klines (alt/BTC pairs, CoinGecko fallback where Binance is blocked), and [CoinGecko](https://www.coingecko.com/) global data (BTC dominance). Cached one hour.
- **API**: Binance public WebSocket and REST API, with automatic fallback to `data-api.binance.vision` / `data-stream.binance.vision`.

## Project Layout

| File | Role |
| --- | --- |
| `js/indicators.js` | Pure indicator math with Pine Script semantics (na handling, SMA-seeded EMA, `ta.stoch`, crossovers, Market Cipher B). |
| `js/instruments.js` | Market catalog (crypto / stocks / commodities, venue, icons, news symbols). |
| `js/feed.js` | Binance spot and USD-M perpetual feed: history, WebSockets, trade-built candles, reconnect with backoff. |
| `js/chart.js` | Lightweight Charts setup, panes, and series mapping. |
| `js/vpvr.js`, `js/vpvr-view.js` | Volume profile math and overlay. |
| `js/verdict.js` | Pulse verdict rules (per-timeframe Market Cipher B read, component scores, levels). |
| `js/market.js` | Multi-timeframe klines, Fear & Greed, CoinGecko, and news polling. |
| `js/onchain.js`, `js/onchain-view.js` | On-chain data client and the full-screen on-chain view (Realized Price chart, metric cards, verdict). |
| `css/onchain.css` | Styling for the on-chain view (verdict hero, cards, shaded chart zones, responsive breakpoints). |
| `js/profitcircle.js`, `js/profitcircle-view.js` | Mr. P (@ProfitCircle_) cycle models: client reads and verdict, plus the full-screen playbook view (long-term chart, model cards, macro cards, key levels, method notes). |
| `css/profitcircle.css` | Styling additions for the Mr. P playbook view. |
| `api/news.js`, `api/_news-core.js` | News function (crypto RSS, Yahoo Finance for stocks and commodities) and headline scoring. |
| `api/sentiment.js` | CNN US stock market Fear & Greed, proxied for the browser. |
| `api/onchain.js`, `api/_onchain-core.js` | On-chain data function: Coin Metrics CSVs, bitcoin-data.com, blockchain.com and alternative.me, merged into one series payload with per-metric sources and "not available" notes when a source fails. |
| `api/profitcircle.js`, `api/_profitcircle-core.js` | Mr. P playbook data function: Coin Metrics daily history plus Yahoo Finance / FRED, Binance and CoinGecko cross-asset data, weekly and quarterly candles, log regression, halving clock, alt/BTC stats. |
| `scripts/make-icons.js` | Generates the monogram icons in `icons/markets/`. |
| `scripts/dev.js` | Local server for the site and the `/api/news`, `/api/sentiment`, `/api/onchain`, `/api/profitcircle` functions. |
| `js/app.js` | State, UI, order book, Signal and Market tabs, palette, tooltips, alerts. |
| `tests/` | Unit tests for indicator math, verdict rules, news scoring, and the on-chain and Mr. P playbook data cores and reads. |

## Tests

```bash
node --test tests/indicators.test.js tests/verdict.test.js tests/instruments.test.js tests/onchain.test.js tests/profitcircle.test.js
```

## Quick Start

No build tools or dependencies required. Run `node scripts/dev.js` and open `http://127.0.0.1:4173`. Opening `Terminal-main.html` directly also works, but the News list needs the `/api/news` function.

## Running Locally

```bash
git clone https://github.com/TechTronixx/Pulse-Terminal.git
cd Pulse-Terminal
node scripts/dev.js
```

Then visit `http://127.0.0.1:4173`. The dev server serves the site and the local API functions. On Vercel, everything in `api/` deploys automatically as serverless functions.

## Disclaimer

- Market data comes from Binance's public endpoints; the only server code is the read-only news function.
- Does not place trades, hold funds, or access private accounts.
- Do not enter private keys or trading credentials anywhere in this app.
- You are responsible for complying with Binance's terms of service.
- Provided "AS IS", without warranty of any kind.

## License

MIT: see [LICENSE](./LICENSE).
