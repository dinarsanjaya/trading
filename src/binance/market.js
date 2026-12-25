import { FUTURES_URL } from '../config/index.js';

let exchangeInfoCache = null;
let exchangeInfoExpiry = 0;
let lastTickerRequest = 0;
const TICKER_DELAY_MS = 100;

async function rateLimitedFetch(url) {
  const now = Date.now();
  const elapsed = now - lastTickerRequest;
  if (elapsed < TICKER_DELAY_MS) {
    await new Promise(r => setTimeout(r, TICKER_DELAY_MS - elapsed));
  }
  const requestedAt = Date.now();
  lastTickerRequest = requestedAt;
  
  const resp = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (resp.status === 429) {
    console.log('[RATE LIMIT] 429 on ticker/klines — waiting 3s');
    await new Promise(r => setTimeout(r, 3000));
    return { resp: null, requestedAt };
  }
  return { resp, requestedAt };
}

export async function fetchAllTickers(fallback = {}) {
  const { resp } = await rateLimitedFetch(`${FUTURES_URL}/fapi/v1/ticker/24hr`);
  if (!resp?.ok) return fallback;
  try {
    const data = await resp.json();
    return Object.fromEntries(data.map(t => [t.symbol, t]));
  } catch {
    return fallback;
  }
}

export function closedCandles(rows, limit, now = Date.now()) {
  if (!Array.isArray(rows)) return null;
  const closed = rows.filter(k => Array.isArray(k) && Number(k[6]) < now).slice(-limit);
  if (closed.length < limit || now - Number(closed.at(-1)[6]) > 90000) return null;
  for (const [index, k] of closed.entries()) {
    if (index && Number(k[6]) - Number(closed[index - 1][6]) !== 60000) return null;
    if (!k.slice(1, 5).every(value => Number.isFinite(Number(value)) && Number(value) > 0)) return null;
    if (!Number.isFinite(Number(k[5])) || Number(k[5]) < 0) return null;
  }
  return closed;
}

export async function fetchKlines(symbol, limit = 100) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // A response can arrive after a candle closes even if its snapshot is
      // from before the close. Request room to discard a rollover candle.
      const url = `${FUTURES_URL}/fapi/v1/klines?symbol=${symbol}&interval=1m&limit=${limit + 2}`;
      const { resp, requestedAt } = await rateLimitedFetch(url);
      if (!resp?.ok) throw new Error(`HTTP ${resp?.status || 'no response'}`);
      return closedCandles(await resp.json(), limit, requestedAt);
    } catch {
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 1000));
        continue;
      }
      return null;
    }
  }
  return null;
}

export async function getMarketRules(symbol) {
  if (!exchangeInfoCache || Date.now() >= exchangeInfoExpiry) {
    const { resp: response } = await rateLimitedFetch(`${FUTURES_URL}/fapi/v1/exchangeInfo`);
    if (!response?.ok) return null;
    const info = await response.json();
    if (!Array.isArray(info.symbols)) return null;
    exchangeInfoCache = info;
    exchangeInfoExpiry = Date.now() + 60_000;
  }
  const info = exchangeInfoCache.symbols.find(s => s.symbol === symbol);
  const filters = info?.filters;
  if (!Array.isArray(filters)) return null;
  const lot = filters.find(f => f.filterType === 'LOT_SIZE');
  const market = filters.find(f => f.filterType === 'MARKET_LOT_SIZE') ?? lot;
  if (!lot) return null;
  const step = Math.max(Number(lot.stepSize), Number(market.stepSize));
  const min = Math.max(Number(lot.minQty), Number(market.minQty));
  const max = Math.min(Number(lot.maxQty), Number(market.maxQty));
  const notional = Number(filters.find(f => f.filterType === 'MIN_NOTIONAL')?.notional);
  if (![step, min, max].every(Number.isFinite) || step <= 0 || min < 0 || max < min) return null;
  return { step, min, max, notional };
}

export async function getSymbolPrecision(symbol) {
  const rules = await getMarketRules(symbol);
  return rules ? rules.step.toFixed(12).replace(/0+$/, '').split('.')[1].length : 3;
}

export async function getMarketMaxQty(symbol) {
  return (await getMarketRules(symbol))?.max ?? null;
}

export async function getCurrentPrice(symbol) {
  try {
    const url = `${FUTURES_URL}/fapi/v1/ticker/price?symbol=${symbol}`;
    const { resp } = await rateLimitedFetch(url);
    if (resp?.ok) {
      const data = await resp.json();
      return parseFloat(data.price);
    }
  } catch {}
  return null;
}