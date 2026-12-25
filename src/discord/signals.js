import { DISCORD_SIGNAL_CHANNEL_ID } from '../config/index.js';
import { discordReq } from './client.js';

export function signalLine({ stage, signal, close }) {
  const { symbol, price, confidence } = signal;
  const score = stage === 'BATAL' ? '' : ` · skor ${confidence}/10`;
  return `**${stage}** ${symbol} ${signal.signal} · ${price}${score} · tutup <t:${(close + 1) / 1000}:T>`;
}

// Batch simultaneous closes into a small number of Discord requests.
export function signalQueue(send = discordReq) {
  const pending = [];
  let sending = false;
  return {
    add(alerts) {
      for (const alert of alerts) pending.push(signalLine(alert));
    },
    async flush() {
      if (sending || !pending.length) return;
      sending = true;
      try {
        const lines = pending.splice(0, 16);
        const result = await send('POST', `/channels/${DISCORD_SIGNAL_CHANNEL_ID}/messages`, {
          allowed_mentions: { parse: [] },
          embeds: [{
            title: 'Sinyal Futures · 1m',
            description: lines.join('\n'),
            footer: { text: 'AWAL bisa berubah. KONFIRMASI menunjukkan sinyal saat penutupan, bukan bukti order.' },
          }],
        });
        if (result?.id) console.log('[SIGNALS] Discord', result.id, lines.length);
        else console.error('[SIGNALS] Discord delivery unconfirmed');
      } finally {
        sending = false;
      }
    },
  };
}
