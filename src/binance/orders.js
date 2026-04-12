import { request, setLeverageWithRetry, calcFees, netProfitAfterFees, effectiveRiskAmount } from './client.js';
import { getSymbolPrecision, getMarketMaxQty, getCurrentPrice } from './market.js';
import { RISK_PER_TRADE } from '../config/index.js';

const MIN_NOTIONAL = 5;
const TAKER_FEE_RATE = 0.0004;

export async function placeOrder(symbol, side, orderType, quantity, price = null, stopPrice = null) {
  const params = {
    symbol,
    side,
    type: orderType,
    quantity,
    reduceOnly: 'false',
  };
  if (price) params.price = price;
  if (stopPrice) params.stopPrice = stopPrice;
  if (orderType === 'LIMIT') params.timeInForce = 'GTC';
  return request('POST', '/fapi/v1/order', params);
}

export async function marketClose(symbol, side, quantity) {
  const prec = await getSymbolPrecision(symbol);
  const step = prec > 0 ? 10 ** (-prec) : 1;
  quantity = Math.round(Math.round(quantity / step) * step);
  if (quantity <= 0) quantity = step;

  return request('POST', '/fapi/v1/order', {
    symbol,
    side,
    type: 'MARKET',
    quantity,
    reduceOnly: 'true',
  });
}

export async function cancelOrder(symbol, orderId) {
  return request('DELETE', '/fapi/v1/order', { symbol, orderId });
}

export async function cancelAllOpen(symbol) {
  return request('DELETE', '/fapi/v1/allOpenOrders', { symbol });
}

export async function calcQuantityFromRisk(symbol, balanceUsdt, entryPrice, slPct, lev = 20) {
  const prec = await getSymbolPrecision(symbol);
  const riskAmount = balanceUsdt * RISK_PER_TRADE;
  let qty = riskAmount / entryPrice;
  const step = 10 ** (-prec);
  qty = Math.floor(qty / step) * step;
  qty = Math.round(qty * 10 ** prec) / 10 ** prec;

  const maxQty = await getMarketMaxQty(symbol);
  if (maxQty && qty > maxQty) {
    qty = Math.round(maxQty * 10 ** prec) / 10 ** prec;
  }

  const notional = qty * entryPrice;
  if (notional < MIN_NOTIONAL) {
    const minQty = Math.ceil(MIN_NOTIONAL / entryPrice / step) * step;
    qty = Math.round(minQty * 10 ** prec) / 10 ** prec;
  }

  return qty;
}

export async function calcQuantityWithFees(symbol, balanceUsdt, entryPrice, slPct, lev = 20) {
  const prec = await getSymbolPrecision(symbol);
  const step = 10 ** (-prec);

  const riskAmount = effectiveRiskAmount(balanceUsdt, lev, slPct);

  let qty = riskAmount / entryPrice;
  qty = Math.floor(qty / step) * step;
  qty = Math.round(qty * 10 ** prec) / 10 ** prec;

  const maxQty = await getMarketMaxQty(symbol);
  if (maxQty && qty > maxQty) {
    qty = Math.round(maxQty * 10 ** prec) / 10 ** prec;
  }

  let notional = qty * entryPrice;
  if (notional < MIN_NOTIONAL) {
    const minQty = Math.ceil(MIN_NOTIONAL / entryPrice / step) * step;
    qty = Math.round(minQty * 10 ** prec) / 10 ** prec;
    notional = qty * entryPrice;
  }

  const feePerTrade = notional * TAKER_FEE_RATE * 2;

  return { qty, notional, feePerTrade, minNotional: MIN_NOTIONAL };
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