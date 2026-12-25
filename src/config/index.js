import dotenv from 'dotenv';
import { readFileSync } from 'fs';

dotenv.config();

export const BINANCE_API_KEY = process.env.BINANCE_API_KEY || '';
export const BINANCE_API_SECRET = process.env.BINANCE_API_SECRET || '';
export const FUTURES_URL = process.env.FUTURES_URL || 'https://fapi.binance.com';

export const STOP_LOSS_PCT = parseFloat(process.env.STOP_LOSS_PCT) || 2.5;
export const TAKE_PROFIT_PCT = parseFloat(process.env.TAKE_PROFIT_PCT) || 5.0;
/** Minimum TP distance (% from entry) when using ATR-based targets — stops “instant TP” on 1m ATR. */
const _tp1Min = parseFloat(process.env.TP1_MIN_PCT);
export const TP1_MIN_PCT = Number.isFinite(_tp1Min) ? _tp1Min : TAKE_PROFIT_PCT;
const _tp2Min = parseFloat(process.env.TP2_MIN_PCT);
export const TP2_MIN_PCT = Number.isFinite(_tp2Min) ? _tp2Min : TAKE_PROFIT_PCT * 2;
export const RISK_PER_TRADE = Number(process.env.RISK_PER_TRADE ?? 0.025);
export const MAX_STOP_RISK = Number(process.env.MAX_STOP_RISK ?? 0.0025);
export const MAX_POSITIONS = Number(process.env.MAX_POSITIONS ?? 3);
export const LEVERAGE = Number(process.env.LEVERAGE ?? 20);

export const INTERVAL = parseInt(process.env.INTERVAL) || 120;
export const TIMEFRAME = process.env.TIMEFRAME || '1h';

export const COIN_UNIVERSE = process.env.COIN_UNIVERSE || 'top_movers';
export const COINS_WHITELIST = (process.env.COINS_WHITELIST || '').split(',').filter(Boolean);
export const MIN_VOLUME_24H = parseFloat(process.env.MIN_VOLUME_24H) || 10_000_000;

export const RSI_OVERSOLD = parseFloat(process.env.RSI_OVERSOLD) || 30;
export const RSI_OVERBOUGHT = parseFloat(process.env.RSI_OVERBOUGHT) || 70;
export const MOM_THRESHOLD = parseFloat(process.env.MOM_THRESHOLD) || 0.15;
export const VOL_RATIO_MIN = parseFloat(process.env.VOL_RATIO_MIN) || 1.5;
export const CONF_ALERT = parseInt(process.env.CONF_ALERT) || 7;

export const USE_DYNAMIC_SL = process.env.USE_DYNAMIC_SL === 'true';
export const STOP_LOSS_ATR_MULT = parseFloat(process.env.STOP_LOSS_ATR_MULT) || 1.5;
export const STOP_LOSS_PCT_FALLBACK = parseFloat(process.env.STOP_LOSS_PCT_FALLBACK) || 2.5;

export const USE_EMA_FILTER = process.env.USE_EMA_FILTER === 'true';
export const EMA_LENGTH = parseInt(process.env.EMA_LENGTH) || 20;

export const USE_PARTIAL_TP = process.env.USE_PARTIAL_TP !== 'false';
export const TP_1_RATIO = parseFloat(process.env.TP_1_RATIO) || 1.5;
export const TP_2_RATIO = parseFloat(process.env.TP_2_RATIO) || 3.0;

export const ENABLE_ALERTS = process.env.ENABLE_ALERTS !== 'false';
export const ALERT_ON_ENTRY = process.env.ALERT_ON_ENTRY !== 'false';
export const ALERT_ON_EXIT = process.env.ALERT_ON_EXIT !== 'false';
export const ALERT_ON_SL = process.env.ALERT_ON_SL !== 'false';
export const ALERT_ON_TP = process.env.ALERT_ON_TP !== 'false';

export const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || '';
export const DISCORD_BOARD_CHANNEL_ID = process.env.DISCORD_BOARD_CHANNEL_ID || '';
export const DISCORD_SIGNAL_CHANNEL_ID = process.env.DISCORD_SIGNAL_CHANNEL_ID || '';
export const DISCORD_SIGNAL_WEBHOOK_URL = process.env.DISCORD_SIGNAL_WEBHOOK_URL || '';
export const DISCORD_API_URL = process.env.DISCORD_API_URL || 'https://discord.com/api/v10';

export const SCAN_INTERVAL = parseInt(process.env.SCAN_INTERVAL) || 60;
export const HISTORY_CANDLES = parseInt(process.env.HISTORY_CANDLES) || 20;
export const ALERT_COOLDOWN = parseInt(process.env.ALERT_COOLDOWN) || 90;

export const HEALTH_CHECK_INTERVAL = parseInt(process.env.HEALTH_CHECK_INTERVAL) || 60;
export const PROXY_ERROR_THRESHOLD = parseInt(process.env.PROXY_ERROR_THRESHOLD) || 3;
export const SCAN_ERROR_THRESHOLD = parseInt(process.env.SCAN_ERROR_THRESHOLD) || 5;
export const AUTOPILOT_COOLDOWN = parseInt(process.env.AUTOPILOT_COOLDOWN) || 300;
export const MAX_DRAWDOWN_PCT = parseFloat(process.env.MAX_DRAWDOWN_PCT) || -10;

export const LIVE_DATA_FILE = 'live_board_data.json';
export const BOARD_MSG_FILE = 'board_msg_id.json';