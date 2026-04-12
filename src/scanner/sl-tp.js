import { LEVERAGE, USE_PARTIAL_TP } from '../config/index.js';
import { getPositions, marketClose } from '../binance/index.js';
import { fetchKlines, getCurrentPrice } from '../binance/market.js';
import { latestTickers } from '../state/index.js';
import { getSlTpPercentages, getSlTpPrices } from './exit-levels.js';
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

      let kl;
      try {
        kl = await fetchKlines(sym, 100);
      } catch {
        kl = null;
      }
      const { slPct, tp1Pct, tp2Pct } = getSlTpPercentages(price, kl);
      const { slPrice, tp1Price, tp2Price } = getSlTpPrices(entry, direction, slPct, tp1Pct, tp2Pct);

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