import * as ta from 'indicatorts';

export function calcRsi(prices, period = 14) {
  if (prices.length < period + 1) return 50;
  const values = ta.relativeStrengthIndex(prices, { period });
  return Array.isArray(values) ? values[values.length - 1] : values ?? 50;
}

export function calcMom(prices, bars = 5) {
  if (prices.length < bars + 1) return 0;
  return ((prices[prices.length - 1] - prices[prices.length - 1 - bars]) / prices[prices.length - 1 - bars]) * 100;
}

export function calcVolRatio(volumes) {
  if (volumes.length < 10) return 1;
  const recent = volumes.slice(-Math.min(volumes.length, 20));
  const avg = recent.reduce((s, v) => s + v, 0) / recent.length;
  return avg > 0 ? volumes[volumes.length - 1] / avg : 1;
}

export function calcEma(prices, length = 20) {
  if (prices.length < length) return null;
  const values = ta.exponentialMovingAverage(prices, { period: length });
  return Array.isArray(values) ? values[values.length - 1] : values ?? null;
}

export function calcEmaMulti(prices, lengths = [9, 21, 50]) {
  const result = {};
  for (const len of lengths) {
    if (prices.length >= len) {
      const values = ta.exponentialMovingAverage(prices, { period: len });
      result[len] = Array.isArray(values) ? values[values.length - 1] : values ?? null;
    } else {
      result[len] = null;
    }
  }
  return result;
}

export function calcAtr(prices, period = 14) {
  if (prices.length < period + 1) return null;
  const result = ta.averageTrueRange(prices, prices, prices, { period });
  const atrLine = Array.isArray(result) ? result : result?.atrLine;
  if (!atrLine || !atrLine.length) return null;
  return atrLine[atrLine.length - 1];
}

function wilderSmooth(values, period) {
  if (values.length < period) return null;
  let smoothed = values.slice(0, period).reduce((s, v) => s + v, 0) / period;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    smoothed = values[i] * k + smoothed * (1 - k);
  }
  return smoothed;
}

export function calcAdx(prices, period = 14) {
  if (prices.length < period * 2) return null;

  const trList = [];
  const posDmList = [];
  const negDmList = [];

  for (let i = 1; i < prices.length; i++) {
    const high = prices[i];
    const low = prices[i];
    const prevHigh = prices[i - 1];
    const prevLow = prices[i - 1];
    const prevClose = prices[i - 1];

    const tr = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
    const posDm = Math.max(high - prevHigh, 0) > Math.max(prevLow - low, 0)
      ? Math.max(high - prevHigh, 0) : 0;
    const negDm = Math.max(prevLow - low, 0) > Math.max(high - prevHigh, 0)
      ? Math.max(prevLow - low, 0) : 0;

    trList.push(tr);
    posDmList.push(posDm);
    negDmList.push(negDm);
  }

  if (trList.length < period) return null;

  const atr = wilderSmooth(trList, period);
  const posDmSmooth = wilderSmooth(posDmList, period);
  const negDmSmooth = wilderSmooth(negDmList, period);

  if (!atr || atr === 0) return null;

  const posDi = (posDmSmooth / atr) * 100;
  const negDi = (negDmSmooth / atr) * 100;
  const dx = posDi + negDi > 0 ? (Math.abs(posDi - negDi) / (posDi + negDi)) * 100 : 0;

  return dx;
}

export function calcMacd(prices, fast = 12, slow = 26, signal = 9) {
  if (prices.length < slow + signal) return [null, null, null];
  const macdResult = ta.macd(prices, { fast, slow, signal });
  const macdLine = Array.isArray(macdResult.macdLine)
    ? macdResult.macdLine[macdResult.macdLine.length - 1]
    : macdResult.macdLine ?? null;
  const signalLine = Array.isArray(macdResult.signalLine)
    ? macdResult.signalLine[macdResult.signalLine.length - 1]
    : macdResult.signalLine ?? null;
  const histogram = (macdLine !== null && signalLine !== null)
    ? macdLine - signalLine
    : null;
  return [macdLine, signalLine, histogram];
}

export function calcBollingerBands(prices, length = 20, numStd = 2) {
  if (prices.length < length) return [null, null, null, null];
  const result = ta.bollingerBands(prices, { period: length, standardDeviation: numStd });
  const upper = Array.isArray(result.upper) ? result.upper[result.upper.length - 1] : result.upper ?? null;
  const middle = Array.isArray(result.middle) ? result.middle[result.middle.length - 1] : result.middle ?? null;
  const lower = Array.isArray(result.lower) ? result.lower[result.lower.length - 1] : result.lower ?? null;
  const price = prices[prices.length - 1];
  const bandRange = upper - lower;
  const position = bandRange > 0 ? (price - lower) / bandRange : 0.5;
  return [upper, middle, lower, position];
}

export function isBullishCandle(opens, closes) {
  if (opens.length < 2 || closes.length < 2) return true;
  return closes[closes.length - 1] > opens[opens.length - 1];
}

export function volumeSpike(volumes, threshold = 2.0) {
  if (volumes.length < 20) return [false, true];
  const avg = volumes.slice(-20).reduce((s, v) => s + v, 0) / 20;
  return [volumes[volumes.length - 1] > avg * threshold, true];
}

export function parseKlines(klines) {
  const highs = klines.map(k => parseFloat(k[2]));
  const lows = klines.map(k => parseFloat(k[3]));
  const closes = klines.map(k => parseFloat(k[4]));
  const volumes = klines.map(k => parseFloat(k[5]));
  const opens = klines.map(k => parseFloat(k[1]));
  return { highs, lows, closes, volumes, opens };
}

/** ATR from real OHLC (Binance klines). Prefer over calcAtr(closes) for SL/TP distance on 1m data. */
export function calcAtrFromKlines(klines, period = 14) {
  if (!klines?.length || klines.length < period + 1) return null;
  const { highs, lows, closes } = parseKlines(klines);
  const result = ta.averageTrueRange(highs, lows, closes, { period });
  const atrLine = Array.isArray(result) ? result : result?.atrLine;
  if (!atrLine || !atrLine.length) return null;
  return atrLine[atrLine.length - 1];
}