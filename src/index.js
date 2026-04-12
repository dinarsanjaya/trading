import {
  LEVERAGE, MAX_POSITIONS, RISK_PER_TRADE,
  SCAN_INTERVAL,
} from './config/index.js';
import { scanCycle, checkSLTP, healHealthCheck } from './scanner/index.js';
import { clearDashboard } from './discord/dashboard.js';

console.clear();
console.log('\n  \x1b[96m\x1b[1m🐤 PROFESSOR MODE\x1b[0m');
console.log('  \x1b[2m─────────────────────────────────────────────────\x1b[0m');
console.log(`  Lev: ${LEVERAGE}x  |  Max Pos: ${MAX_POSITIONS}  |  Risk: ${(RISK_PER_TRADE * 100).toFixed(0)}%  |  Scan: ${SCAN_INTERVAL}s\n`);

let running = true;

async function mainLoop() {
  while (running) {
    const loopStart = Date.now();

    try {
      await scanCycle();
      healHealthCheck();
      await checkSLTP();

      const elapsed = Date.now() - loopStart;
      const sleepTime = Math.max(1000, SCAN_INTERVAL * 1000 - elapsed);
      await new Promise(r => setTimeout(r, sleepTime));

    } catch (e) {
      console.log(`[MAIN ERROR] ${e.message}`);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}

process.on('SIGINT', () => {
  console.log('\n\n  Shutting down…\n');
  running = false;
  clearDashboard();
  setTimeout(() => process.exit(0), 500);
});

mainLoop();