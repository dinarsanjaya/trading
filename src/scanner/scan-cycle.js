import { writeFileSync } from 'fs';
import {
  COIN_UNIVERSE, COINS_WHITELIST, MIN_VOLUME_24H, MAX_POSITIONS,
  RSI_OVERSOLD, RSI_OVERBOUGHT, MOM_THRESHOLD, VOL_RATIO_MIN,
  USE_EMA_FILTER, EMA_LENGTH, USE_DYNAMIC_SL, LEVERAGE, LIVE_DATA_FILE,
} from '../config/index.js';
import { fetchAllTickers, fetchKlines, getPositions } from '../binance/index.js';
import { executeEntry } from './entry.js';
import { getAccount } from '../binance/account.js';
import {
  calcRsi, calcMom, calcVolRatio, calcEma, calcAtrFromKlines, calcAdx,
  parseKlines,
} from '../indicators/index.js';
import { getSlTpPrices } from './exit-levels.js';
import { checkSignal } from './signal.js';
import { discordNotify, discordReq, buildBoardEmbed } from '../discord/index.js';
import { getBoardMsgId, saveBoardMsgId } from '../state/index.js';
import {
  latestTickers, tickerHistory, lastAlert, getBoardCycle, incBoardCycle,
} from '../state/index.js';
import { resetScanErrors } from '../state/index.js';
import { healCircuitBreaker } from './health.js';
import { DISCORD_BOARD_CHANNEL_ID } from '../config/index.js';
import { renderDashboard, formatPrice } from '../discord/dashboard.js';

function jakartaTimestamp() {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date());
}

async function getBTCMacro() {
  try {
    const kl = await fetchKlines('BTCUSDT', 100);
    if (!kl?.length) return null;
    const { highs, lows, closes } = parseKlines(kl);
    const mom = calcMom(closes, 5);
    const rsi = calcRsi(closes);
    const adx = calcAdx(closes, 14, highs, lows);
    let bias = 'NEUTRAL';
    if (mom > 0.5 && rsi > 60) bias = 'BTC_BULL';
    else if (mom < -0.5 && rsi < 40) bias = 'BTC_BEAR';
    return { mom, rsi, adx, bias };
  } catch {
    return null;
  }
}

export async function scanCycle() {
  try {
    const account = await getAccount().catch(() => null);
    const accBal = Array.isArray(account) && account.find(a => a.asset === 'USDT');

    const allTickers = await fetchAllTickers();
    if (!Object.keys(allTickers).length) throw new Error('Ticker data unavailable');
    let usdt = Object.entries(allTickers)
      .filter(([s]) => s.endsWith('USDT'))
      .filter(([, t]) => parseFloat(t.quoteVolume || 0) >= MIN_VOLUME_24H);

    if (COIN_UNIVERSE === 'top_movers') {
      usdt = usdt.sort((a, b) => Math.abs(parseFloat(b[1].priceChangePercent || 0)) - Math.abs(parseFloat(a[1].priceChangePercent || 0))).slice(0, 50);
    } else if (COIN_UNIVERSE === 'whitelist') {
      usdt = usdt.filter(([s]) => COINS_WHITELIST.includes(s)).sort((a, b) => (parseFloat(b[1].quoteVolume || 0) || 0) - (parseFloat(a[1].quoteVolume || 0) || 0));
    } else {
      usdt = usdt.sort((a, b) => (parseFloat(b[1].quoteVolume || 0) || 0) - (parseFloat(a[1].quoteVolume || 0) || 0));
    }

    Object.assign(latestTickers, Object.fromEntries(usdt));

    const now = Date.now() / 1000;
    const ts = jakartaTimestamp();

    for (const [sym, ticker] of usdt) {
      const price = parseFloat(ticker.lastPrice || 0);
      const volume = parseFloat(ticker.volume || 0);
      const changePct = parseFloat(ticker.priceChangePercent || 0);
      if (!tickerHistory[sym]) tickerHistory[sym] = [];
      tickerHistory[sym].push([now, price, volume, changePct]);
      if (tickerHistory[sym].length > 20) tickerHistory[sym] = tickerHistory[sym].slice(-20);
    }

    // Parallel klines fetch
    const scanCount = COIN_UNIVERSE === 'whitelist' ? COINS_WHITELIST.length : 50;
    const symsToFetch = usdt.slice(0, scanCount).map(([s]) => s);

    const klinesCache = {};
    await Promise.allSettled(symsToFetch.map(async (sym) => {
      const kl = await fetchKlines(sym);
      if (kl) klinesCache[sym] = kl;
    }));

    const rows = [];
    for (const [sym, ticker] of usdt) {
      const price = parseFloat(ticker.lastPrice || 0);
      const chg = parseFloat(ticker.priceChangePercent || 0);
      const arrow = chg > 0 ? '▲' : chg < 0 ? '▼' : '─';

      let rsi = 50, mom5 = 0, volR = 1, emaVal = null, atrVal = null, adxVal = null;
      const kl = klinesCache[sym];
      if (kl?.length >= 20) {
        const { highs, lows, closes, volumes } = parseKlines(kl);
        rsi = calcRsi(closes);
        mom5 = calcMom(closes, 5);
        volR = calcVolRatio(volumes);
        if (USE_EMA_FILTER) emaVal = calcEma(closes, EMA_LENGTH);
        if (USE_DYNAMIC_SL) atrVal = calcAtrFromKlines(kl);
        adxVal = calcAdx(closes, 14, highs, lows);
      }

      let signal = '';
      if (rsi < RSI_OVERSOLD && mom5 > MOM_THRESHOLD) signal = '📈BOUNCE';
      else if (rsi > RSI_OVERBOUGHT && mom5 < -MOM_THRESHOLD) signal = '📉FADE';
      else if (volR > VOL_RATIO_MIN && Math.abs(mom5) > MOM_THRESHOLD) signal = '⚡SPIKE';

      rows.push({ symbol: sym, price, change_pct: chg, rsi, mom5, vol_ratio: volR, signal, arrow, ema: emaVal, atr: atrVal, adx: adxVal });
    }

    const bc = getBoardCycle();
    incBoardCycle();
    const boardData = { rows, ts, tracked: usdt.length, cycle: bc };

    writeFileSync(LIVE_DATA_FILE, JSON.stringify(boardData, null, 2));

    // Signal entry
    let positions;
    try { positions = await getPositions(); } catch { positions = null; }
    if (!Array.isArray(positions)) throw new Error('Positions unavailable');
    const openSyms = new Set((positions || []).filter(p => parseFloat(p.positionAmt || 0) !== 0).map(p => p.symbol));
    let openCount = openSyms.size;

    const btcMacro = await getBTCMacro();
    const hot = rows.filter(r => r.signal).length;
    const balance = Number(accBal?.availableBalance) || 0;

    // ── Draw dashboard (fixed rows), entries print on the first line below it ──────────────
    const { endRow: dashboardEndRow } = renderDashboard({
      balance,
      positions,
      btcMacro,
      cycleCount: bc,
      ts,
      tracked: usdt.length,
      hotSignals: hot,
      klinesCache,
      leverage: LEVERAGE,
    });

    process.stdout.write(`\x1b[${dashboardEndRow};0H`);

    // ── Entry loop ───────────────────────────────────────────────────────

    const candidates = usdt.slice(0, scanCount)
      .filter(([symbol]) => !openSyms.has(symbol))
      .map(([symbol, ticker]) => checkSignal(symbol, ticker, klinesCache, btcMacro))
      .filter(Boolean)
      .sort((a, b) => b.confidence - a.confidence || b.vol_ratio - a.vol_ratio);

    for (const sig of candidates) {
      if (openCount >= MAX_POSITIONS) break;
      const sym = sig.symbol;
      lastAlert[sym] = now;
      const fill = await executeEntry(sig);
      if (!fill) continue;
      const { qty, avgPrice } = fill;
      openCount++;
      const { slPrice: sl, tp1Price: tp1, tp2Price: tp2 } =
        getSlTpPrices(avgPrice, sig.signal, sig.sl_pct, sig.tp1_pct, sig.tp2_pct);

      process.stdout.write(
        `\n  \x1b[92m✓ ENTRY\x1b[0m ${sym} ${sig.signal} @ $${formatPrice(avgPrice)}  ` +
        `\x1b[90mqty\x1b[0m ${qty}  \x1b[90mconf\x1b[0m ${sig.confidence}/10\n`,
      );
      discordNotify(
        `✅ ENTRY: ${sym} ${sig.signal} — MARKET FILLED`,
        `**Price:** \`${avgPrice}\`\n**Qty:** \`${qty}\`\n**Leverage:** ${LEVERAGE}x\n**Conf:** ${sig.confidence}/10\n**RSI:** \`${sig.rsi}\` | **Mom:** \`${sig.mom5 > 0 ? '+' : ''}${sig.mom5.toFixed(2)}%\`\n**SL:** \`${sl.toFixed(4)}\` | **TP1:** \`${tp1.toFixed(4)}\` | **TP2:** \`${tp2.toFixed(4)}\``,
        sig.signal === 'LONG' ? 0x00FF00 : 0xFF4444,
      );
      await new Promise(r => setTimeout(r, 1500));
    }

    resetScanErrors();
    // ── Discord board update ────────────────────────────────────────────
    try { positions = await getPositions(); } catch { positions = null; }
    const embed = await buildBoardEmbed(boardData, positions, 'https://fapi.binance.com');
    let msgId = getBoardMsgId();
    if (msgId) {
      const result = await discordReq('PATCH', `/channels/${DISCORD_BOARD_CHANNEL_ID}/messages/${msgId}`, { content: null, embeds: [embed] });
      if (!result) msgId = null;
    }
    if (!msgId) {
      const result = await discordReq('POST', `/channels/${DISCORD_BOARD_CHANNEL_ID}/messages`, { content: null, embeds: [embed] });
      if (result?.id) {
        saveBoardMsgId(result.id);
      }
    }

  } catch (e) {
    console.log(`  [SCAN ERROR] ${e.message}`);
    healCircuitBreaker();
  }
}