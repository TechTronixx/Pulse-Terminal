// js/instruments.js -- every market the terminal can show, grouped Crypto / Stocks / Commodities.
// Crypto trades on Binance spot. Stocks, ETFs and commodities are Binance USD-M "TradFi"
// perpetuals: contracts that track the underlying and trade 24/7.
// Browser global `PulseInstruments`, Node `require("./js/instruments.js")`.
(function (global) {
  "use strict";

  const GROUPS = [
    { id: "crypto", name: "Crypto" },
    { id: "stocks", name: "Stocks" },
    { id: "commodities", name: "Commodities" },
  ];

  // cg = CoinGecko id (fundamentals), news = news feed key for /api/news, mono = icon monogram
  const LIST = [
    // ---- crypto (spot) ----
    { id: "BTC", name: "Bitcoin", group: "crypto", cg: "bitcoin" },
    { id: "ETH", name: "Ethereum", group: "crypto", cg: "ethereum" },
    { id: "SOL", name: "Solana", group: "crypto", cg: "solana" },
    { id: "BNB", name: "BNB", group: "crypto", cg: "binancecoin" },
    { id: "XRP", name: "XRP", group: "crypto", cg: "ripple" },
    { id: "DOGE", name: "Dogecoin", group: "crypto", cg: "dogecoin" },
    { id: "ADA", name: "Cardano", group: "crypto", cg: "cardano" },
    { id: "LINK", name: "Chainlink", group: "crypto", cg: "chainlink" },
    { id: "HYPE", name: "Hyperliquid", group: "crypto", cg: "hyperliquid", mono: "H", color: "#4fd1b8" },
    { id: "SUI", name: "Sui", group: "crypto", cg: "sui" },
    { id: "AVAX", name: "Avalanche", group: "crypto", cg: "avalanche-2" },
    { id: "LTC", name: "Litecoin", group: "crypto", cg: "litecoin" },
    { id: "TRX", name: "TRON", group: "crypto", cg: "tron" },
    { id: "PEPE", name: "Pepe", group: "crypto", cg: "pepe" },
    { id: "ZEC", name: "Zcash", group: "crypto", cg: "zcash" },
    { id: "NEAR", name: "NEAR Protocol", group: "crypto", cg: "near", mono: "N", color: "#00ec97" },
    { id: "BCH", name: "Bitcoin Cash", group: "crypto", cg: "bitcoin-cash" },
    { id: "XLM", name: "Stellar", group: "crypto", cg: "stellar" },
    { id: "UNI", name: "Uniswap", group: "crypto", cg: "uniswap" },
    { id: "HBAR", name: "Hedera", group: "crypto", cg: "hedera-hashgraph", mono: "H", color: "#8259ef" },
    { id: "SHIB", name: "Shiba Inu", group: "crypto", cg: "shiba-inu", mono: "SH", color: "#e42d04" },
    { id: "TAO", name: "Bittensor", group: "crypto", cg: "bittensor", mono: "τ", color: "#9aa0a6" },
    { id: "QNT", name: "Quant", group: "crypto", cg: "quant-network" },
    { id: "AAVE", name: "Aave", group: "crypto", cg: "aave" },
    { id: "ENA", name: "Ethena", group: "crypto", cg: "ethena", mono: "E", color: "#7a7a85" },
    { id: "ONDO", name: "Ondo", group: "crypto", cg: "ondo-finance", mono: "O", color: "#5b7bd5" },
    { id: "DOT", name: "Polkadot", group: "crypto", cg: "polkadot" },
    { id: "ICP", name: "Internet Computer", group: "crypto", cg: "internet-computer" },
    { id: "ALGO", name: "Algorand", group: "crypto", cg: "algorand" },
    { id: "WLD", name: "Worldcoin", group: "crypto", cg: "worldcoin-wld", mono: "W", color: "#9aa0a6" },
    { id: "ETC", name: "Ethereum Classic", group: "crypto", cg: "ethereum-classic" },
    { id: "ARB", name: "Arbitrum", group: "crypto", cg: "arbitrum", mono: "A", color: "#28a0f0" },
    { id: "JUP", name: "Jupiter", group: "crypto", cg: "jupiter-exchange-solana", mono: "J", color: "#c7f284" },
    { id: "POL", name: "Polygon", group: "crypto", cg: "polygon-ecosystem-token" },
    { id: "RENDER", name: "Render", group: "crypto", cg: "render-token", mono: "R", color: "#e2231a" },
    { id: "INJ", name: "Injective", group: "crypto", cg: "injective-protocol", mono: "INJ", color: "#0082fa" },
    { id: "ATOM", name: "Cosmos", group: "crypto", cg: "cosmos" },
    { id: "STX", name: "Stacks", group: "crypto", cg: "blockstack" },
    { id: "FIL", name: "Filecoin", group: "crypto", cg: "filecoin" },
    { id: "DASH", name: "Dash", group: "crypto", cg: "dash" },
    { id: "APT", name: "Aptos", group: "crypto", cg: "aptos", mono: "A", color: "#06d6a0" },
    { id: "TIA", name: "Celestia", group: "crypto", cg: "celestia", mono: "T", color: "#7b2bf9" },
    { id: "FET", name: "Fetch.ai", group: "crypto", cg: "fetch-ai", mono: "F", color: "#1f5af6" },
    { id: "CRV", name: "Curve", group: "crypto", cg: "curve-dao-token" },
    { id: "SEI", name: "Sei", group: "crypto", cg: "sei-network", mono: "S", color: "#9e1f19" },
    { id: "PENDLE", name: "Pendle", group: "crypto", cg: "pendle", mono: "P", color: "#1bdbc2" },
    { id: "LDO", name: "Lido DAO", group: "crypto", cg: "lido-dao", mono: "L", color: "#00a3ff" },
    { id: "OP", name: "Optimism", group: "crypto", cg: "optimism", mono: "OP", color: "#ff0420" },
    { id: "WIF", name: "dogwifhat", group: "crypto", cg: "dogwifcoin", mono: "W", color: "#c9a57a" },
    { id: "VET", name: "VeChain", group: "crypto", cg: "vechain" },
    { id: "XTZ", name: "Tezos", group: "crypto", cg: "tezos" },
    { id: "SKY", name: "Sky (ex-Maker)", group: "crypto", cg: "sky", mono: "SK", color: "#222222" },
    { id: "NEO", name: "NEO", group: "crypto", cg: "neo" },
    { id: "IOTA", name: "IOTA", group: "crypto", cg: "iota" },
    { id: "GALA", name: "Gala", group: "crypto", cg: "gala" },
    { id: "SAND", name: "The Sandbox", group: "crypto", cg: "the-sandbox" },
    { id: "MANA", name: "Decentraland", group: "crypto", cg: "decentraland" },
    { id: "AXS", name: "Axie Infinity", group: "crypto", cg: "axie-infinity" },
    { id: "APE", name: "ApeCoin", group: "crypto", cg: "apecoin", mono: "A", color: "#0054be" },
    { id: "GRT", name: "The Graph", group: "crypto", cg: "the-graph" },
    { id: "RUNE", name: "THORChain", group: "crypto", cg: "thorchain" },
    { id: "FLOW", name: "Flow", group: "crypto", cg: "flow" },
    { id: "DYDX", name: "dYdX", group: "crypto", cg: "dydx-chain" },
    { id: "COMP", name: "Compound", group: "crypto", cg: "compound-governance-token" },
    { id: "SNX", name: "Synthetix", group: "crypto", cg: "synthetix-network-token" },
    { id: "EGLD", name: "MultiversX", group: "crypto", cg: "elrond-erd-2", mono: "E", color: "#e6b32e" },
    { id: "ROSE", name: "Oasis", group: "crypto", cg: "oasis-network" },
    // ---- stocks and index ETFs (perp) ----
    { id: "SPY", name: "S&P 500 ETF", group: "stocks", mono: "SPY", color: "#5b7bd5", kind: "ETF" },
    { id: "QQQ", name: "Nasdaq 100 ETF", group: "stocks", mono: "QQQ", color: "#2a9d8f", kind: "ETF" },
    { id: "NVDA", name: "NVIDIA", group: "stocks", mono: "NV", color: "#76b900" },
    { id: "TSLA", name: "Tesla", group: "stocks", mono: "T", color: "#e31937" },
    { id: "AAPL", name: "Apple", group: "stocks", mono: "A", color: "#9aa0a6" },
    { id: "MSFT", name: "Microsoft", group: "stocks", mono: "MS", color: "#00a4ef" },
    { id: "AMZN", name: "Amazon", group: "stocks", mono: "a", color: "#ff9900" },
    { id: "GOOGL", name: "Alphabet", group: "stocks", mono: "G", color: "#4285f4" },
    { id: "META", name: "Meta", group: "stocks", mono: "M", color: "#0866ff" },
    { id: "AMD", name: "AMD", group: "stocks", mono: "AMD", color: "#ed1c24" },
    { id: "MSTR", name: "Strategy", group: "stocks", mono: "MS", color: "#f7931a" },
    { id: "COIN", name: "Coinbase", group: "stocks", mono: "C", color: "#0052ff" },
    // ---- commodities (perp) ----
    { id: "XAU", name: "Gold", group: "commodities", mono: "Au", color: "#d4a72c", news: "GC=F" },
    { id: "XAG", name: "Silver", group: "commodities", mono: "Ag", color: "#b8bcc2", news: "SI=F" },
    { id: "CL", name: "WTI Crude Oil", group: "commodities", mono: "WTI", color: "#3d3d3d", news: "CL=F" },
    { id: "BZ", name: "Brent Crude Oil", group: "commodities", mono: "BR", color: "#5a4632", news: "BZ=F" },
    { id: "NATGAS", name: "Natural Gas", group: "commodities", mono: "NG", color: "#3b82f6", news: "NG=F" },
    { id: "COPPER", name: "Copper", group: "commodities", mono: "Cu", color: "#b87333", news: "HG=F" },
    { id: "XPT", name: "Platinum", group: "commodities", mono: "Pt", color: "#8e9aa6", news: "PL=F" },
  ];

  for (const it of LIST) {
    it.symbol = `${it.id}USDT`;
    it.venue = it.group === "crypto" ? "spot" : "perp";
    it.icon = it.mono ? `icons/markets/${it.id.toLowerCase()}.svg` : `icons/coins/${it.id.toLowerCase()}.svg`;
    it.label = it.venue === "spot" ? `${it.id}-USDT` : it.id;
    if (!it.news) it.news = it.group === "stocks" ? it.id : null;
    if (!it.kind) it.kind = it.group === "stocks" ? "Stock" : it.group === "commodities" ? "Commodity" : "Crypto";
  }

  const BY_ID = Object.fromEntries(LIST.map((i) => [i.id, i]));
  const get = (id) => BY_ID[id] || null;
  const inGroup = (g) => LIST.filter((i) => i.group === g);

  const api = { GROUPS, LIST, get, inGroup };
  global.PulseInstruments = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
