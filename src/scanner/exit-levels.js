import {
  STOP_LOSS_PCT_FALLBACK, TAKE_PROFIT_PCT, TP_1_RATIO, TP_2_RATIO, STOP_LOSS_ATR_MULT,
} from '../config/index.js';
import { calcAtr } from '../indicators/index.js';

export function getSlTpPercentages(price, klines) {
  let slPct; let tp1Pct; let tp2Pct;
  try {
    if (klines?.length >= 100) {
      const closes = klines.map(k => parseFloat(k[4]));
      const atr = calcAtr(closes);
      if (atr) {
        const atrPct = (atr / price) * 100;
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
  return { slPct, tp1Pct, tp2Pct };
}

export function getSlTpPrices(entry, direction, slPct, tp1Pct, tp2Pct) {
  if (direction === 'LONG') {
    return {
      slPrice: entry * (1 - slPct / 100),
      tp1Price: entry * (1 + tp1Pct / 100),
      tp2Price: entry * (1 + tp2Pct / 100),
    };
  }
  return {
    slPrice: entry * (1 + slPct / 100),
    tp1Price: entry * (1 - tp1Pct / 100),
    tp2Price: entry * (1 - tp2Pct / 100),
  };
}
