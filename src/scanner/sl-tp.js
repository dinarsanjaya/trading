import { USE_PARTIAL_TP } from '../config/index.js';
import { getPositions, marketClose } from '../binance/index.js';
import { floorQuantity } from '../binance/orders.js';
import { fetchKlines, getCurrentPrice, getMarketRules } from '../binance/market.js';
import { getSlTpPercentages } from './exit-levels.js';
import { getPlan, startPlan, exitAction, markPartial, prunePlans } from './exit-state.js';
import { discordNotify } from '../discord/index.js';
import { getDashboardEndRow } from '../discord/dashboard.js';

async function checkPosition(position) {
  const { symbol } = position;
  const amount = Number(position.positionAmt);
  const entry = Number(position.entryPrice);
  if (!Number.isFinite(amount) || !amount || !Number.isFinite(entry) || entry <= 0) return;
  const direction = amount > 0 ? 'LONG' : 'SHORT';
  let plan = getPlan(symbol, entry, direction);
  if (!plan) {
    const klines = await fetchKlines(symbol);
    const { slPct, tp1Pct, tp2Pct } = getSlTpPercentages(entry, klines);
    plan = startPlan(symbol, entry, direction, slPct, tp1Pct, tp2Pct);
  }

  const price = await getCurrentPrice(symbol) ?? Number(position.markPrice);
  if (!Number.isFinite(price) || price <= 0) return;
  const level = exitAction(plan, price, USE_PARTIAL_TP);
  if (!level) return;

  const size = Math.abs(amount);
  const rules = await getMarketRules(symbol);
  const qty = floorQuantity(level === 'TP1' ? size / 2 : size, rules);
  if (!qty) return;
  const result = await marketClose(symbol, amount > 0 ? 'SELL' : 'BUY', qty);
  if (!result?.orderId || result.status !== 'FILLED') {
    console.error('[SLTP] Unconfirmed close', symbol, level);
    return;
  }
  if (level === 'TP1') markPartial(plan);
  const exit = Number(result.avgPrice) || price;
  const filled = Number(result.executedQty) || qty;
  const gross = Math.sign(amount) * (exit - entry) * filled;
  const message = `${symbol} ${direction} ${level} | Qty ${filled} | Exit ${exit} | Gross PnL ${gross.toFixed(4)}`;
  process.stdout.write(`\x1b[${getDashboardEndRow()};0H\x1b[0J${message}\n`);
  discordNotify(`${symbol} ${level}`, message, gross >= 0 ? 0x00FF00 : 0xFF4444);
}

export async function checkSLTP() {
  const positions = await getPositions();
  if (!Array.isArray(positions)) return;
  prunePlans(positions);
  for (const position of positions) {
    try {
      await checkPosition(position);
    } catch (error) {
      console.error('[SLTP]', position.symbol, error.message);
    }
  }
}
