import crypto from 'crypto';
import { BINANCE_API_KEY, BINANCE_API_SECRET, FUTURES_URL, RISK_PER_TRADE } from '../config/index.js';

const TAKER_FEE = 0.0005;
const MAKER_FEE = 0.0002;
const ROUND_TRIP_FEE = TAKER_FEE * 2;
const MIN_NOTIONAL = 5;

let timeOffset = null;
let lastRequestTime = 0;
let consecutive429 = 0;
const REQUEST_DELAY_MS = 50;
const RATE_LIMIT_PAUSE_MS = 6000;

export async function syncTime() {
  if (timeOffset !== null) return timeOffset;
  try {
    const resp = await fetch(`${FUTURES_URL}/fapi/v1/time`);
    const data = await resp.json();
    const serverTime = data.serverTime;
    const localTime = Date.now();
    timeOffset = serverTime - localTime;
    return timeOffset;
  } catch {
    timeOffset = 0;
    return 0;
  }
}

export function sign(queryString) {
  return crypto
    .createHmac('sha256', BINANCE_API_SECRET)
    .update(queryString)
    .digest('hex');
}

export function calcFees(notional, isTaker = true) {
  const feeRate = isTaker ? TAKER_FEE : MAKER_FEE;
  return notional * feeRate;
}

export function netProfitAfterFees(grossProfit, notional) {
  const totalFees = notional * ROUND_TRIP_FEE;
  return grossProfit - totalFees;
}

export function effectiveRiskAmount(balanceUsdt, lev, slPct) {
  return balanceUsdt * RISK_PER_TRADE;
}

async function enforceDelay() {
  const now = Date.now();
  const elapsed = now - lastRequestTime;
  if (elapsed < REQUEST_DELAY_MS) {
    await new Promise(r => setTimeout(r, REQUEST_DELAY_MS - elapsed));
  }
  lastRequestTime = Date.now();
}

export async function request(method, path, params = {}, retries = 3) {
  // A timeout can mean Binance accepted the order but the response was lost.
  if (method === 'POST' && path === '/fapi/v1/order') retries = 1;
  const timestamp = Date.now() + await syncTime();
  const fullParams = {
    ...params,
    timestamp,
    recvWindow: 60000,
  };
  const queryString = Object.entries(fullParams)
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const signature = sign(queryString);
  const url = `${FUTURES_URL}${path}?${queryString}&signature=${signature}`;

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      await enforceDelay();

      const resp = await fetch(url, {
        method,
        signal: AbortSignal.timeout(10000),
        headers: { 'X-MBX-APIKEY': BINANCE_API_KEY },
      });
      if (resp.status === 412) continue;
      const text = await resp.text();

      if (resp.status === 429) {
        consecutive429++;
        console.log(`[RATE LIMIT] 429 received (${consecutive429}x) — pausing ${RATE_LIMIT_PAUSE_MS}ms`);
        await new Promise(r => setTimeout(r, RATE_LIMIT_PAUSE_MS));
        if (consecutive429 >= 3) {
          console.log('[RATE LIMIT] Multiple 429s — reducing request frequency');
          await new Promise(r => setTimeout(r, RATE_LIMIT_PAUSE_MS * 2));
        }
        continue;
      }

      consecutive429 = 0;

      if (resp.status !== 200) {
        const code = extractCode(text);
        if (['-1022', '-2015', '-4028', '-4164', '-2027', '-4411'].includes(code)) {
          return { error: true, status: resp.status, code, msg: text.slice(0, 200) };
        }
        console.log(`[BINANCE ERROR] ${method} ${path} → ${resp.status} ${text.slice(0, 200)}`);
        return null;
      }
      return text ? JSON.parse(text) : {};
    } catch (e) {
      if (attempt < retries - 1) {
        await new Promise(r => setTimeout(r, 2000));
        continue;
      }
      return null;
    }
  }
  return null;
}

function extractCode(text) {
  try {
    const j = JSON.parse(text);
    return String(j.code || 'UNKNOWN');
  } catch {
    return 'PARSE_ERROR';
  }
}

export async function setLeverageWithRetry(symbol, leverage) {
  return request('POST', '/fapi/v1/leverage', { symbol, leverage });
}
