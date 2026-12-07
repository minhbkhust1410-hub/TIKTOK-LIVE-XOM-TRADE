// Live market candle & Bid/Ask quote provider (no TradingView dependency).

export const SYMBOL_META = Object.freeze({
  'OANDA:XAUUSD': { code: 'XAUUSD', label: 'Vàng (XAU/USD)', decimals: 2, yahoo: 'GC=F', swissquote: 'XAU/USD', okx: 'XAUT-USDT', binance: 'PAXGUSDT' },
  'FX:EURUSD': { code: 'EURUSD', label: 'EUR/USD', decimals: 5, yahoo: 'EURUSD=X', swissquote: 'EUR/USD', binance: 'EURUSDT' },
  'FX:GBPUSD': { code: 'GBPUSD', label: 'GBP/USD', decimals: 5, yahoo: 'GBPUSD=X', swissquote: 'GBP/USD' },
  'FX:USDJPY': { code: 'USDJPY', label: 'USD/JPY', decimals: 3, yahoo: 'USDJPY=X', swissquote: 'USD/JPY' }
});

const TF_SECONDS = {
  '1': 60,
  '5': 300,
  '15': 900,
  '60': 3600,
  '240': 14400,
  D: 86400
};

const OKX_BAR = { '1': '1m', '5': '5m', '15': '15m', '60': '1H', '240': '4H', D: '1D' };
const BINANCE_INTERVAL = { '1': '1m', '5': '5m', '15': '15m', '60': '1h', '240': '4h', D: '1d' };
const YAHOO_PARAMS = {
  '1': { interval: '1m', range: '1d' },
  '5': { interval: '5m', range: '1d' },
  '15': { interval: '15m', range: '5d' },
  '60': { interval: '60m', range: '5d' },
  '240': { interval: '60m', range: '1mo', aggregateSec: 14400 },
  D: { interval: '1d', range: '6mo' }
};

async function fetchJson(url, timeoutMs = 5500) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'XomTrade-Live/1.0' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function aggregateCandles(candles, bucketSec) {
  const buckets = new Map();
  for (const c of candles) {
    const bucketTime = Math.floor(c.time / bucketSec) * bucketSec;
    const prev = buckets.get(bucketTime);
    if (!prev) {
      buckets.set(bucketTime, { ...c, time: bucketTime });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume || 0;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

async function fetchOkxCandles(instId, tf, limit = 100) {
  const bar = OKX_BAR[tf] || '15m';
  const [candlesJson, tickerJson] = await Promise.all([
    fetchJson(`https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${bar}&limit=${limit}`),
    fetchJson(`https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`).catch(() => null)
  ]);
  const rows = Array.isArray(candlesJson?.data) ? candlesJson.data : [];
  const candles = rows
    .map(r => ({
      time: Math.floor(Number(r[0]) / 1000),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5] || 0)
    }))
    .filter(c => Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.close))
    .reverse();

  const tk = tickerJson?.data?.[0];
  const last = candles.at(-1);
  const bid = Number(tk?.bidPx || last?.close || 0);
  const ask = Number(tk?.askPx || bid || 0);
  const open24h = Number(tk?.open24h || candles[0]?.open || bid);
  return {
    candles,
    bid: Number.isFinite(bid) && bid > 0 ? bid : null,
    ask: Number.isFinite(ask) && ask > 0 ? ask : null,
    openRef: Number.isFinite(open24h) && open24h > 0 ? open24h : null,
    source: `OKX ${instId}`
  };
}

async function fetchBinanceCandles(symbol, tf, limit = 100) {
  const interval = BINANCE_INTERVAL[tf] || '15m';
  const [rows, book] = await Promise.all([
    fetchJson(`https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`),
    fetchJson(`https://api.binance.com/api/v3/ticker/bookTicker?symbol=${encodeURIComponent(symbol)}`).catch(() => null)
  ]);
  if (!Array.isArray(rows)) return null;
  const candles = rows
    .map(r => ({
      time: Math.floor(Number(r[0]) / 1000),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5] || 0)
    }))
    .filter(c => Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.close));

  const last = candles.at(-1);
  const bid = Number(book?.bidPrice || last?.close || 0);
  const ask = Number(book?.askPrice || bid || 0);
  return {
    candles,
    bid: Number.isFinite(bid) && bid > 0 ? bid : null,
    ask: Number.isFinite(ask) && ask > 0 ? ask : null,
    openRef: candles[0]?.open ?? null,
    source: `Binance ${symbol}`
  };
}

async function fetchSwissquoteBbo(instrument) {
  const json = await fetchJson(`https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${instrument}`, 4000);
  const entry = Array.isArray(json) ? json[0] : null;
  const priceRow = entry?.spreadProfilePrices?.find(p => p.spreadProfile === 'premium') || entry?.spreadProfilePrices?.[0];
  const bid = Number(priceRow?.bid);
  const ask = Number(priceRow?.ask);
  if (!Number.isFinite(bid) || bid <= 0) return null;
  return {
    bid,
    ask: Number.isFinite(ask) && ask >= bid ? ask : bid,
    ts: Number(entry?.ts || Date.now())
  };
}

async function fetchYahooCandles(yahooSymbol, tf, limit = 100) {
  const cfg = YAHOO_PARAMS[tf] || YAHOO_PARAMS['15'];
  const json = await fetchJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${cfg.interval}&range=${cfg.range}`);
  const result = json?.chart?.result?.[0];
  const timestamps = result?.timestamp || [];
  const quote = result?.indicators?.quote?.[0] || {};
  let candles = [];
  for (let i = 0; i < timestamps.length; i++) {
    const o = Number(quote.open?.[i]);
    const h = Number(quote.high?.[i]);
    const l = Number(quote.low?.[i]);
    const c = Number(quote.close?.[i]);
    const v = Number(quote.volume?.[i] || 0);
    if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
    candles.push({ time: Number(timestamps[i]), open: o, high: h, low: l, close: c, volume: Number.isFinite(v) ? v : 0 });
  }
  if (cfg.aggregateSec) candles = aggregateCandles(candles, cfg.aggregateSec);
  const trimmed = candles.slice(-limit);
  const metaPrice = Number(result?.meta?.regularMarketPrice);
  const prevClose = Number(result?.meta?.chartPreviousClose || trimmed[0]?.open);
  return {
    candles: trimmed,
    bid: Number.isFinite(metaPrice) && metaPrice > 0 ? metaPrice : trimmed.at(-1)?.close || null,
    ask: Number.isFinite(metaPrice) && metaPrice > 0 ? metaPrice : trimmed.at(-1)?.close || null,
    openRef: Number.isFinite(prevClose) && prevClose > 0 ? prevClose : trimmed[0]?.open || null,
    source: `Yahoo ${yahooSymbol}`
  };
}

function mergeLiveTickIntoCandles(candles, bid, tf) {
  if (!candles.length || !Number.isFinite(bid) || bid <= 0) return candles;
  const out = candles.map(c => ({ ...c }));
  const last = out[out.length - 1];
  // Only fold tick into last candle if price is coherent (prevents cross-venue outlier spikes)
  if (Math.abs(bid - last.close) / Math.max(last.close, 1e-6) > 0.05) return out;
  const tfSec = TF_SECONDS[tf] || 900;
  const nowSec = Math.floor(Date.now() / 1000);
  const bucketTime = Math.floor(nowSec / tfSec) * tfSec;
  if (bucketTime > last.time && nowSec - last.time < tfSec * 4) {
    out.push({ time: bucketTime, open: last.close, high: Math.max(last.close, bid), low: Math.min(last.close, bid), close: bid, volume: 0 });
  } else {
    last.close = bid;
    if (bid > last.high) last.high = bid;
    if (bid < last.low) last.low = bid;
  }
  return out.slice(-100);
}

/**
 * Cached keyless market data service providing OHLC candles and Bid/Ask quotes for MT5-style rendering.
 */
export class MarketDataService {
  constructor() {
    this.cache = new Map();
    this.goldSpot = {
      status: 'loading',
      symbol: 'XAU/USD',
      price: null,
      bid: null,
      ask: null,
      change: null,
      changePercent: null,
      asOf: null,
      source: 'OKX / Swissquote Spot',
      fetchedAt: null,
      error: null
    };
  }

  async getCandles(symbol = 'OANDA:XAUUSD', tf = '15') {
    const meta = SYMBOL_META[symbol] || SYMBOL_META['OANDA:XAUUSD'];
    const normalizedSymbol = SYMBOL_META[symbol] ? symbol : 'OANDA:XAUUSD';
    const normalizedTf = TF_SECONDS[String(tf)] ? String(tf) : '15';
    const key = `${normalizedSymbol}:${normalizedTf}`;
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.fetchedAt < 2500) {
      return cached.data;
    }

    let feed = null;
    if (meta.okx) {
      try { feed = await fetchOkxCandles(meta.okx, normalizedTf, 100); } catch {}
    }
    if ((!feed || !feed.candles.length) && meta.binance) {
      try { feed = await fetchBinanceCandles(meta.binance, normalizedTf, 100); } catch {}
    }
    if (!feed || !feed.candles.length) {
      try {
        feed = await fetchYahooCandles(meta.yahoo, normalizedTf, 100);
        if (meta.swissquote) {
          const sq = await fetchSwissquoteBbo(meta.swissquote).catch(() => null);
          if (sq) {
            feed.bid = sq.bid;
            feed.ask = sq.ask;
            feed.source = `${feed.source} + Swissquote BBO`;
          }
        }
      } catch {}
    }

    if ((!feed || !feed.candles.length) && cached?.data) {
      return { ...cached.data, stale: true };
    }
    if (!feed || !feed.candles.length) {
      throw new Error(`Chưa lấy được nến cho ${meta.code}`);
    }

    const candles = mergeLiveTickIntoCandles(feed.candles, feed.bid, normalizedTf);
    const last = candles.at(-1);
    const bid = Number((feed.bid ?? last.close).toFixed(meta.decimals));
    const ask = Number((feed.ask ?? bid).toFixed(meta.decimals));
    const spread = Math.max(0, Number((ask - bid).toFixed(meta.decimals)));
    const refOpen = feed.openRef || candles[0]?.open || bid;
    const change = Number((bid - refOpen).toFixed(meta.decimals));
    const changePercent = refOpen ? Number(((change / refOpen) * 100).toFixed(3)) : 0;

    const payload = {
      symbol: normalizedSymbol,
      code: meta.code,
      label: meta.label,
      timeframe: normalizedTf,
      decimals: meta.decimals,
      candles,
      bid,
      ask,
      spread,
      change,
      changePercent,
      source: feed.source,
      asOf: new Date().toISOString(),
      stale: false
    };
    this.cache.set(key, { fetchedAt: Date.now(), data: payload });
    return payload;
  }

  async refreshGoldSpot() {
    try {
      const [sq, okx] = await Promise.all([
        fetchSwissquoteBbo('XAU/USD').catch(() => null),
        fetchOkxCandles('XAUT-USDT', '15', 24).catch(() => null)
      ]);
      const sqFresh = sq && Date.now() - sq.ts < 20 * 60 * 1000;
      const chosen = sqFresh
        ? { price: sq.bid, bid: sq.bid, ask: sq.ask, openRef: okx?.openRef || sq.bid, source: 'Swissquote XAU/USD' }
        : okx?.bid
          ? { price: okx.bid, bid: okx.bid, ask: okx.ask, openRef: okx.openRef || okx.bid, source: 'OKX XAUT-USDT (24/7)' }
          : null;
      if (!chosen) throw new Error('Không lấy được giá XAU/USD');
      const change = Number((chosen.price - chosen.openRef).toFixed(2));
      const changePercent = chosen.openRef ? Number(((change / chosen.openRef) * 100).toFixed(3)) : 0;
      this.goldSpot = {
        status: 'fresh',
        symbol: 'XAU/USD',
        price: +chosen.price.toFixed(2),
        bid: +chosen.bid.toFixed(2),
        ask: +chosen.ask.toFixed(2),
        change,
        changePercent,
        asOf: new Date().toISOString(),
        source: chosen.source,
        fetchedAt: Date.now(),
        error: null
      };
    } catch (error) {
      this.goldSpot = {
        ...this.goldSpot,
        status: this.goldSpot.price ? 'stale' : 'unavailable',
        error: error.message,
        fetchedAt: Date.now()
      };
    }
    return this.goldSpot;
  }
}
