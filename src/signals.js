import { setTimeout as delay } from 'node:timers/promises';
import {
  COIN_UNIVERSE, DISCORD_BOT_TOKEN, DISCORD_SIGNAL_CHANNEL_ID, ENABLE_ALERTS, FUTURES_URL,
} from './config/index.js';
import { fetchAllTickers, fetchKlines } from './binance/market.js';
import { signalQueue } from './discord/signals.js';
import { selectMarkets, btcMacroFromCandles } from './scanner/markets.js';
import { streamUrl, SignalWindow } from './scanner/live-signals.js';

if (!globalThis.WebSocket) throw new Error('Real-time signals require Node.js 22.4+');
if (!DISCORD_BOT_TOKEN || !DISCORD_SIGNAL_CHANNEL_ID || !ENABLE_ALERTS) {
  throw new Error('Enable alerts and configure the Discord bot token and signal channel');
}

const windows = new Map();
const queue = signalQueue();
setInterval(() => queue.flush(), 1000);
let macro = null;
let socket;
let retry = 1000;
let reconnect;
let watchdog;
let lastEvent = 0;
let activeKey = '';

function connect(symbols) {
  clearTimeout(reconnect);
  clearInterval(watchdog);
  const previous = socket;
  const ws = new WebSocket(streamUrl(FUTURES_URL, symbols));
  socket = ws;
  previous?.close();
  lastEvent = Date.now();
  watchdog = setInterval(() => {
    if (Date.now() - lastEvent > 20000) ws.close();
  }, 5000);
  ws.onopen = () => console.log('[SIGNALS] Connected', symbols.length, 'symbols');
  ws.onerror = () => console.error('[SIGNALS] WebSocket error');
  ws.onclose = () => {
    if (socket !== ws) return;
    clearInterval(watchdog);
    reconnect = setTimeout(() => connect(symbols), retry);
    retry = Math.min(30000, retry * 2);
  };
  ws.onmessage = event => {
    if (socket !== ws) return;
    try {
      const { data } = JSON.parse(event.data);
      if (data?.e !== 'kline' || !data.k || !Number.isFinite(data.E) || Math.abs(Date.now() - data.E) > 15000) return;
      lastEvent = Date.now();
      retry = 1000;
      const window = windows.get(data.k.s);
      if (window) queue.add(window.update(data.k, macro));
    } catch (error) {
      console.error('[SIGNALS]', error.message);
    }
  };
}

async function refresh() {
  const tickers = await fetchAllTickers();
  const limit = COIN_UNIVERSE === 'whitelist' ? 200 : 50;
  const symbols = selectMarkets(tickers).slice(0, limit).map(([symbol]) => symbol);
  if (!symbols.length) throw new Error('No eligible symbols');
  const btc = await fetchKlines('BTCUSDT');
  macro = btc ? btcMacroFromCandles(btc) : null;
  for (const [symbol, window] of windows) {
    if (window.early && !symbols.includes(symbol)) symbols.push(symbol);
  }

  const selected = new Set(symbols);
  for (const symbol of symbols) {
    const current = windows.get(symbol);
    if (current && Date.now() - current.candles.at(-1)[6] < 65000) continue;
    const candles = symbol === 'BTCUSDT' ? btc : await fetchKlines(symbol);
    if (!candles) continue;
    if (!current) {
      windows.set(symbol, new SignalWindow(symbol, candles));
      continue;
    }
    queue.add(current.recover(candles, macro));
  }

  for (const symbol of windows.keys()) {
    if (!selected.has(symbol)) windows.delete(symbol);
  }
  const active = [...windows.keys()].sort();
  if (!active.length) throw new Error('Waiting for valid candle history');
  const key = active.join(',');
  if (key !== activeKey) {
    connect(active);
    activeKey = key;
  }
}

while (true) {
  try {
    await refresh();
  } catch (error) {
    console.error('[SIGNALS]', error.message);
  }
  await delay(30000);
}
