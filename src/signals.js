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
let socketReady;
let retry = 1000;
let reconnect;
let watchdog;
let lastEvent = 0;
let activeKey = '';
let eligible = new Set();

function disconnect() {
  clearTimeout(reconnect);
  clearInterval(watchdog);
  const previous = socket;
  socket = undefined;
  previous?.close();
}

function connect(symbols) {
  disconnect();
  const ws = new WebSocket(streamUrl(FUTURES_URL, symbols));
  socket = ws;
  lastEvent = Date.now();
  watchdog = setInterval(() => {
    if (Date.now() - lastEvent > 20000) ws.close();
  }, 5000);
  ws.onerror = () => console.error('[SIGNALS] WebSocket error');
  socketReady = new Promise(resolve => {
    ws.onopen = () => {
      console.log('[SIGNALS] Connected', symbols.length, 'symbols');
      resolve();
    };
    ws.onclose = () => {
      resolve();
      if (socket !== ws) return;
      clearInterval(watchdog);
      reconnect = setTimeout(() => connect(symbols), retry);
      retry = Math.min(30000, retry * 2);
    };
  });
  ws.onmessage = event => {
    if (socket !== ws) return;
    try {
      const { data } = JSON.parse(event.data);
      if (data?.e !== 'kline' || !data.k || !Number.isFinite(data.E) || Math.abs(Date.now() - data.E) > 15000) return;
      lastEvent = Date.now();
      retry = 1000;
      const window = windows.get(data.k.s);
      if (window) queue.add(window.update(data.k, macro, Date.now(), eligible.has(data.k.s)));
    } catch (error) {
      console.error('[SIGNALS]', error.message);
    }
  };
}

async function refresh() {
  const tickers = await fetchAllTickers(null);
  if (!tickers) throw new Error('Ticker data unavailable');
  const limit = COIN_UNIVERSE === 'whitelist' ? 200 : 50;
  const symbols = selectMarkets(tickers).slice(0, limit).map(([symbol]) => symbol);
  eligible = new Set(symbols);

  for (const [symbol, window] of windows) {
    if (!eligible.has(symbol) && !window.early) windows.delete(symbol);
  }
  for (const symbol of symbols) {
    if (!windows.has(symbol)) windows.set(symbol, new SignalWindow(symbol));
  }
  const active = [...windows.keys()].sort();
  const key = active.join(',');
  if (key !== activeKey) {
    if (active.length) connect(active);
    else disconnect();
    activeKey = key;
  }
  if (!active.length) return;
  await socketReady;

  // Start receiving updates before fetching history so a minute boundary during
  // startup cannot hide the first live close from early-seeded markets.
  const btc = await fetchKlines('BTCUSDT');
  macro = btc ? btcMacroFromCandles(btc) : null;
  for (const [symbol, window] of windows) {
    const latest = window.candles.at(-1);
    if (latest && Date.now() - latest[6] < 65000 && !window.pending.size) continue;
    const candles = symbol === 'BTCUSDT' ? btc : await fetchKlines(symbol);
    if (candles) queue.add(window.recover(candles, macro, Date.now(), eligible.has(symbol)));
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
