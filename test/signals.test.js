import test from 'node:test';
import assert from 'node:assert/strict';
import { SignalWindow, streamUrl } from '../src/scanner/live-signals.js';
import { signalQueue } from '../src/discord/signals.js';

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
