import test from 'node:test';
import assert from 'node:assert/strict';
import { SignalWindow, streamUrl } from '../src/scanner/live-signals.js';
import { signalQueue } from '../src/discord/signals.js';
import { discordReq } from '../src/discord/client.js';
import { fetchAllTickers, fetchKlines } from '../src/binance/market.js';

const symbol = 'BTCUSDT';
const rows = Array.from({ length: 100 }, (_, i) =>
  [i * 60000, '1', '3', '1', '2', '10', (i + 1) * 60000 - 1]);
const k = { i: '1m', s: symbol, t: 6000000, T: 6059999, o: '1', h: '3', l: '1', c: '2', v: '10', x: false };
const closed = { ...k, x: true };
const long = { signal: 'LONG', confidence: 8, symbol, price: 2 };
const stages = alerts => alerts.map(a => a.stage);

test('demo stream uses Futures demo and one-minute streams', () => {
  assert.equal(streamUrl('https://demo-fapi.binance.com', [symbol, 'ETHUSDT']),
    'wss://demo-fstream.binance.com/market/stream?streams=btcusdt@kline_1m/ethusdt@kline_1m');
  assert.throws(() => streamUrl('https://demo-api.binance.com', [symbol]));
});

test('AWAL fires once, finalizes once and never modifies scanner history', () => {
  const window = new SignalWindow(symbol, rows, () => long);
  assert.deepEqual(stages(window.update(k, null, k.t)), ['AWAL']);
  assert.deepEqual(window.update(k, null, k.t + 1), []);
  assert.equal(window.candles, rows);
  assert.deepEqual(stages(window.update(closed, null, k.T + 1)), ['KONFIRMASI']);
  assert.deepEqual(window.update(closed, null, k.T + 2), []);
  assert.equal(window.candles.length, 100);
  assert.equal(rows.at(-1)[6], k.t - 1);
  assert.deepEqual(window.update({ ...k, t: k.t + 60000, T: k.T + 60000 }, null, k.T + 5), []);
});

test('a reversal cancels the original side and confirms the new side', () => {
  let signal = long;
  const window = new SignalWindow(symbol, rows, () => signal);
  window.update(k, null, k.t);
  signal = { ...long, signal: 'SHORT' };
  const alerts = window.update(closed, null, k.T + 1);
  assert.deepEqual(stages(alerts), ['BATAL', 'KONFIRMASI']);
  assert.deepEqual(alerts.map(a => a.signal.signal), ['LONG', 'SHORT']);
});

test('missing close recovers from REST and does not repeat after reconnect', () => {
  let signal = long;
  const window = new SignalWindow(symbol, rows, () => signal);
  window.update(k, null, k.t);
  signal = null;
  const history = [...rows.slice(1), [k.t, k.o, k.h, k.l, k.c, k.v, k.T]];
  assert.deepEqual(stages(window.recover(history, null, k.T + 9000)), ['BATAL']);
  assert.deepEqual(window.recover(history, null, k.T + 10000), []);
  assert.deepEqual(window.update(closed, null, k.T + 10001), []);
});

test('ignore invalid and gapped events, allow confirmation without preliminary alert', () => {
  const window = new SignalWindow(symbol, rows, () => long);
  assert.deepEqual(window.update({ ...k, c: 'bad' }, null, k.t), []);
  assert.deepEqual(window.update({ ...k, t: k.t + 60000, T: k.T + 60000 }, null, k.T + 1), []);
  assert.deepEqual(stages(window.update(closed, null, k.T + 1)), ['KONFIRMASI']);
});

test('history loading across a minute boundary replays the buffered close and open', () => {
  const next = { ...k, t: k.t + 60000, T: k.T + 60000, c: '3' };
  for (const history of [rows, [...rows.slice(1), [k.t, k.o, k.h, k.l, k.c, k.v, k.T]]]) {
    const window = new SignalWindow(symbol, [], (market, ticker) => ticker.lastPrice === '3' ? long : null);
    assert.deepEqual(window.update(closed, null, next.t), []);
    assert.deepEqual(window.update(next, null, next.t), []);
    assert.deepEqual(stages(window.recover(history, null, next.t + 1)), ['AWAL']);
    assert.equal(window.candles.at(-1)[6], k.T);
    assert.deepEqual(window.update(next, null, next.t + 2), []);
  }
});

test('REST evaluates an observed close even when history already contains a later candle', () => {
  const next = { ...closed, t: k.t + 60000, T: k.T + 60000, c: '3' };
  const latest = { ...closed, t: next.t + 60000, T: next.T + 60000 };
  const history = [...rows.slice(3), ...[closed, next, latest].map(
    candle => [candle.t, candle.o, candle.h, candle.l, '2', candle.v, candle.T]
  )];
  for (const initial of [[], rows]) {
    const window = new SignalWindow(symbol, initial, (market, ticker) => ticker.lastPrice === '3' ? long : null);
    assert.deepEqual(window.update(next, null, next.T + 1), []);
    assert.deepEqual(stages(window.recover(history, null, latest.T + 1)), ['KONFIRMASI']);
    assert.equal(window.candles.at(-1)[6], latest.T);
    assert.equal(window.candles.at(-2)[4], next.c);
    assert.deepEqual(window.recover(history, null, latest.T + 2), []);
  }
});

test('a REST request spanning a minute boundary excludes its in-progress candle', async t => {
  let now = k.T - 100;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => {
    now = k.T + 100;
    return Response.json([...rows, [k.t, k.o, k.h, k.l, k.c, k.v, k.T]]);
  });
  assert.deepEqual(await fetchKlines(symbol), rows);
});

test('a candle that closes during the local request delay enters the REST history', async t => {
  const next = [k.t + 60000, k.o, k.h, k.l, k.c, k.v, k.T + 60000];
  const previous = [k.t, k.o, k.h, k.l, k.c, k.v, k.T];
  let now = next[6] - 50;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async url => Response.json(
    url.includes('/klines') ? [...rows, previous, next] : []
  ));
  await fetchAllTickers();
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    now += delay;
    return setImmediate(callback);
  });
  assert.deepEqual(await fetchKlines(symbol, 2), [previous, next]);
});

test('an ineligible market can resolve its preliminary alert without generating new signals', () => {
  let signal = long;
  const window = new SignalWindow(symbol, rows, () => signal);
  assert.deepEqual(stages(window.update(k, null, k.t)), ['AWAL']);
  signal = { ...long, signal: 'SHORT' };
  assert.deepEqual(stages(window.update(closed, null, k.T + 1, false)), ['BATAL']);
  const next = { ...closed, t: k.t + 60000, T: k.T + 60000 };
  assert.deepEqual(window.update(next, null, next.T + 1, false), []);
  assert.equal(window.candles.at(-1)[6], next.T);
});

test('Discord groups simultaneous signals and prevents mentions', async () => {
  const messages = [];
  const queue = signalQueue(async (method, path, payload) => {
    messages.push(payload);
    return { id: 'test' };
  });
  queue.add(Array(17).fill({ stage: 'AWAL', signal: long, close: k.T }));
  await queue.flush();
  await queue.flush();
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0].allowed_mentions.parse, []);
  assert.match(messages[0].embeds[0].description, /AWAL.*BTCUSDT LONG/);
});

test('Discord retries rate-limited batches in order after the advertised delay', async t => {
  let now = 1000;
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    if (fetchMock.mock.callCount() === 0) {
      return new Response('{"retry_after":2.5}', { status: 429 });
    }
    return new Response('{"id":"test"}');
  });
  const queue = signalQueue(discordReq, () => now);
  const cancel = { stage: 'BATAL', signal: long, close: k.T };
  queue.add(Array(16).fill(cancel));
  await queue.flush();
  queue.add([{ ...cancel, stage: 'KONFIRMASI' }]);
  now = 3499;
  await queue.flush();
  assert.equal(fetchMock.mock.callCount(), 1);
  now = 3500;
  await queue.flush();
  await queue.flush();
  const bodies = fetchMock.mock.calls.map(call => JSON.parse(call.arguments[1].body));
  assert.equal(bodies.length, 3);
  assert.deepEqual(bodies[1], bodies[0]);
  assert.match(bodies[2].embeds[0].description, /KONFIRMASI/);
});

test('Discord skips an uncertain delivery and sends the next batch', async () => {
  const messages = [];
  const queue = signalQueue(async (method, path, payload) => {
    messages.push(payload.embeds[0].description);
    return messages.length === 1 ? null : { id: 'test' };
  });
  queue.add(Array(16).fill({ stage: 'AWAL', signal: long, close: k.T }));
  await queue.flush();
  queue.add([{ stage: 'KONFIRMASI', signal: long, close: k.T }]);
  await queue.flush();
  assert.equal(messages.length, 2);
  assert.match(messages[1], /^\*\*KONFIRMASI/);
});
