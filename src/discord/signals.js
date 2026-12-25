import { DISCORD_SIGNAL_CHANNEL_ID } from '../config/index.js';
import { discordReq } from './client.js';

export function signalLine({ stage, signal, close }) {
  const { symbol, price, confidence } = signal;
  const score = stage === 'BATAL' ? '' : ` · skor ${confidence}/10`;
  return `**${stage}** ${symbol} ${signal.signal} · ${price}${score} · tutup <t:${(close + 1) / 1000}:T>`;
}

// Batch simultaneous closes into a small number of Discord requests.
export function signalQueue(send = discordReq, now = Date.now) {
  const pending = [];
  let sending = false;
  let retryAt = 0;
  return {
    add(alerts) {
      for (const alert of alerts) pending.push(signalLine(alert));
    },
    async flush() {
      if (sending || !pending.length || now() < retryAt) return;
      sending = true;
      try {
        const lines = pending.slice(0, 16);
        const result = await send('POST', `/channels/${DISCORD_SIGNAL_CHANNEL_ID}/messages`, {
          allowed_mentions: { parse: [] },
          embeds: [{
            title: 'Sinyal Futures · 1m',
            description: lines.join('\n'),
            footer: { text: 'AWAL bisa berubah. KONFIRMASI menunjukkan sinyal saat penutupan, bukan bukti order.' },
          }],
        }, { reportRateLimit: true });
        if (result?.retryAfterMs > 0) {
          retryAt = now() + result.retryAfterMs;
          return;
        }
        // An uncertain response may already have created the Discord message.
        pending.splice(0, lines.length);
        if (result?.id) console.log('[SIGNALS] Discord', result.id, lines.length);
        else console.error('[SIGNALS] Discord delivery unconfirmed');
      } finally {
        sending = false;
      }
    },
  };
}
