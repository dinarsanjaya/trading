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

function candleRow({ t, o, h, l, c, v, T }) {
  return [t, o, h, l, c, v, T];
}

// Each symbol owns a rolling history of closed candles. Intrabar updates are
// evaluated on a copy, so a preliminary signal can never enter the history.
export class SignalWindow {
  constructor(symbol, candles = [], evaluate = checkSignal) {
    this.symbol = symbol;
    this.candles = candles;
    this.evaluate = evaluate;
    this.nextAlert = 0;
    this.early = null;
    this.pending = new Map();
  }

  // Replay the pending close after a disconnect, then restore contiguous history.
  recover(candles, macro, now = Date.now(), eligible = true) {
    const history = candles.map(row => {
      const observed = this.pending.get(row[0]);
      return observed?.x ? candleRow(observed) : row;
    });
    const latest = history.at(-1);
    const previous = this.candles.at(-1)?.[6] ?? -Infinity;
    const alerts = [];
    if (latest[6] > previous) {
      for (const [index, row] of history.entries()) {
        const [t, o, h, l, c, v, T] = row;
        if (T <= previous) continue;
        const missedClose = T === previous + 60000 && (this.early || row === latest);
        if (!missedClose && !this.pending.get(t)?.x) continue;

        // Evaluate observed closes before installing them as history.
        if (this.candles.at(-1)?.[6] !== t - 1) {
          if (!index) continue;
          this.candles = history.slice(Math.max(0, index - 99), index);
          this.early = null;
        }
        const k = { s: this.symbol, i: '1m', t, o, h, l, c, v, T, x: true };
        alerts.push(...this.update(k, macro, Math.min(now, T + 1), eligible));
      }
      this.candles = history.slice(-100);
      this.early = null;
    }
    const pending = [...this.pending.values()].sort((a, b) => a.t - b.t);
    this.pending.clear();
    for (const k of pending) {
      alerts.push(...this.update(k, macro, now, eligible));
    }
    return alerts;
  }

  update(k, macro, now = Date.now(), eligible = true) {
    if (k.s !== this.symbol || k.i !== '1m' || typeof k.x !== 'boolean') return [];
    if (!Number.isSafeInteger(k.t) || k.T !== k.t + 59999 || k.t > now + 2000) return [];
    if (![k.o, k.h, k.l, k.c].every(n => Number.isFinite(+n) && +n > 0)
      || !Number.isFinite(+k.v) || +k.v < 0) return [];
    const lastClose = this.candles.at(-1)?.[6];
    if (lastClose === undefined || k.t > lastClose + 1) {
      if (!this.pending.get(k.t)?.x) this.pending.set(k.t, k);
      if (this.pending.size > 2) this.pending.delete(Math.min(...this.pending.keys()));
      return [];
    }
    if (k.t <= lastClose) return [];
    if (!k.x && (this.early || now < this.nextAlert || now > k.T)) return [];

    const candles = [...this.candles.slice(-99), candleRow(k)];
    if (k.x) this.candles = candles;
    if (!this.early && (!eligible || now < this.nextAlert)) return [];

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
    if (signal && (eligible || signal.signal === this.early?.signal)) {
      alerts.push({ stage: 'KONFIRMASI', signal, close: k.T });
    }
    if (alerts.length) this.nextAlert = k.T + ALERT_COOLDOWN * 1000;
    this.early = null;
    return alerts;
  }
}
