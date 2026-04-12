import { writeFileSync, readFileSync, existsSync } from 'fs';
import { BOARD_MSG_FILE } from '../config/index.js';

export const latestTickers = {};
export const tickerHistory = {};
export const lastAlert = {};

let _boardCycle = 0;
let _consecutiveProxyErrors = 0;
let _consecutiveScanErrors = 0;
let _autopilotPausedUntil = 0;
let _lastHealthCheck = 0;

export function getBoardCycle() { return _boardCycle; }
export function incBoardCycle() { _boardCycle++; }

export function getConsecutiveProxyErrors() { return _consecutiveProxyErrors; }
export function setConsecutiveProxyErrors(v) { _consecutiveProxyErrors = v; }

export function getConsecutiveScanErrors() { return _consecutiveScanErrors; }
export function setConsecutiveScanErrors(v) { _consecutiveScanErrors = v; }

export function getAutopilotPausedUntil() { return _autopilotPausedUntil; }
export function setAutopilotPausedUntil(v) { _autopilotPausedUntil = v; }

export function getLastHealthCheck() { return _lastHealthCheck; }
export function setLastHealthCheck(v) { _lastHealthCheck = v; }

export function getBoardMsgId() {
  try {
    if (existsSync(BOARD_MSG_FILE)) {
      const data = JSON.parse(readFileSync(BOARD_MSG_FILE, 'utf8'));
      return data.msgId || null;
    }
  } catch {}
  return null;
}

export function saveBoardMsgId(msgId) {
  try {
    writeFileSync(BOARD_MSG_FILE, JSON.stringify({ msgId }, null, 2));
  } catch (e) {
    console.log(`[STATE] Failed to save board msg id: ${e.message}`);
  }
}

export function resetProxyErrors() {
  _consecutiveProxyErrors = 0;
}

export function recordScanError() {
  _consecutiveScanErrors++;
}

export function resetScanErrors() {
  _consecutiveScanErrors = 0;
}

export function pauseAutopilot(until) {
  _autopilotPausedUntil = until;
}

export function resumeAutopilot() {
  _autopilotPausedUntil = 0;
  _consecutiveScanErrors = 0;
}

export function isAutopilotPaused() {
  return _autopilotPausedUntil > 0 && Date.now() < _autopilotPausedUntil;
}