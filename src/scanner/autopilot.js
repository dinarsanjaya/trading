import {
  LEVERAGE, MAX_POSITIONS, COIN_UNIVERSE, COINS_WHITELIST, STOP_LOSS_PCT_FALLBACK,
  RISK_PER_TRADE, TP_1_RATIO, TP_2_RATIO, STOP_LOSS_ATR_MULT,
} from '../config/index.js';
import { getAccount, getPositions, setLeverage, placeOrder, calcQuantityFromRisk } from '../binance/index.js';
import { fetchKlines } from '../binance/market.js';
import { checkSignal } from './signal.js';
import { discordNotify } from '../discord/index.js';
import { latestTickers, lastAlert } from '../state/index.js';

export async function runAutopilot() {
  try {
    const acc = await getAccount();
    const usdt = acc?.find(a => a.asset === 'USDT');
    const usdtBalance = usdt ? parseFloat(usdt.availableBalance || 0) : 0;

    const positions = await getPositions().catch(() => null);
    const openCount = (positions || []).filter(p => parseFloat(p.positionAmt || 0) !== 0).length;

    console.log(`\n[AUTOPILOT] Balance: $${usdtBalance.toFixed(2)} | Positions: ${openCount}/${MAX_POSITIONS}`);
    console.log(`  Config → RISK=${(RISK_PER_TRADE * 100).toFixed(0)}% | Lev=${LEVERAGE}x | SL_ATR=${STOP_LOSS_ATR_MULT}x | TP1=${TP_1_RATIO}x | TP2=${TP_2_RATIO}x`);

    let coinsToCheck;
    if (COIN_UNIVERSE === 'whitelist') {
      coinsToCheck = Object.entries(latestTickers).filter(([s]) => COINS_WHITELIST.includes(s));
    } else if (COIN_UNIVERSE === 'top_movers') {
      coinsToCheck = Object.entries(latestTickers)
        .sort((a, b) => Math.abs(parseFloat(b[1].priceChangePercent || 0)) - Math.abs(parseFloat(a[1].priceChangePercent || 0)))
        .slice(0, 50);
    } else {
      coinsToCheck = Object.entries(latestTickers);
    }

    coinsToCheck.sort((a, b) => (parseFloat(b[1].quoteVolume || 0) || 0) - (parseFloat(a[1].quoteVolume || 0) || 0));

    for (const [sym, ticker] of coinsToCheck) {
      const currentPositions = await getPositions().catch(() => null);
      const currentOpen = (currentPositions || []).filter(p => parseFloat(p.positionAmt || 0) !== 0).map(p => p.symbol);
      if (currentOpen.length >= MAX_POSITIONS) break;
      if (currentOpen.includes(sym)) continue;

      let kl;
      try { kl = await fetchKlines(sym); } catch { continue; }
      if (!kl || kl.length < 100) continue;

      const sig = checkSignal(sym, ticker, { [sym]: kl });
      if (!sig) continue;

      const side = sig.signal === 'LONG' ? 'BUY' : 'SELL';
      try {
        await setLeverage(sym, LEVERAGE);
        const qty = await calcQuantityFromRisk(sym, usdtBalance, sig.price, sig.sl_pct || STOP_LOSS_PCT_FALLBACK, LEVERAGE);
        if (qty <= 0) continue;

        const result = await placeOrder(sym, side, 'MARKET', qty);
        if (result?.orderId) {
          const fills = result.fills || [{}];
          const avgPrice = fills[0]?.price ? parseFloat(fills[0].price) : sig.price;
          console.log(`  [ENTRY] ${sym} ${sig.signal} @ $${avgPrice} | qty=${qty} | Lev=${LEVERAGE}x | conf=${sig.confidence}/10`);
          discordNotify(
            `✅ ${sym} ${sig.signal} Opened`,
            `**Price:** \`${avgPrice}\`\n**Qty:** \`${qty}\`\n**Leverage:** ${LEVERAGE}x\n**Conf:** ${sig.confidence}/10\n**RSI:** ${sig.rsi.toFixed(0)} | **Mom:** ${sig.mom5 > 0 ? '+' : ''}${sig.mom5.toFixed(2)}%\n**BB:** ${sig.bb_position?.toFixed(2) ?? 'N/A'}`,
            sig.signal === 'LONG' ? 0x00FF00 : 0xFF4444,
          );
          await new Promise(r => setTimeout(r, 1000));
        }
      } catch (e) {
        console.log(`  [ENTRY ERROR] ${sym}: ${e.message}`);
      }

      await new Promise(r => setTimeout(r, 1500));
    }
  } catch (e) {
    console.log(`[AUTOPILOT ERROR] ${e.message}`);
  }
}