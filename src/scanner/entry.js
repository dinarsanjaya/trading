import { LEVERAGE, MAX_DRAWDOWN_PCT, MAX_POSITIONS } from '../config/index.js';
import { startPlan } from './exit-state.js';
import { isAutopilotPaused } from '../state/index.js';
import { getAccount, getPositions, calcQuantityFromRisk, setLeverage, placeOrder } from '../binance/index.js';

export function entryBalance(account, positions, symbol) {
  if (isAutopilotPaused() || !Array.isArray(account) || !Array.isArray(positions)) return 0;
  if (!Number.isInteger(MAX_POSITIONS) || MAX_POSITIONS <= 0) return 0;
  const usdt = account.find(asset => asset.asset === 'USDT');
  const balance = Number(usdt?.availableBalance);
  const wallet = Number(usdt?.balance);
  if (![balance, wallet].every(value => Number.isFinite(value) && value > 0)) return 0;

  let pnl = 0;
  let count = 0;
  for (const position of positions) {
    const amount = Number(position?.positionAmt);
    if (!position?.symbol || !position.positionAmt?.toString().trim() || !Number.isFinite(amount)) return 0;
    if (amount === 0) continue;
    count++;
    if (position.symbol === symbol || count >= MAX_POSITIONS) return 0;
    if (!position.unRealizedProfit?.toString().trim()) return 0;
    pnl += Number(position.unRealizedProfit);
  }
  if (!Number.isFinite(pnl) || pnl / wallet * 100 <= MAX_DRAWDOWN_PCT) return 0;
  return balance;
}

const agreementRequired = new Set();

function skipTradFi(symbol, response) {
  if (response?.status !== 400 || response.code !== '-4411') return false;
  agreementRequired.add(symbol);
  console.warn(`[ENTRY SKIP] ${symbol}: Binance -4411 requires the TradFi-Perps agreement. Skipping until restart.`);
  return true;
}

export async function executeEntry(signal) {
  const { symbol, price, sl_pct, tp1_pct, tp2_pct } = signal;
  if (agreementRequired.has(symbol)) return null;
  if (![price, sl_pct, tp1_pct, tp2_pct].every(n => Number.isFinite(n) && n > 0)
      || tp2_pct <= tp1_pct || !['LONG', 'SHORT'].includes(signal.signal)) return null;
  const balance = entryBalance(await getAccount(), await getPositions(), symbol);
  if (!balance) return null;
  const qty = await calcQuantityFromRisk(symbol, balance, price, sl_pct, LEVERAGE);
  if (!qty) return null;
  const result = await setLeverage(symbol, LEVERAGE);
  if (skipTradFi(symbol, result)) return null;
  if (Number(result?.leverage) !== LEVERAGE) return null;
  const side = signal.signal === 'LONG' ? 'BUY' : 'SELL';
  const order = await placeOrder(symbol, side, 'MARKET', qty);
  if (skipTradFi(symbol, order)) return null;
  if (!order?.orderId || order.status !== 'FILLED') {
    throw new Error(`${symbol}: Fill unconfirmed, stopping entries until next scan`);
  }
  const avgPrice = Number(order.avgPrice) || price;
  startPlan(symbol, avgPrice, signal.signal, sl_pct, tp1_pct, tp2_pct);
  return { qty: Number(order.executedQty) || qty, avgPrice };
}
