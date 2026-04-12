import { discordReq, getMarkPrices } from './client.js';
import {
  DISCORD_BOT_TOKEN,
  DISCORD_SIGNAL_WEBHOOK_URL,
  DISCORD_SIGNAL_CHANNEL_ID,
  DISCORD_API_URL,
  STOP_LOSS_PCT,
  TAKE_PROFIT_PCT,
  LEVERAGE,
  MAX_POSITIONS,
  TP_1_RATIO,
  TP_2_RATIO,
  COINS_WHITELIST,
} from '../config/index.js';

function jakartaTimestamp() {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date()) + ' WIB';
}

export async function discordNotify(title, description, color = 0xFFAA00, fields = null) {
  const payload = {
    username: 'Professor Psyduck',
    embeds: [{
      title,
      description,
      color,
      footer: { text: `Professor Mode | ${jakartaTimestamp()}` },
    }],
  };
  if (fields) payload.embeds[0].fields = fields;

  try {
    const resp = await fetch(DISCORD_SIGNAL_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (resp.ok) return;
  } catch {}

  try {
    const url = `${DISCORD_API_URL}/channels/${DISCORD_SIGNAL_CHANNEL_ID}/messages`;
    const headers = { Authorization: `Bot ${DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' };
    await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
  } catch {}
}

export async function buildBoardEmbed(data, positions = null, baseUrl = null) {
  const rows = data.rows || [];
  const ts = data.ts || '';
  const tracked = data.tracked || 0;
  const cycle = data.cycle || 0;

  const longs = rows.filter(r => r.signal === '📈BOUNCE');
  const spikes = rows.filter(r => r.signal === '⚡SPIKE');
  const fades = rows.filter(r => r.signal === '📉FADE');

  const fmt = (r) => {
    const ema = r.ema;
    const emaStr = ema ? ` | EMA \`${ema.toFixed(4)}\`` : '';
    const adx = r.adx;
    const adxStr = adx ? ` | ADX \`${adx.toFixed(0)}\`` : '';
    const arrow = r.arrow || '▲';
    const chg = r.change_pct || 0;
    const arrowStr = `${arrow}${Math.abs(chg).toFixed(2)}%`;
    return `\`${r.symbol}\` ${arrowStr} RSI \`${r.rsi.toFixed(0)}\` Mom \`${r.mom5 > 0 ? '+' : ''}${r.mom5.toFixed(2)}%\`${emaStr}${adxStr}`;
  };

  const sections = [];
  if (longs.length) {
    longs.sort((a, b) => b.mom5 - a.mom5);
    sections.push(['🟢 LONG', longs.slice(0, 8).map(r => `🟢 ${fmt(r)}`), 0x00FF00]);
  }
  if (fades.length) {
    fades.sort((a, b) => Math.abs(b.mom5) - Math.abs(a.mom5));
    sections.push(['🔴 SHORT', fades.slice(0, 8).map(r => `🔴 ${fmt(r)}`), 0xFF4444]);
  }
  if (spikes.length) {
    spikes.sort((a, b) => b.vol_ratio - a.vol_ratio);
    sections.push(['⚡ SPIKE', spikes.slice(0, 8).map(r => `⚡ ${fmt(r)}`), 0xFFD700]);
  }

  let description;
  let color;
  if (!sections.length) {
    description = '_No active signals - scanning..._';
    color = 0x555555;
  } else {
    const parts = [];
    for (const [title, lines] of sections) {
      parts.push(`**${title}**`, ...lines);
    }
    description = parts.join('\n');
    color = sections[0][2];
  }

  const openPos = (positions || []).filter(p => parseFloat(p.positionAmt || 0) !== 0);

  const fields = [
    {
      name: '🎯 Config',
      value: `SL: \`${STOP_LOSS_PCT}%\`/ATR | TP: \`${TP_1_RATIO}x\`/\`${TP_2_RATIO}x\` | Lev: \`${LEVERAGE}x\` | Pos: \`${openPos.length}/${MAX_POSITIONS}\``,
      inline: false,
    },
    {
      name: '📡 Scanner',
      value: `Whitelist: \`${COINS_WHITELIST.length}\` coins | \`${ts}\``,
      inline: false,
    },
  ];

  if (openPos.length) {
    const syms = openPos.map(p => p.symbol);
    const markPrices = baseUrl ? await getMarkPrices(syms, baseUrl) : {};

    const posLines = [];
    let totalPnl = 0;
    for (const p of openPos) {
      const amt = parseFloat(p.positionAmt);
      const entry = parseFloat(p.entryPrice);
      const sym = p.symbol;
      const upnl = parseFloat(p.unRealizedProfit || 0);
      const mark = markPrices[sym] || parseFloat(p.markPrice || entry);
      const side = amt > 0 ? '🟢LONG' : '🔴SHORT';
      const emoji = upnl >= 0 ? '🟢' : '🔴';
      const notional = entry * Math.abs(amt);
      const margin = notional / LEVERAGE;
      const pnlPct = margin > 0 ? (upnl / margin) * 100 : 0;
      posLines.push(`${emoji} **${sym}** ${side} \`${Math.abs(amt)}\` | Mark \`${mark.toFixed(4)}\` | Entry \`${entry.toFixed(4)}\` | PnL \`${upnl.toFixed(4)}\` (${pnlPct.toFixed(1)}%) | Lev \`${LEVERAGE}x\``);
      totalPnl += upnl;
    }

    let posText = posLines.join('\n');
    if (posText.length > 1024) posText = posText.slice(0, 1021) + '...';
    if (openPos.length > 10) posText += `\n_...and ${openPos.length - 10} more positions_`;

    fields.push({
      name: `📊 Open Positions (${openPos.length}) | Total PnL: \`${totalPnl.toFixed(2)}\``,
      value: posText,
      inline: false,
    });
  }

  return {
    title: '⚡ Professor Psyduck - Live Scanner',
    description,
    color,
    fields,
    footer: { text: `🟢 LIVE | Scan #${cycle} | ${tracked} coins | ${ts}` },
  };
}