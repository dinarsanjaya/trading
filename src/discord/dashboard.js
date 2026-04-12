import { MAX_POSITIONS } from '../config/index.js';

/** Terminal row (1-based) where the live dashboard is drawn — below startup banner (rows 1–4). */
export const DASHBOARD_START_ROW = 5;

let lastDashboardEndRow = DASHBOARD_START_ROW + 14;

export function getDashboardEndRow() {
  return lastDashboardEndRow;
}

const F = {
  r: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[91m',
  green: '\x1b[92m',
  yellow: '\x1b[93m',
  blue: '\x1b[94m',
  magenta: '\x1b[95m',
  cyan: '\x1b[96m',
  white: '\x1b[97m',
  gray: '\x1b[90m',
};

function blankLine() {
  return F.dim + '  ' + '─'.repeat(62) + F.r;
}

function padL(str, len) {
  const s = String(str);
  return s.length >= len ? s.slice(0, len) : ' '.repeat(len - s.length) + s;
}

function padR(str, len) {
  const s = String(str);
  return s.length >= len ? s.slice(0, len) : s + ' '.repeat(len - s.length);
}

function trunc(str, len) {
  const s = String(str);
  return s.length > len ? s.slice(0, len - 1) + '…' : s;
}

export function renderDashboard({ balance, positions, btcMacro, cycleCount, ts, tracked, hotSignals }) {
  const openPos = (positions || []).filter(p => parseFloat(p.positionAmt || 0) !== 0);
  const openCount = openPos.length;
  const totalUpnl = openPos.reduce((s, p) => s + parseFloat(p.unRealizedProfit || 0), 0);

  const lines = [];

  lines.push(`${F.cyan}${F.bold}  ╔${'═'.repeat(62)}╗${F.r}`);
  lines.push(`${F.cyan}${F.bold}  ║${F.white}${padR(' 🐤 PROFESSOR MODE', 62)}${F.cyan}║${F.r}`);
  lines.push(`${F.cyan}${F.bold}  ╚${'═'.repeat(62)}╝${F.r}`);

  const posStatus = openCount > 0
    ? `${F.green}pos ${openCount}/${MAX_POSITIONS}${F.r}`
    : `${F.dim}pos 0/${MAX_POSITIONS}${F.r}`;
  lines.push(`  ${F.bold}#${cycleCount}${F.r}  ${ts}  ${tracked} coins  ${hotSignals > 0 ? F.yellow : F.dim}${hotSignals} signals${F.r}  ${posStatus}`);
  lines.push(blankLine());

  if (openCount === 0) {
    lines.push(`${F.dim}  No open positions — waiting for signal…${F.r}`);
  } else {
    lines.push(`${F.bold}${F.dim}  ${padL('SYMBOL', 11)}  ${padL('DIR', 5)}  ${padL('ENTRY', 11)}  ${padL('CURRENT', 11)}  ${padL('QTY', 9)}  ${padL('uPnL', 10)}${F.r}`);
    lines.push(blankLine());
    for (const p of openPos) {
      const amt = parseFloat(p.positionAmt || 0);
      const entry = parseFloat(p.entryPrice || 0);
      const mark = parseFloat(p.markPrice || 0);
      const upnl = parseFloat(p.unRealizedProfit || 0);
      const dir = amt > 0 ? 'LONG' : 'SHORT';

      const symC = F.bold + F.white;
      const dirC = dir === 'LONG' ? F.green : F.red;
      const pnlC = upnl >= 0 ? F.green : F.red;
      const pnlStr = (upnl >= 0 ? '+' : '') + '$' + upnl.toFixed(2);

      lines.push(
        `  ${symC}${padL(trunc(p.symbol, 11), 11)}${F.r}` +
        `  ${dirC}${padL(dir, 5)}${F.r}` +
        `  ${F.white}${padL('$' + entry.toFixed(4), 11)}${F.r}` +
        `  ${F.white}${padL('$' + mark.toFixed(4), 11)}${F.r}` +
        `  ${F.cyan}${padL(Math.abs(amt).toFixed(4), 9)}${F.r}` +
        `  ${pnlC}${padL(pnlStr, 10)}${F.r}`
      );
    }
  }

  lines.push(blankLine());

  const upnlColor = totalUpnl >= 0 ? F.green : F.red;
  const upnlStr = (totalUpnl >= 0 ? '+' : '') + '$' + totalUpnl.toFixed(2);
  lines.push(`  ${F.dim}Balance:${F.r}  ${F.bold}${'$' + balance.toFixed(2)}${F.r} USDT    ${F.dim}uPnL:${F.r}  ${upnlColor}${upnlStr}${F.r}`);

  if (btcMacro) {
    const biasStr = btcMacro.bias === 'BTC_BULL' ? '🟢 BULL' : btcMacro.bias === 'BTC_BEAR' ? '🔴 BEAR' : '⚪ NEUTRAL';
    const biasC = btcMacro.bias === 'BTC_BULL' ? F.green : btcMacro.bias === 'BTC_BEAR' ? F.red : F.gray;
    const momC = btcMacro.mom > 0 ? F.green : F.red;
    const rsiC = btcMacro.rsi >= 65 ? F.red : btcMacro.rsi <= 45 ? F.green : F.white;
    lines.push(`  ${F.dim}BTC:${F.r}  ${biasC}${biasStr}${F.r}  ${F.dim}Mom:${F.r}  ${momC}${(btcMacro.mom > 0 ? '+' : '') + btcMacro.mom.toFixed(2)}%${F.r}  ${F.dim}RSI:${F.r}  ${rsiC}${btcMacro.rsi.toFixed(0)}${F.r}  ${F.dim}ADX:${F.r}  ${F.white}${btcMacro.adx?.toFixed(0) || 'N/A'}${F.r}`);
  }

  lines.push('');

  const output = lines.join('\n') + '\n';
  lastDashboardEndRow = DASHBOARD_START_ROW + lines.length;

  process.stdout.write(`\x1b[${DASHBOARD_START_ROW};0H`);
  process.stdout.write(output);
  return { endRow: lastDashboardEndRow };
}

export function clearDashboard() {
  process.stdout.write('\x1b[2J\x1b[H');
}
