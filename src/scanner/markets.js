import { COIN_UNIVERSE, COINS_WHITELIST, MIN_VOLUME_24H } from '../config/index.js';
import { calcRsi, calcMom, calcAdx, parseKlines } from '../indicators/index.js';

export function selectMarkets(allTickers) {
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

  return usdt;
}

export function btcMacroFromCandles(kl) {
  const { highs, lows, closes } = parseKlines(kl);
  const mom = calcMom(closes, 5);
  const rsi = calcRsi(closes);
  const adx = calcAdx(closes, 14, highs, lows);
  let bias = 'NEUTRAL';
  if (mom > 0.5 && rsi > 60) bias = 'BTC_BULL';
  else if (mom < -0.5 && rsi < 40) bias = 'BTC_BEAR';
  return { mom, rsi, adx, bias };
}
