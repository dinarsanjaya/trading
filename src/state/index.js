import { writeFileSync, readFileSync, existsSync, renameSync } from 'fs';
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

let boardMessage;
let pendingSave = false;

export function getBoardMsgId(channelId) {
  try {
    if (!boardMessage && existsSync(BOARD_MSG_FILE)) {
      boardMessage = JSON.parse(readFileSync(BOARD_MSG_FILE, 'utf8'));
    }
  } catch (error) {
    console.error('[STATE] Cannot read board message ID:', error.message);
    return null;
  }
  // Older installations only stored msgId. Verify it with PATCH before migrating.
  if (boardMessage?.channelId && boardMessage.channelId !== channelId) return null;
  return boardMessage?.msgId || null;
}

export function saveBoardMsgId(msgId, channelId) {
  if (!pendingSave && boardMessage?.channelId === channelId && boardMessage?.msgId === msgId) return;
  boardMessage = { channelId, msgId };
  try {
    const temporary = BOARD_MSG_FILE + '.tmp';
    writeFileSync(temporary, JSON.stringify(boardMessage, null, 2));
    renameSync(temporary, BOARD_MSG_FILE);
    pendingSave = false;
  } catch (e) {
    pendingSave = true;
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