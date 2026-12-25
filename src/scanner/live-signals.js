import { ALERT_COOLDOWN } from '../config/index.js';
import { checkSignal } from './signal.js';

export function streamUrl(base, symbols) {
  const hosts = {
    'https://demo-fapi.binance.com': 'demo-fstream.binance.com',
    'https://testnet.binancefuture.com': 'fstream.binancefuture.com',
    'https://fapi.binance.com': 'fstream.binance.com',
  };
  const host = hosts[new URL(base).origin];
  if (!host) throw new Error('Unsupported Futures URL for signal stream');
  const streams = symbols.map(symbol => encodeURIComponent(symbol.toLowerCase()) + '@kline_1m');
  return `wss://${host}/market/stream?streams=${streams.join('/')}`;
}

// Each symbol owns a rolling history of closed candles. Intrabar updates are
// evaluated on a copy, so a preliminary signal can never enter the history.
export class SignalWindow {
  constructor(symbol, candles, evaluate = checkSignal) {
    this.symbol = symbol;
    this.candles = candles;
    this.evaluate = evaluate;
    this.nextAlert = 0;
    this.early = null;
  }

  // Replay the pending close after a disconnect, then restore contiguous history.
  recover(candles, macro, now = Date.now()) {
    const previous = this.candles.at(-1)[6];
    if (candles.at(-1)[6] <= previous) return [];
    const missing = candles.find(row => row[6] === previous + 60000);
    const alerts = [];
    if (missing && (this.early || missing === candles.at(-1))) {
      const [t, o, h, l, c, v, T] = missing;
      alerts.push(...this.update({ s: this.symbol, i: '1m', t, o, h, l, c, v, T, x: true }, macro, now));
    }
    this.candles = candles;
    this.early = null;
    return alerts;
  }

  update(k, macro, now = Date.now()) {
    if (k.s !== this.symbol || k.i !== '1m' || typeof k.x !== 'boolean') return [];
    if (!Number.isSafeInteger(k.t) || k.T !== k.t + 59999 || k.t > now + 2000) return [];
    if (k.t !== Number(this.candles.at(-1)[6]) + 1) return [];
    if (![k.o, k.h, k.l, k.c].every(n => Number.isFinite(+n) && +n > 0)
      || !Number.isFinite(+k.v) || +k.v < 0) return [];
    if (!k.x && (this.early || now < this.nextAlert || now > k.T)) return [];

    const row = [k.t, k.o, k.h, k.l, k.c, k.v, k.T];
    const candles = [...this.candles.slice(-99), row];
    if (k.x) this.candles = candles;
    if (!this.early && now < this.nextAlert) return [];

    const signal = this.evaluate(this.symbol, { lastPrice: k.c }, { [this.symbol]: candles }, macro);
    const alerts = [];
    if (!k.x) {
      if (signal) {
        this.early = signal;
        alerts.push({ stage: 'AWAL', signal, close: k.T });
      }
      return alerts;
    }

    if (this.early && this.early.signal !== signal?.signal) {
      alerts.push({ stage: 'BATAL', signal: { ...this.early, price: +k.c }, close: k.T });
    }
    if (signal) alerts.push({ stage: 'KONFIRMASI', signal, close: k.T });
    if (alerts.length) this.nextAlert = k.T + ALERT_COOLDOWN * 1000;
    this.early = null;
    return alerts;
  }
}
