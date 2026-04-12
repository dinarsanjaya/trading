import { DISCORD_BOT_TOKEN, DISCORD_API_URL } from '../config/index.js';

export async function discordReq(method, path, data = null) {
  const url = `${DISCORD_API_URL}${path}`;
  const headers = {
    Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
    'Content-Type': 'application/json',
  };

  try {
    const resp = await fetch(url, {
      method,
      headers,
      body: data ? JSON.stringify(data) : undefined,
    });
    const text = await resp.text();
    if (resp.ok) return text ? JSON.parse(text) : {};
    console.log(`[DISCORD ERROR] ${method} ${path} → HTTP ${resp.status}: ${text.slice(0, 200)}`);
    return null;
  } catch (e) {
    console.log(`[DISCORD ERROR] ${method} ${path} → ${e.message}`);
    return null;
  }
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