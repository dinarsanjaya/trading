import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const originalDirectory = process.cwd();
const temp = mkdtempSync(join(tmpdir(), 'trading-'));
process.chdir(temp);
process.env.BINANCE_API_SECRET = 'offline';
test.after(() => {
  process.chdir(originalDirectory);
  rmSync(temp, { recursive: true, force: true });
});

const { closedCandles } = await import('../src/binance/market.js');
const { sizeEntry, floorQuantity, placeOrder } = await import('../src/binance/orders.js');
const { calcAdx } = await import('../src/indicators/index.js');
const { entryBalance, executeEntry } = await import('../src/scanner/entry.js');
const { checkSLTP } = await import('../src/scanner/sl-tp.js');
const { exitAction, getPlan } = await import('../src/scanner/exit-state.js');
const { pauseAutopilot, resumeAutopilot } = await import('../src/state/index.js');
const rules = { step: 0.005, min: 0.005, max: 10, notional: 5 };
const account = [{ asset: 'USDT', balance: '1000', availableBalance: '1000' }];

test('only recent contiguous closed candles enter the scanner', () => {
  const rows = [60000, 120000, 180000].map(time => [time - 59999, 1, 2, 1, 2, 10, time]);
  assert.deepEqual(closedCandles(rows, 2, 120001), rows.slice(0, 2));
  assert.equal(closedCandles(rows, 2, 300000), null);
  assert.equal(closedCandles([rows[0], rows[2]], 2, 180001), null);
});

test('Wilder ADX uses high and low data and averages DX', () => {
  assert.equal(calcAdx([5, 5, 5, 5], 2, [6, 7, 8, 8], [4, 4, 4, 3]), 50);
});

test('size respects allocation, stop distance, fees, min notional and lot increments', () => {
  assert.equal(sizeEntry(1000, 100, 2, 20, rules), 0.25);
  assert.equal(sizeEntry(1000, 100, 20, 20, rules), 0.12);
  assert.equal(sizeEntry(100, 100, 2, 20, rules), 0);
  assert.equal(sizeEntry(NaN, 100, 2, 20, rules), 0);
  assert.equal(floorQuantity(0.029, rules), 0.025);
  assert.equal(floorQuantity(0.002, rules), 0);
  assert.equal(floorQuantity(100, rules), 10);
});

test('block entries on invalid snapshots, duplicates, drawdown or circuit pause', () => {
  const position = { symbol: 'ETHUSDT', positionAmt: '2', unRealizedProfit: '0' };
  assert.equal(entryBalance(account, [], 'BTCUSDT'), 1000);
  assert.equal(entryBalance(account, null, 'BTCUSDT'), 0);
  assert.equal(entryBalance([{ ...account[0], availableBalance: '0' }], [], 'BTCUSDT'), 0);
  assert.equal(entryBalance(account, [position], 'ETHUSDT'), 0);
  assert.equal(entryBalance(account, [{ ...position, unRealizedProfit: '-100' }], 'BTCUSDT'), 0);
  pauseAutopilot(Date.now() + 10000);
  assert.equal(entryBalance(account, [], 'BTCUSDT'), 0);
  resumeAutopilot();
});

test('short exit checks TP2 first and supports a single full target', () => {
  const plan = { direction: 'SHORT', slPrice: 103, tp1Price: 95, tp2Price: 90 };
  assert.equal(exitAction(plan, 89, true), 'TP2');
  assert.equal(exitAction(plan, 95, false), 'TP');
  assert.equal(exitAction(plan, 104, true), 'SL');
});

test('simulate Binance entry, partial fill, restart, repeated price and break-even stop', async () => {
  const symbol = 'ETHUSDT';
  let price = 100;
  let amount = 0;
  const orders = [];
  const lot = { filterType: 'LOT_SIZE', minQty: '0.001', maxQty: '500', stepSize: '0.001' };
  global.fetch = async input => {
    const { pathname, searchParams } = new URL(input);
    const reply = data => new Response(JSON.stringify(data));
    switch (pathname) {
      case '/fapi/v1/time': return reply({ serverTime: Date.now() });
      case '/fapi/v2/balance': return reply(account);
      case '/fapi/v2/positionRisk':
        return reply(amount ? [{ symbol, positionAmt: String(amount), entryPrice: '100' }] : []);
      case '/fapi/v1/exchangeInfo':
        return reply({ symbols: [{ symbol, filters: [lot, { filterType: 'MIN_NOTIONAL', notional: '5' }] }] });
      case '/fapi/v1/leverage': return reply({ leverage: 20 });
      case '/fapi/v1/ticker/price': return reply({ price });
      case '/fapi/v1/order': {
        const qty = Number(searchParams.get('quantity'));
        const side = searchParams.get('side');
        orders.push([side, qty, searchParams.get('reduceOnly')]);
        amount += side === 'BUY' ? qty : -qty;
        return reply({ orderId: orders.length, status: 'FILLED', executedQty: qty, avgPrice: price });
      }
      default: return reply({});
    }
  };
  await executeEntry({ symbol, price, signal: 'LONG', sl_pct: 2, tp1_pct: 5, tp2_pct: 10 });
  price = 106;
  await checkSLTP();
  const restarted = await import('../src/scanner/exit-state.js?restart');
  assert.equal(restarted.getPlan(symbol, 100, 'LONG').partial, true);
  assert.equal(getPlan(symbol, 100, 'LONG').slPrice, 100);
  await checkSLTP();
  assert.equal(orders.length, 2);
  price = 100;
  await checkSLTP();
  assert.deepEqual(orders, [['BUY', 0.25, 'false'], ['SELL', 0.125, 'true'], ['SELL', 0.125, 'true']]);
  await checkSLTP();
  assert.equal(getPlan(symbol, 100, 'LONG'), null);
});

test('lost order response never causes an automatic POST retry', async () => {
  let attempts = 0;
  global.fetch = async input => {
    if (new URL(input).pathname.endsWith('/time')) return new Response(JSON.stringify({ serverTime: Date.now() }));
    attempts++;
    throw new Error('timeout');
  };
  assert.equal(await placeOrder('ETHUSDT', 'BUY', 'MARKET', 1), null);
  assert.equal(attempts, 1);
});
