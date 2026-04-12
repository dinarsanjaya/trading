import {
  LEVERAGE, STOP_LOSS_PCT, TAKE_PROFIT_PCT, STOP_LOSS_PCT_FALLBACK, USE_PARTIAL_TP,
  TP_1_RATIO, TP_2_RATIO, STOP_LOSS_ATR_MULT,
} from '../config/index.js';
import { getPositions, marketClose } from '../binance/index.js';
import { fetchKlines, getCurrentPrice } from '../binance/market.js';
import { calcAtr } from '../indicators/index.js';
import { latestTickers } from '../state/index.js';
import { discordNotify } from '../discord/index.js';
import { getDashboardEndRow } from '../discord/dashboard.js';

const SLTP_DEBUG = process.env.DEBUG_SLTP === '1';

function sltpDbg(...args) {
  if (SLTP_DEBUG) console.log(...args);
}

/** Print multi-line activity below the fixed dashboard so logs do not overwrite the table. */
function sltpLogBelow(msg) {
  const row = getDashboardEndRow();
  process.stdout.write(`\x1b[${row};0H\x1b[0J`);
  process.stdout.write(msg.endsWith('\n') ? msg : `${msg}\n`);
}

export async function checkSLTP() {
  try {
    const positions = await getPositions();
    if (!positions?.length) return;

    const openCount = positions.filter(p => parseFloat(p.positionAmt || 0) !== 0).length;
    sltpDbg(`[SLTP] Checking ${openCount} open positions`);

    for (const p of positions) {
      const amt = parseFloat(p.positionAmt || 0);
      if (amt === 0) continue;

      const entry = parseFloat(p.entryPrice || 0);
      const sym = p.symbol;
      const upnl = parseFloat(p.unRealizedProfit || 0);
      const direction = amt > 0 ? 'LONG' : 'SHORT';
      const side = amt > 0 ? 'SELL' : 'BUY';
      const absAmt = Math.abs(amt);

      let price = await getCurrentPrice(sym);
      if (!price) price = latestTickers[sym]?.lastPrice ? parseFloat(latestTickers[sym].lastPrice) : null;
      if (!price || price === 0) continue;

      let slPct, tp1Pct, tp2Pct;
      try {
        const kl = await fetchKlines(sym, 100);
        if (kl?.length >= 100) {
          const closes = kl.map(k => parseFloat(k[4]));
          const atr = calcAtr(closes);
          if (atr) {
            const atrPct = atr / price * 100;
            slPct = Math.max(atrPct * STOP_LOSS_ATR_MULT, STOP_LOSS_PCT_FALLBACK);
            tp1Pct = atrPct * TP_1_RATIO;
            tp2Pct = atrPct * TP_2_RATIO;
          } else {
            slPct = STOP_LOSS_PCT_FALLBACK;
            tp1Pct = TAKE_PROFIT_PCT;
            tp2Pct = TAKE_PROFIT_PCT * 2;
          }
        } else {
          slPct = STOP_LOSS_PCT_FALLBACK;
          tp1Pct = TAKE_PROFIT_PCT;
          tp2Pct = TAKE_PROFIT_PCT * 2;
        }
      } catch {
        slPct = STOP_LOSS_PCT_FALLBACK;
        tp1Pct = TAKE_PROFIT_PCT;
        tp2Pct = TAKE_PROFIT_PCT * 2;
      }

      let slPrice, tp1Price, tp2Price;
      if (direction === 'LONG') {
        slPrice = entry * (1 - slPct / 100);
        tp1Price = entry * (1 + tp1Pct / 100);
        tp2Price = entry * (1 + tp2Pct / 100);
      } else {
        slPrice = entry * (1 + slPct / 100);
        tp1Price = entry * (1 - tp1Pct / 100);
        tp2Price = entry * (1 - tp2Pct / 100);
      }

      let triggered = null;
      if (direction === 'LONG' && price <= slPrice) {
        triggered = ['SL', slPrice, price, absAmt];
      } else if (direction === 'SHORT' && price >= slPrice) {
        triggered = ['SL', slPrice, price, absAmt];
      } else if (USE_PARTIAL_TP) {
        if (direction === 'LONG' && price >= tp1Price) {
          triggered = ['TP1', tp1Price, price, absAmt / 2];
        } else if (direction === 'SHORT' && price <= tp1Price) {
          triggered = ['TP1', tp1Price, price, absAmt / 2];
        } else if (direction === 'LONG' && price >= tp2Price) {
          triggered = ['TP2', tp2Price, price, absAmt];
        } else if (direction === 'SHORT' && price <= tp2Price) {
          triggered = ['TP2', tp2Price, price, absAmt];
        }
      }

      if (!triggered) {
        if (Math.abs(upnl) > 10) {
          sltpDbg(`[SLTP] ${sym} ${direction}: price=${price.toFixed(4)} entry=${entry.toFixed(4)} sl=${slPrice.toFixed(4)} tp1=${tp1Price.toFixed(4)} tp2=${tp2Price.toFixed(4)} upnl=${upnl.toFixed(2)}`);
        }
      } else {
        const [level, levelPrice, triggerPrice, closeQty] = triggered;
        sltpDbg(`[SLTP] ${sym} ${direction} — ${level} triggered! price=${price.toFixed(4)} vs level=${levelPrice.toFixed(4)}, qty=${closeQty.toFixed(4)}`);

        const result = await marketClose(sym, side, closeQty);
        if (result?.orderId) {
          const emoji = level.startsWith('TP') ? '✅' : '❌';
          const color = level.startsWith('TP') ? 0x00FF00 : 0xFF4444;
          const levelName = level.replace('TP1', 'TP 50%').replace('TP2', 'TP 100%');

          let exitPrice = triggerPrice;
          const fills = result.fills || [];
          sltpDbg(`[SLTP] ${sym} close result: orderId=${result.orderId} fillsCount=${fills.length} triggerPrice=${triggerPrice.toFixed(6)} entry=${entry.toFixed(6)}`);
          if (fills.length > 0) {
            try {
              const totalPrice = fills.reduce((s, f) => s + parseFloat(f.price || 0), 0);
              exitPrice = totalPrice / fills.length;
              if (isNaN(exitPrice)) exitPrice = triggerPrice;
              sltpDbg(`[SLTP] ${sym} fills: ${fills.length}, avg price: ${exitPrice.toFixed(6)}`);
            } catch (e) {
              sltpDbg(`[SLTP] ${sym} fill calc error: ${e.message}`);
              exitPrice = triggerPrice;
            }
          } else {
            sltpDbg(`[SLTP] ${sym} no fills — using trigger price as exit: ${triggerPrice.toFixed(6)}`);
          }

          let realizedPnl = 0;
          if (exitPrice && entry && closeQty > 0 && !isNaN(exitPrice)) {
            const priceDiff = direction === 'LONG' ? exitPrice - entry : entry - exitPrice;
            realizedPnl = priceDiff * closeQty;
            sltpDbg(`[SLTP] ${sym} PnL calc: ${direction} | entry=${entry.toFixed(6)} exit=${exitPrice.toFixed(6)} qty=${closeQty.toFixed(4)} diff=${priceDiff.toFixed(6)} pnl=${realizedPnl.toFixed(4)}`);
          } else {
            sltpDbg(`[SLTP] ${sym} PnL skipped: exitPrice=${exitPrice} entry=${entry} closeQty=${closeQty}`);
          }

          sltpLogBelow(
            '\n' + '='.repeat(55) + '\n' +
            `${emoji} ${sym} ${levelName} HIT! Qty: ${closeQty.toFixed(4)}\n` +
            `   Entry: $${entry.toFixed(4)} | Exit: $${exitPrice.toFixed(4)} | Realized PnL: $${realizedPnl.toFixed(4)}\n` +
            '='.repeat(55) + '\n',
          );

          discordNotify(
            `${emoji} ${sym} ${levelName} Hit`,
            `**Direction:** ${direction}\n**Entry:** \`${entry.toFixed(4)}\`\n**Exit:** \`${exitPrice.toFixed(4)}\`\n**Qty:** \`${closeQty.toFixed(4)}\`\n**Realized PnL:** \`${realizedPnl.toFixed(4)}\`\n**Leverage:** ${LEVERAGE}x`,
            color,
          );
        } else {
          sltpLogBelow(`[SLTP] ${sym} close order failed: ${JSON.stringify(result?.error || result)}\n`);
        }
        await new Promise(r => setTimeout(r, 500));
      }
    }
  } catch (e) {
    console.log(`[SL/TP ERROR] ${e.message}`);
  }
}