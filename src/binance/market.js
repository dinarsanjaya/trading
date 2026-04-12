import { request } from './client.js';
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
  lastTickerRequest = Date.now();
  
  const resp = await fetch(url);
  if (resp.status === 429) {
    console.log('[RATE LIMIT] 429 on ticker/klines — waiting 3s');
    await new Promise(r => setTimeout(r, 3000));
    return null;
  }
  return resp;
}

export async function fetchAllTickers() {
  const resp = await rateLimitedFetch(`${FUTURES_URL}/fapi/v1/ticker/24hr`);
  if (!resp?.ok) return {};
  try {
    const data = await resp.json();
    return Object.fromEntries(data.map(t => [t.symbol, t]));
  } catch {
    return {};
  }
}

export async function fetchKlines(symbol, limit = 100) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const url = `${FUTURES_URL}/fapi/v1/klines?symbol=${symbol}&interval=1m&limit=${limit}`;
      const resp = await rateLimitedFetch(url);
      if (!resp?.ok) throw new Error(`HTTP ${resp?.status || 'no response'}`);
      return await resp.json();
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

export async function getSymbolPrecision(symbol) {
  const now = Date.now();
  if (!exchangeInfoCache || now > exchangeInfoExpiry) {
    exchangeInfoCache = await request('GET', '/fapi/v1/exchangeInfo');
    exchangeInfoExpiry = now + 60_000;
  }
  if (!exchangeInfoCache) return 3;

  const sym = exchangeInfoCache.symbols?.find(s => s.symbol === symbol);
  if (!sym) return 3;

  const lotSize = sym.filters?.find(f => f.filterType === 'LOT_SIZE');
  if (!lotSize) return 3;

  const step = parseFloat(lotSize.stepSize);
  const dec = step > 0 ? String(step).split('.')[1]?.length || 0 : 0;
  return dec;
}

export async function getMarketMaxQty(symbol) {
  const now = Date.now();
  if (!exchangeInfoCache || now > exchangeInfoExpiry) {
    exchangeInfoCache = await request('GET', '/fapi/v1/exchangeInfo');
    exchangeInfoExpiry = now + 60_000;
  }
  if (!exchangeInfoCache) return null;

  const sym = exchangeInfoCache.symbols?.find(s => s.symbol === symbol);
  if (!sym) return null;

  const marketLotSize = sym.filters?.find(f => f.filterType === 'MARKET_LOT_SIZE');
  return marketLotSize ? parseFloat(marketLotSize.maxQty) : null;
}

export async function getCurrentPrice(symbol) {
  try {
    const url = `${FUTURES_URL}/fapi/v1/ticker/price?symbol=${symbol}`;
    const resp = await rateLimitedFetch(url);
    if (resp?.ok) {
      const data = await resp.json();
      return parseFloat(data.price);
    }
  } catch {}
  return null;
}