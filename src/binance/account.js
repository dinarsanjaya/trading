import { request, setLeverageWithRetry } from './client.js';
import { LEVERAGE } from '../config/index.js';

export async function getAccount() {
  return request('GET', '/fapi/v2/balance');
}

export async function getPositions() {
  return request('GET', '/fapi/v2/positionRisk');
}

export async function setLeverage(symbol, lev = LEVERAGE) {
  return setLeverageWithRetry(symbol, lev);
}

export async function hasPosition(symbol) {
  const positions = await getPositions();
  if (!positions) return null;
  return positions.find(
    p => p.symbol === symbol && parseFloat(p.positionAmt) !== 0
  ) || null;
}

export async function countOpenPositions(positions) {
  let count = 0;
  for (const p of positions || []) {
    if (parseFloat(p.positionAmt) !== 0) count++;
  }
  return count;
}