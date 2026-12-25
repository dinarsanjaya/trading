import { DISCORD_BOT_TOKEN, DISCORD_API_URL } from '../config/index.js';
import { getBoardMsgId, saveBoardMsgId } from '../state/index.js';

const UNKNOWN_MESSAGE = Symbol('Unknown Message');

export async function discordReq(method, path, data = null, { reportRateLimit = false } = {}) {
  const url = `${DISCORD_API_URL}${path}`;
  const headers = {
    Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
    'Content-Type': 'application/json',
  };

  try {
    const resp = await fetch(url, {
      method,
      headers,
      signal: AbortSignal.timeout(10000),
      body: data ? JSON.stringify(data) : undefined,
    });
    const text = await resp.text();
    if (resp.ok) return text ? JSON.parse(text) : {};
    if (method === 'PATCH' && resp.status === 404 && JSON.parse(text)?.code === 10008) {
      return UNKNOWN_MESSAGE;
    }
    console.log(`[DISCORD ERROR] ${method} ${path} → HTTP ${resp.status}: ${text.slice(0, 200)}`);
    if (reportRateLimit && resp.status === 429) {
      let bodyDelay;
      try {
        bodyDelay = JSON.parse(text)?.retry_after;
      } catch {}
      const retryAfter = Math.max(0, ...[Number(resp.headers.get('Retry-After')), bodyDelay]
        .filter(value => Number.isFinite(value)));
      return { retryAfterMs: retryAfter > 0 ? Math.ceil(retryAfter * 1000) : 1000 };
    }
    return null;
  } catch (e) {
    console.log(`[DISCORD ERROR] ${method} ${path} → ${e.message}`);
    return null;
  }
}

export async function updateBoard(channelId, embed) {
  if (!channelId || !DISCORD_BOT_TOKEN) return;
  const path = `/channels/${channelId}/messages`;
  const payload = { content: null, embeds: [embed] };
  const msgId = getBoardMsgId(channelId);
  if (msgId) {
    const updated = await discordReq('PATCH', `${path}/${msgId}`, payload);
    if (!updated) return;
    if (updated !== UNKNOWN_MESSAGE) {
      saveBoardMsgId(msgId, channelId);
      return;
    }
    saveBoardMsgId(null, channelId);
  }
  const created = await discordReq('POST', path, payload);
  if (created?.id) saveBoardMsgId(created.id, channelId);
}

export async function getMarkPrices(symbols, baseUrl) {
  const result = {};
  if (!symbols?.length || !baseUrl) return result;
  try {
    const resp = await fetch(`${baseUrl}/fapi/v1/ticker/price`);
    if (resp.ok) {
      const data = await resp.json();
      for (const item of data) {
        if (symbols.includes(item.symbol)) {
          result[item.symbol] = parseFloat(item.price);
        }
      }
    }
  } catch {}
  return result;
}