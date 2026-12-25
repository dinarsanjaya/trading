import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('a confirmed -4411 skips only that symbol while unknown fills still stop entries', async t => {
  const cwd = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), 'tradfi-'));
  const originalFetch = global.fetch;
  process.chdir(temp);
  t.after(() => {
    global.fetch = originalFetch;
    process.chdir(cwd);
    rmSync(temp, { recursive: true, force: true });
  });
  process.env.BINANCE_API_SECRET = 'offline';
  const { executeEntry } = await import('../src/scanner/entry.js');
  const symbols = ['BLOCKEDUSDT', 'BTCUSDT', 'UNKNOWNUSDT', 'LEVERAGEUSDT'];
  const filters = [
    { filterType: 'LOT_SIZE', minQty: '0.001', maxQty: '500', stepSize: '0.001' },
    { filterType: 'MIN_NOTIONAL', notional: '5' },
  ];
  const orders = [];
  const rejection = () => new Response(JSON.stringify({ code: -4411 }), { status: 400 });
  global.fetch = async input => {
    const url = new URL(input);
    const symbol = url.searchParams.get('symbol');
    const reply = data => new Response(JSON.stringify(data));
    switch (url.pathname) {
      case '/fapi/v1/time': return reply({ serverTime: Date.now() });
      case '/fapi/v2/balance': return reply([{ asset: 'USDT', balance: '1000', availableBalance: '1000' }]);
      case '/fapi/v2/positionRisk': return reply([]);
      case '/fapi/v1/exchangeInfo': return reply({ symbols: symbols.map(symbol => ({ symbol, filters })) });
      case '/fapi/v1/leverage': return symbol === 'LEVERAGEUSDT' ? rejection() : reply({ leverage: 20 });
      case '/fapi/v1/order':
        orders.push(symbol);
        if (symbol === 'BLOCKEDUSDT') return rejection();
        if (symbol === 'UNKNOWNUSDT') throw new Error('timeout');
        return reply({ orderId: 42, status: 'FILLED', avgPrice: '100', executedQty: '0.25' });
      default: throw new Error('Unexpected endpoint');
    }
  };

  const enter = symbol => executeEntry({ symbol, price: 100, signal: 'LONG', sl_pct: 2, tp1_pct: 5, tp2_pct: 10 });
  assert.equal(await enter('BLOCKEDUSDT'), null);
  assert.equal(await enter('BLOCKEDUSDT'), null);
  assert.equal(await enter('LEVERAGEUSDT'), null);
  assert.deepEqual(await enter('BTCUSDT'), { avgPrice: 100, qty: 0.25 });
  await assert.rejects(enter('UNKNOWNUSDT'), /UNKNOWNUSDT: Fill unconfirmed/);
  assert.deepEqual(orders, ['BLOCKEDUSDT', 'BTCUSDT', 'UNKNOWNUSDT']);
});
