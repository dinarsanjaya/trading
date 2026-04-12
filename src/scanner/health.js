import {
  HEALTH_CHECK_INTERVAL, PROXY_ERROR_THRESHOLD, SCAN_ERROR_THRESHOLD,
  AUTOPILOT_COOLDOWN, MAX_DRAWDOWN_PCT,
} from '../config/index.js';
import {
  getConsecutiveProxyErrors, setConsecutiveProxyErrors,
  getConsecutiveScanErrors, setConsecutiveScanErrors,
  getAutopilotPausedUntil,
  resetProxyErrors, resetScanErrors, pauseAutopilot, resumeAutopilot,
  getLastHealthCheck, setLastHealthCheck,
} from '../state/index.js';
import { getAccount } from '../binance/index.js';
import { discordNotify } from '../discord/index.js';

export function healProxy() {
  const err = getConsecutiveProxyErrors() + 1;
  setConsecutiveProxyErrors(err);
  if (err >= PROXY_ERROR_THRESHOLD) {
    console.log(`[SELF-HEAL] Proxy errors (${err}) >= ${PROXY_ERROR_THRESHOLD} — resetting`);
    resetProxyErrors();
    return true;
  }
  return false;
}

export function healCircuitBreaker() {
  const err = getConsecutiveScanErrors() + 1;
  setConsecutiveScanErrors(err);
  const pausedUntil = getAutopilotPausedUntil();
  if (err >= SCAN_ERROR_THRESHOLD && pausedUntil === 0) {
    const until = Date.now() + AUTOPILOT_COOLDOWN * 1000;
    pauseAutopilot(until);
    console.log(`[SELF-HEAL] Scan errors (${err}) >= ${SCAN_ERROR_THRESHOLD} — pausing autopilot for ${AUTOPILOT_COOLDOWN}s`);
    discordNotify(
      '⚠️ Autopilot PAUSED — ' + err + ' consecutive errors',
      'Autopilot will auto-resume in ~' + Math.round(AUTOPILOT_COOLDOWN / 60) + ' minutes.\nScanning continues normally.',
      0xFFAA00,
    );
    return true;
  }
  return false;
}

export async function healDrawdown(positions) {
  try {
    const acc = await getAccount();
    const usdt = acc?.find(a => a.asset === 'USDT');
    const totalBalance = usdt
      ? parseFloat(usdt.balance || 0) + parseFloat(usdt.availableBalance || 0)
      : 0;
    if (totalBalance <= 0) return false;

    const openPos = positions.filter(p => parseFloat(p.positionAmt || 0) !== 0);
    const totalPnl = openPos.reduce((s, p) => s + parseFloat(p.unRealizedProfit || 0), 0);
    const totalNotional = openPos.reduce((s, p) => {
      const amt = parseFloat(p.positionAmt || 0);
      const entry = parseFloat(p.entryPrice || 1);
      return s + Math.abs(amt) * entry;
    }, 0);

    if (totalNotional > 0) {
      const drawdownPct = (totalPnl / totalNotional) * 100;
      if (drawdownPct < MAX_DRAWDOWN_PCT) {
        console.log(`[SELF-HEAL] Drawdown alert: ${drawdownPct.toFixed(1)}% < ${MAX_DRAWDOWN_PCT}%`);
        discordNotify(
          '🚨 DRAWDOWN ALERT — ' + drawdownPct.toFixed(1) + '%',
          'Total PnL: `' + totalPnl.toFixed(2) + '`\nNotional: `' + totalNotional.toFixed(2) + '`\nBalance: `' + totalBalance.toFixed(2) + '`',
          0xFF0000,
        );
        return true;
      }
    }
  } catch {}
  return false;
}

export function healHealthCheck() {
  const now = Date.now();
  const lastCheck = getLastHealthCheck();
  if (now - lastCheck < HEALTH_CHECK_INTERVAL) return;
  setLastHealthCheck(now);

  const pausedUntil = getAutopilotPausedUntil();
  if (pausedUntil > 0 && now >= pausedUntil) {
    console.log('[SELF-HEAL] Autopilot cooldown expired — resuming');
    resumeAutopilot();
    discordNotify('✅ Autopilot RESUMED', 'Self-healing complete. Autopilot is active again.', 0x00FF00);
  }

  resetProxyErrors();
  resetScanErrors();
}