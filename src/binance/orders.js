import { request, calcFees } from './client.js';
import { getSymbolPrecision, getMarketMaxQty, getMarketRules } from './market.js';
import { MAX_STOP_RISK, RISK_PER_TRADE } from '../config/index.js';

export function floorQuantity(amount, rules) {
  if (!rules || !Number.isFinite(amount) || amount <= 0) return 0;
  const limit = Math.min(amount, rules.max);
  const units = Math.floor(limit / rules.step + 1e-9);
  const qty = Number((units * rules.step).toFixed(12));
  return qty >= rules.min && qty <= limit ? qty : 0;
}

export async function placeOrder(symbol, side, orderType, quantity, price = null, stopPrice = null) {
  const params = {
    symbol,
    side,
    type: orderType,
    quantity,
    reduceOnly: 'false',
    newOrderRespType: 'RESULT',
  };
  if (price) params.price = price;
  if (stopPrice) params.stopPrice = stopPrice;
  if (orderType === 'LIMIT') params.timeInForce = 'GTC';
  return request('POST', '/fapi/v1/order', params);
}

export async function marketClose(symbol, side, quantity) {
  quantity = floorQuantity(quantity, await getMarketRules(symbol));
  if (!quantity) return null;

  return request('POST', '/fapi/v1/order', {
    symbol,
    side,
    type: 'MARKET',
    quantity,
    reduceOnly: 'true',
    newOrderRespType: 'RESULT',
  });
}

export async function cancelOrder(symbol, orderId) {
  return request('DELETE', '/fapi/v1/order', { symbol, orderId });
}

export async function cancelAllOpen(symbol) {
  return request('DELETE', '/fapi/v1/allOpenOrders', { symbol });
}

export function sizeEntry(balance, price, stopPct, leverage, rules, allocation = RISK_PER_TRADE, stopRisk = MAX_STOP_RISK) {
  if (![balance, price, stopPct, leverage, allocation, stopRisk, rules?.notional]
    .every(value => Number.isFinite(value) && value > 0)) return 0;
  if (allocation > 1 || stopPct >= 100 || !Number.isInteger(leverage)) return 0;

  // Preserve the existing notional cap, even when leverage is high.
  const cap = balance * allocation;
  const lossPerDollar = stopPct / 100 + 2 * calcFees(1);
  const marginPerDollar = 1 / leverage + calcFees(1);
  const notional = Math.min(cap, balance * stopRisk / lossPerDollar, balance / marginPerDollar);
  const qty = floorQuantity(notional / price, rules);
  return qty * price >= rules.notional ? qty : 0;
}

export async function calcQuantityFromRisk(symbol, balance, price, stopPct, leverage = 20) {
  return sizeEntry(balance, price, stopPct, leverage, await getMarketRules(symbol));
}

export async function calcQuantityWithFees(symbol, balance, price, stopPct, leverage = 20) {
  const rules = await getMarketRules(symbol);
  const qty = sizeEntry(balance, price, stopPct, leverage, rules);
  const notional = qty * price;
  return { qty, notional, feePerTrade: 2 * calcFees(notional), minNotional: rules?.notional };
}

export async function calcQuantitySimple(symbol, usdtAmount, price) {
  const prec = await getSymbolPrecision(symbol);
  let qty = usdtAmount / price;
  const step = 10 ** (-prec);
  qty = Math.floor(qty / step) * step;
  qty = Math.round(qty * 10 ** prec) / 10 ** prec;
  const maxQty = await getMarketMaxQty(symbol);
  if (maxQty && qty > maxQty) {
    qty = Math.round(maxQty * 10 ** prec) / 10 ** prec;
  }
  return qty;
}

export async function closeAllPositions() {
  const { getPositions } = await import('./account.js');
  const { getAccount } = await import('./account.js');

  const positions = await getPositions();
  if (!positions) return [];

  const accBefore = await getAccount();
  let balanceBefore = 0;
  if (accBefore) {
    const usdt = accBefore.find(a => a.asset === 'USDT');
    if (usdt) balanceBefore = parseFloat(usdt.availableBalance || 0);
  }

  const results = [];
  let runningBalance = balanceBefore;

  for (const p of positions) {
    const amt = parseFloat(p.positionAmt || 0);
    if (amt === 0) continue;
    const sym = p.symbol;
    const entry = parseFloat(p.entryPrice);
    const side = amt > 0 ? 'SELL' : 'BUY';
    const result = await marketClose(sym, side, Math.abs(amt));

    if (result && result.orderId) {
      let avgFill = null;
      const fills = result.fills || [];
      if (fills.length) {
        try {
          avgFill = fills.reduce((s, f) => s + parseFloat(f.price || 0), 0) / fills.length;
        } catch {}
      }
      results.push({
        symbol: sym,
        side: amt > 0 ? 'LONG' : 'SHORT',
        entry,
        exit: avgFill,
        qty: Math.abs(amt),
        realized_pnl: null,
        order_id: result.orderId,
      });
    }

    await new Promise(r => setTimeout(r, 300));

    const accAfter = await getAccount();
    if (accAfter) {
      const usdt = accAfter.find(a => a.asset === 'USDT');
      if (usdt && results.length) {
        const balanceAfter = parseFloat(usdt.availableBalance || 0);
        results[results.length - 1].realized_pnl = balanceAfter - runningBalance;
        runningBalance = balanceAfter;
      }
    }
  }
  return results;
}