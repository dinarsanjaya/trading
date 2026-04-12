import {
  RSI_OVERSOLD, RSI_OVERBOUGHT, MOM_THRESHOLD, VOL_RATIO_MIN, CONF_ALERT,
  STOP_LOSS_PCT, TAKE_PROFIT_PCT, USE_DYNAMIC_SL, STOP_LOSS_ATR_MULT, STOP_LOSS_PCT_FALLBACK,
  TP_1_RATIO, TP_2_RATIO, TP1_MIN_PCT, TP2_MIN_PCT,
} from '../config/index.js';
import {
  calcRsi, calcMom, calcVolRatio, calcEma, calcEmaMulti, calcAtrFromKlines, calcAdx,
  calcMacd, calcBollingerBands, parseKlines,
} from '../indicators/index.js';
import { lastAlert } from '../state/index.js';

const ALERT_COOLDOWN = 90;
const HIGH_IMPACT_FOMC = new Set(['3-14', '3-15', '6-14', '6-15', '9-14', '9-15', '12-14', '12-15']);

function isHighImpactNewsTime() {
  const now = new Date();
  const utcHour = now.getUTCHours();
  const utcMin = now.getUTCMinutes();
  const utcDay = now.getUTCDay();
  const utcMonth = now.getUTCMonth() + 1;
  const utcDate = now.getUTCDate();

  // NFP: first Friday of month, 13:00-16:00 UTC
  if (utcDay === 5 && utcDate <= 7 && utcHour >= 13 && utcHour < 16) {
    return 'NFP';
  }

  // FOMC: skip 14:45-16:00 UTC on meeting months
  const key = `${utcMonth}-${utcHour}`;
  if (HIGH_IMPACT_FOMC.has(key) && utcMin >= 45) return 'FOMC';
  if (utcHour === 15 && utcMin <= 30 && [3, 6, 9, 12].includes(utcMonth)) {
    return 'FOMC';
  }

  return null;
}

export function checkSignal(sym, ticker, klinesData, btcMacro = null) {
  const now = Date.now() / 1000;
  if (lastAlert[sym] && now - lastAlert[sym] < ALERT_COOLDOWN) return null;

  const kl = klinesData[sym];
  if (!kl || kl.length < 100) return null;

  const { highs, lows, closes, volumes, opens } = parseKlines(kl);
  const price = parseFloat(ticker.lastPrice || closes[closes.length - 1]);
  const changePct = parseFloat(ticker.priceChangePercent || 0);

  const rsi = calcRsi(closes);
  const mom5 = calcMom(closes, 5);
  const volRatio = calcVolRatio(volumes);
  const atr = calcAtrFromKlines(kl);
  const adx = calcAdx(closes);
  const [macdLine, signalLine, histogram] = calcMacd(closes);
  const [bbUpper, bbMiddle, bbLower, bbPosition] = calcBollingerBands(closes);
  const emaMulti = calcEmaMulti(closes, [9, 21, 50]);
  const ema9 = emaMulti[9];
  const ema21 = emaMulti[21];
  const ema50 = emaMulti[50];

  // ADX filter: ranging market skip
  if (adx !== null && adx < 25) return null;

  const newsEvent = isHighImpactNewsTime();

  let bullScore = 0;
  let bearScore = 0;

  // RSI scoring
  if (rsi < 30) bullScore += 3;
  else if (rsi < 40) bullScore += 2;
  else if (rsi < 45) bullScore += 1;

  if (rsi > 70) bearScore += 3;
  else if (rsi > 60) bearScore += 2;
  else if (rsi > 55) bearScore += 1;

  // MACD histogram scoring
  if (histogram !== null && histogram > 0) bullScore += 2;
  else if (histogram !== null && histogram < 0) bearScore += 2;

  // EMA alignment scoring
  if (ema9 !== null && ema21 !== null && ema50 !== null) {
    if (ema9 > ema21 && ema21 > ema50) bullScore += 3;
    else if (ema9 < ema21 && ema21 < ema50) bearScore += 3;
  }

  // Bollinger position scoring
  if (bbPosition !== null) {
    if (bbPosition < 0.2) bullScore += 2;
    else if (bbPosition > 0.8) bearScore += 2;
  }

  // Volume spike scoring
  if (volRatio > 2.0) {
    const isGreen = closes[closes.length - 1] > opens[opens.length - 1];
    if (isGreen) bullScore += 1;
    else bearScore += 1;
  }

  // Momentum scoring
  if (mom5 > 2.0) bullScore += 1;
  else if (mom5 < -2.0) bearScore += 1;

  // Signal decision
  const diff = bullScore - bearScore;
  let signal, confidence;

  if (bullScore >= 3 && diff >= 1) {
    signal = 'LONG';
    confidence = Math.min(5 + diff, 10);
  } else if (bearScore >= 3 && diff <= -1) {
    signal = 'SHORT';
    confidence = Math.min(5 + Math.abs(diff), 10);
  } else if (diff >= 1) {
    signal = 'LEAN_LONG';
    confidence = 6;
  } else if (diff <= -1) {
    signal = 'LEAN_SHORT';
    confidence = 6;
  } else {
    signal = rsi < 50 ? 'RSI_BULL' : 'RSI_BEAR';
    confidence = 5;
  }

  // BTC macro bias
  if (btcMacro?.bias === 'BTC_BULL' && signal === 'SHORT') {
    confidence = Math.max(6, confidence - 2);
  } else if (btcMacro?.bias === 'BTC_BEAR' && signal === 'LONG') {
    confidence = Math.max(6, confidence - 2);
  }

  // News cooldown
  if (newsEvent && confidence < 8) return null;

  // Autopilot entry filter
  if (!['LONG', 'SHORT'].includes(signal)) return null;
  if (confidence < CONF_ALERT) return null;

  // SL/TP percentages
  let slPct, tp1Pct, tp2Pct;
  if (atr !== null && atr > 0) {
    const atrPct = (atr / price) * 100;
    slPct = Math.max(atrPct * STOP_LOSS_ATR_MULT, STOP_LOSS_PCT_FALLBACK);
    tp1Pct = Math.max(atrPct * TP_1_RATIO, TP1_MIN_PCT);
    tp2Pct = Math.max(atrPct * TP_2_RATIO, TP2_MIN_PCT);
  } else {
    slPct = STOP_LOSS_PCT;
    tp1Pct = TAKE_PROFIT_PCT;
    tp2Pct = TAKE_PROFIT_PCT * 2;
  }

  return {
    symbol: sym,
    signal,
    price,
    change_pct: changePct,
    confidence,
    rsi: Math.round(rsi * 10) / 10,
    mom5: Math.round(mom5 * 100) / 100,
    vol_ratio: Math.round(volRatio * 100) / 100,
    atr,
    adx: adx !== null ? Math.round(adx * 10) / 10 : null,
    bullScore,
    bearScore,
    sl_pct: slPct,
    tp1_pct: tp1Pct,
    tp2_pct: tp2Pct,
    ema9,
    ema21,
    ema50,
    macd_hist: histogram,
    bb_position: bbPosition,
  };
}

export { isHighImpactNewsTime };