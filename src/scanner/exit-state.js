import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { getSlTpPrices } from './exit-levels.js';

const file = '.exit-state.json';
const plans = new Map();
if (existsSync(file)) {
  try {
    for (const [symbol, plan] of JSON.parse(readFileSync(file, 'utf8'))) {
      if ([plan.entry, plan.slPrice, plan.tp1Price, plan.tp2Price].every(n => Number.isFinite(n) && n > 0)) {
        plans.set(symbol, plan);
      }
    }
  } catch {
    console.error('Cannot read exit state, rebuilding from open positions');
  }
}

function save() {
  try {
    writeFileSync(file + '.tmp', JSON.stringify([...plans]));
    renameSync(file + '.tmp', file);
  } catch {
    console.error('Exit state is only available in memory');
  }
}

export function getPlan(symbol, entry, direction) {
  const plan = plans.get(symbol);
  return plan?.entry === entry && plan.direction === direction ? plan : null;
}

export function startPlan(symbol, entry, direction, slPct, tp1Pct, tp2Pct) {
  const levels = getSlTpPrices(entry, direction, slPct, tp1Pct, tp2Pct);
  const plan = { entry, direction, ...levels, partial: false };
  plans.set(symbol, plan);
  save();
  return plan;
}

export function prunePlans(positions) {
  const open = new Set(positions.filter(p => Number(p.positionAmt) !== 0).map(p => p.symbol));
  const before = plans.size;
  for (const symbol of plans.keys()) {
    if (!open.has(symbol)) plans.delete(symbol);
  }
  if (before !== plans.size) save();
}

export function markPartial(plan) {
  plan.partial = true;
  plan.slPrice = plan.entry;
  save();
}

export function exitAction(plan, price, partialEnabled) {
  const sign = plan.direction === 'LONG' ? 1 : -1;
  if (sign * (price - plan.slPrice) <= 0) return 'SL';
  if (sign * (price - plan.tp2Price) >= 0) return 'TP2';
  if (!plan.partial && sign * (price - plan.tp1Price) >= 0) {
    return partialEnabled ? 'TP1' : 'TP';
  }
  return null;
}
