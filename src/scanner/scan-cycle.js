import { writeFileSync } from 'fs';
import {
  COIN_UNIVERSE, COINS_WHITELIST, MIN_VOLUME_24H, MAX_POSITIONS,
  RSI_OVERSOLD, RSI_OVERBOUGHT, MOM_THRESHOLD, VOL_RATIO_MIN,
  USE_EMA_FILTER, EMA_LENGTH, USE_DYNAMIC_SL, STOP_LOSS_PCT, STOP_LOSS_PCT_FALLBACK,
  TAKE_PROFIT_PCT, LEVERAGE, LIVE_DATA_FILE, RISK_PER_TRADE,
  TP_1_RATIO, TP_2_RATIO, STOP_LOSS_ATR_MULT,
} from '../config/index.js';
import { fetchAllTickers, fetchKlines, getPositions, setLeverage, placeOrder, calcQuantityFromRisk } from '../binance/index.js';
import { getAccount } from '../binance/account.js';
import {
  calcRsi, calcMom, calcVolRatio, calcEma, calcEmaMulti, calcAtr, calcAdx,
  calcBollingerBands, parseKlines,
} from '../indicators/index.js';
import { checkSignal, isHighImpactNewsTime } from './signal.js';
import { discordNotify, discordReq, buildBoardEmbed } from '../discord/index.js';
import { getBoardMsgId, saveBoardMsgId } from '../state/index.js';
import {
  latestTickers, tickerHistory, lastAlert, getBoardCycle, incBoardCycle,
} from '../state/index.js';
import { healCircuitBreaker, healDrawdown } from './health.js';
import { DISCORD_BOARD_CHANNEL_ID } from '../config/index.js';
import { renderDashboard } from '../discord/dashboard.js';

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
    const closes = kl.map(k => parseFloat(k[4]));
    const mom = calcMom(closes, 5);
    const rsi = calcRsi(closes);
    const adx = calcAdx(closes);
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
    let accBal = {};
    let openPosCheck = true;
    try {
      const acc = await getAccount();
      accBal = acc?.find(a => a.asset === 'USDT') || {};
      openPosCheck = true;
    } catch {
      accBal = {};
      openPosCheck = false;
    }

    const allTickers = await fetchAllTickers();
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
        const closes = kl.map(k => parseFloat(k[4]));
        const volumes = kl.map(k => parseFloat(k[5]));
        rsi = calcRsi(closes);
        mom5 = calcMom(closes, 5);
        volR = calcVolRatio(volumes);
        if (USE_EMA_FILTER) emaVal = calcEma(closes, EMA_LENGTH);
        if (USE_DYNAMIC_SL) atrVal = calcAtr(closes);
        adxVal = calcAdx(closes);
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
    const openSyms = new Set((positions || []).filter(p => parseFloat(p.positionAmt || 0) !== 0).map(p => p.symbol));
    let openCount = openSyms.size;

    const btcMacro = await getBTCMacro();
    const hot = rows.filter(r => r.signal).length;
    const balance = parseFloat(accBal.availableBalance || accBal.balance || 0);

    // ── Draw dashboard (fixed rows), entries print on the first line below it ──────────────
    const { endRow: dashboardEndRow } = renderDashboard({
      balance, positions, btcMacro, cycleCount: bc, ts, tracked: usdt.length, hotSignals: hot,
    });

    process.stdout.write(`\x1b[${dashboardEndRow};0H`);

    // ── Entry loop ───────────────────────────────────────────────────────
    let entriesThisCycle = 0;
    for (const [sym, ticker] of usdt.slice(0, scanCount)) {
      if (openCount >= MAX_POSITIONS) break;
      if (openSyms.has(sym)) continue;

      const sig = checkSignal(sym, ticker, klinesCache, btcMacro);
      if (!sig) continue;

      lastAlert[sym] = now;

      const slPctEntry = sig.sl_pct || STOP_LOSS_PCT_FALLBACK;
      const tp1Pct = sig.tp1_pct || TAKE_PROFIT_PCT;
      const tp2Pct = sig.tp2_pct || TAKE_PROFIT_PCT * 2;

      const sl = sig.signal === 'LONG' ? sig.price * (1 - slPctEntry / 100) : sig.price * (1 + slPctEntry / 100);
      const tp1 = sig.signal === 'LONG' ? sig.price * (1 + tp1Pct / 100) : sig.price * (1 - tp1Pct / 100);
      const tp2 = sig.signal === 'LONG' ? sig.price * (1 + tp2Pct / 100) : sig.price * (1 - tp2Pct / 100);

      const side = sig.signal === 'LONG' ? 'BUY' : 'SELL';

      try {
        await setLeverage(sym, LEVERAGE);
        const qty = await calcQuantityFromRisk(sym, balance || 4000, sig.price, slPctEntry, LEVERAGE);
        if (qty <= 0) continue;

        const result = await placeOrder(sym, side, 'MARKET', qty);
        if (result?.orderId) {
          openCount++;
          openSyms.add(sym);
          entriesThisCycle++;
          const fills = result.fills || [{}];
          const avgPrice = fills[0]?.price ? parseFloat(fills[0].price) : sig.price;

          process.stdout.write(
            `\n  \x1b[92m➤ ${entriesThisCycle}. ${sym} ${sig.signal}\x1b[0m @ $${avgPrice}` +
            `  \x1b[90m|\x1b[0m Qty ${qty}  \x1b[90m|\x1b[0m Lev ${LEVERAGE}x  \x1b[90m|\x1b[0m Conf ${sig.confidence}` +
            `\n             RSI ${sig.rsi}  \x1b[90m|\x1b[0m Mom ${sig.mom5 > 0 ? '+' : ''}${sig.mom5.toFixed(2)}%  \x1b[90m|\x1b[0m Vol ${sig.vol_ratio}` +
            `\n             SL ${sl.toFixed(4)}  TP1 ${tp1.toFixed(4)}  TP2 ${tp2.toFixed(4)}\n`
          );

          discordNotify(
            `✅ ENTRY: ${sym} ${sig.signal} — MARKET FILLED`,
            `**Price:** \`${avgPrice}\`\n**Qty:** \`${qty}\`\n**Leverage:** ${LEVERAGE}x\n**Conf:** ${sig.confidence}/10\n**RSI:** \`${sig.rsi}\` | **Mom:** \`${sig.mom5 > 0 ? '+' : ''}${sig.mom5.toFixed(2)}%\`\n**SL:** \`${sl.toFixed(4)}\` | **TP1:** \`${tp1.toFixed(4)}\` | **TP2:** \`${tp2.toFixed(4)}\``,
            sig.signal === 'LONG' ? 0x00FF00 : 0xFF4444,
          );
        } else {
          process.stdout.write(`\n  \x1b[91m❌ FAILED:\x1b[0m ${sym} ${sig.signal} — no fill\n`);
          discordNotify(`❌ ORDER FAILED: ${sym} ${sig.signal}`, `**Price:** \`${sig.price}\`\n**Conf:** ${sig.confidence}/9\n**Status:** Order not filled`, 0xFF4444);
        }
      } catch (e) {
        process.stdout.write(`\n  \x1b[91m❌ ERROR:\x1b[0m ${sym} — ${e.message}\n`);
      }

      await new Promise(r => setTimeout(r, 1500));
    }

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