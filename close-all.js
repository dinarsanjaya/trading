import dotenv from 'dotenv';
dotenv.config();

import { getPositions, getAccount, marketClose } from './src/binance/index.js';

async function closeAll() {
  console.log('[*] Fetching positions...');
  const positions = await getPositions();
  
  if (!positions || positions.length === 0) {
    console.log('[*] No positions to close.');
    return;
  }

  const openPositions = positions.filter(p => parseFloat(p.positionAmt || 0) !== 0);
  console.log(`[*] Found ${openPositions.length} open positions`);

  if (openPositions.length === 0) {
    console.log('[*] No open positions.');
    return;
  }

  for (const p of openPositions) {
    const amt = parseFloat(p.positionAmt || 0);
    if (amt === 0) continue;
    
    const sym = p.symbol;
    const side = amt > 0 ? 'SELL' : 'BUY';
    const qty = Math.abs(amt);
    
    console.log(`[*] Closing ${sym} ${side} qty=${qty}...`);
    const result = await marketClose(sym, side, qty);
    
    if (result?.orderId) {
      const fills = result.fills || [];
      const avgFill = fills.length 
        ? fills.reduce((s, f) => s + parseFloat(f.price || 0), 0) / fills.length 
        : 0;
      console.log(`  ✅ ${sym} closed. Avg price: ${avgFill}`);
    } else {
      console.log(`  ❌ Failed to close ${sym}`);
    }
    
    await new Promise(r => setTimeout(r, 500));
  }

  // Final balance check
  const acc = await getAccount();
  const usdt = acc?.find(a => a.asset === 'USDT');
  console.log(`\n[*] Final balance: ${usdt?.availableBalance || 0} USDT`);
}

closeAll().catch(console.error);