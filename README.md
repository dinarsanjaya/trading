# 🐤 Professor Mode — Binance Futures Trading Bot

> Automated Binance Futures trading bot dengan signal scoring, dynamic SL/TP, dan self-healing circuits. Dibangun dengan Node.js ES Modules.

```
┌─────────────────────────────────────────────────────────┐
│  ╔═══════════════════════════════════════════════════╗   │
│  ║   🐤 PROFESSOR MODE                             ║   │
│  ╚═══════════════════════════════════════════════════╝   │
│                                                         │
│  #1  14:27:30  50 coins  3 signals  pos 1/20         │
│  ─────────────────────────────────────────────────────  │
│  SYMBOL       DIR    ENTRY      CURRENT    QTY     uPnL│
│  ─────────────────────────────────────────────────────  │
│  ARBUSDT      LONG   $0.8234    $0.8412    120     +$2│
│  ─────────────────────────────────────────────────────  │
│  Balance: $60.09 USDT        uPnL: +$2.14             │
│                                                         │
│  BTC: 🟢 BULL  Mom: +1.24%  RSI: 68  ADX: 51        │
└─────────────────────────────────────────────────────────┘
```

## ✨ Features

| Feature | Deskripsi |
|---------|-----------|
| **Signal Scoring** | bullScore/bearScore system — RSI, MACD, EMA alignment, Bollinger Bands, Volume spike, Momentum |
| **Dynamic SL/TP** | ATR-based stop loss & take profit — adapts ke volatilitas tiap coin |
| **Partial TP** | Exit 50% di TP1, 100% di TP2 (configurable) |
| **Self-Healing** | Auto-reset proxy errors, circuit breaker, drawdown alert |
| **Discord Board** | Live dashboard di Discord via webhook/embed |
| **Rate Limiting** | 50ms delay, 429 handling dengan exponential backoff |
| **Position Sizing** | Risk-based: `balance × RISK_PER_TRADE` |
| **BTC Macro Bias** | Kurangi LONG kalau BTC bearish, kurangi SHORT kalau BTC bullish |
| **News Filter** | Skip FOMC/NFP kecuali confidence >= 8 |
| **ANSI Dashboard** | Real-time terminal dashboard dengan warna |

## 📁 Project Structure

```
trading-bot-node/
├── .env.example           # Template konfigurasi
├── .gitignore
├── package.json
├── close-all.js          # Utility: close semua posisi emergency
└── src/
    ├── index.js          # Entry point — main loop
    ├── config/
    │   └── index.js      # Semua setting dari .env
    ├── binance/
    │   ├── client.js     # HMAC signing, request, time sync
    │   ├── account.js    # getAccount, getPositions, setLeverage
    │   ├── orders.js     # placeOrder, marketClose, calcQuantity
    │   ├── market.js     # fetchKlines, fetchAllTickers
    │   └── index.js
    ├── discord/
    │   ├── client.js     # Discord REST API
    │   ├── notify.js     # discordNotify, buildBoardEmbed
    │   ├── dashboard.js  # ANSI terminal dashboard
    │   └── index.js
    ├── scanner/
    │   ├── scan-cycle.js  # Main scan loop
    │   ├── signal.js     # checkSignal() — scoring logic
    │   ├── sl-tp.js      # SL/TP watchdog
    │   ├── health.js     # Self-healing circuits
    │   └── index.js
    ├── indicators/
    │   └── index.js      # RSI, MACD, EMA, ATR, ADX, Bollinger Bands
    └── state/
        └── index.js      # Module-level state (open positions, alerts, etc.)
```

## 🚀 Quick Start

### 1. Clone & Install

```bash
git clone <repo-url>
cd trading-bot-node
npm install
```

### 2. Setup Environment

```bash
cp .env.example .env
# Edit .env dengan API keys dan pengaturan
```

### 3. Konfigurasi `.env`

```env
# Binance API (wajib)
BINANCE_API_KEY=your_api_key
BINANCE_API_SECRET=your_api_secret
FUTURES_URL=https://fapi.binance.com

# Discord (opsional — bot tetap jalan tanpa Discord)
DISCORD_BOT_TOKEN=your_bot_token
DISCORD_BOARD_CHANNEL_ID=your_channel_id
DISCORD_SIGNAL_WEBHOOK_URL=your_webhook_url

# Risk Management
RISK_PER_TRADE=0.025    # 2.5% dari balance per trade
MAX_POSITIONS=20        # Maksimal 20 posisi terbuka
LEVERAGE=20             # 20x leverage

# Scanner
SCAN_INTERVAL=60        # Scan setiap 60 detik
COIN_UNIVERSE=top_movers
```

### 4. Jalankan

```bash
npm start          # Mode normal
npm run dev        # Mode development (auto-reload)
npm run close-all  # Emergency: close semua posisi
```

## ⚙️ Configuration

### Risk Management

| Variable | Default | Deskripsi |
|----------|---------|-----------|
| `RISK_PER_TRADE` | `0.025` | % dari balance yang dirisikokan per trade |
| `MAX_POSITIONS` | `20` | Maksimal posisi terbuka sekaligus |
| `LEVERAGE` | `20` | Leverage multiplier |

**Position sizing formula:**
```
riskAmount = balance × RISK_PER_TRADE
qty = riskAmount / entryPrice
margin = qty × entryPrice / LEVERAGE
```

### Stop Loss & Take Profit

| Variable | Default | Deskripsi |
|----------|---------|-----------|
| `USE_DYNAMIC_SL` | `true` | Gunakan ATR untuk SL |
| `STOP_LOSS_ATR_MULT` | `1.5` | SL = entry ± (ATR × 1.5) |
| `STOP_LOSS_PCT_FALLBACK` | `2.5` | Fallback SL % kalau ATR unavailable |
| `USE_PARTIAL_TP` | `true` | Enable partial take profit |
| `TP_1_RATIO` | `1.5` | TP1 = entry ± (ATR × 1.5) — exit 50% |
| `TP_2_RATIO` | `3.0` | TP2 = entry ± (ATR × 3.0) — exit 100% |

### Signal Scoring

| Variable | Default | Deskripsi |
|----------|---------|-----------|
| `CONF_ALERT` | `7` | Minimal confidence untuk autopilot entry |
| `RSI_OVERSOLD` | `30` | RSI < 30 = +3 bull score |
| `RSI_OVERBOUGHT` | `70` | RSI > 70 = +3 bear score |
| `MOM_THRESHOLD` | `0.15` | Momentum threshold % |
| `VOL_RATIO_MIN` | `1.5` | Volume spike threshold |
| `USE_EMA_FILTER` | `true` | Filter by EMA alignment |
| `EMA_LENGTH` | `20` | EMA period |

### Signal Scoring Breakdown

```
bullScore >= 3 AND diff >= 1 → LONG  (confidence = 5 + diff)
bearScore >= 3 AND diff <= -1 → SHORT (confidence = 5 + |diff|)

Indicator     Bull Condition          Bear Condition
─────────────────────────────────────────────────────
RSI           < 30 → +3              > 70 → +3
             < 40 → +2              > 60 → +2
             < 45 → +1              > 55 → +1

MACD hist    > 0 → +2               < 0 → +2

EMA align    EMA9 > EMA21 > EMA50 → +3  EMA9 < EMA21 < EMA50 → +3

Bollinger    position < 0.2 → +2     position > 0.8 → +2

Volume       > 2x avg + green → +1  > 2x avg + red → +1

Momentum     > +2% → +1             < -2% → +1
```

### Coin Universe

| Variable | Value | Deskripsi |
|----------|-------|-----------|
| `COIN_UNIVERSE` | `top_movers` | 50 coin terbesar by price change |
| `COIN_UNIVERSE` | `whitelist` | Hanya `COINS_WHITELIST` |
| `COIN_UNIVERSE` | `all` | Semua coin, sort by volume |
| `MIN_VOLUME_24H` | `10000000` | Minimal $10M quote volume |

### Self-Healing

| Variable | Default | Deskripsi |
|----------|---------|-----------|
| `HEALTH_CHECK_INTERVAL` | `60` | Cek kesehatan tiap (detik) |
| `PROXY_ERROR_THRESHOLD` | `3` | Reset setelah 3 proxy error |
| `SCAN_ERROR_THRESHOLD` | `5` | Pause autopilot setelah 5 error |
| `AUTOPILOT_COOLDOWN` | `300` | Lama pause autopilot (detik) |
| `MAX_DRAWDOWN_PCT` | `-10` | Alert kalau drawdown > 10% |

## 📊 Dashboard

Terminal dashboard update setiap scan cycle — stay di posisi yang sama (line 5), tidak scroll.

```
╔══════════════════════════════════════════════════════════════╗
║  🐤 PROFESSOR MODE                                         ║
╚══════════════════════════════════════════════════════════════╝
  #1  14:27:30  50 coins  0 signals  pos 0/20
  ───────────────────────────────────────────────────────────
  No open positions — waiting for signal…
  ───────────────────────────────────────────────────────────
  Balance:  $60.09 USDT    uPnL: +$0.00

  BTC: ⚪ NEUTRAL  Mom: -0.32%  RSI: 55  ADX: 42
```

Entry notifications muncul sebagai overlay di bawah dashboard:
```
  ➤ 1. ARBUSDT LONG @ $0.8234  | Qty 120  | Lev 20x  | Conf 8
         RSI 28.5  | Mom +2.34%  | Vol 1.82
         SL 0.8031  TP1 0.8457  TP2 0.8680
```

## 🔐 Security

- **NEVER** commit `.env` ke git — sudah ada di `.gitignore`
- **WHITELIST IP** Binance Futures API dengan IP server kamu
- API keys hanya punya permission **Futures** (tidak perlu spot)
- Rate limiting built-in: 50ms delay, 429 handling

## ⚠️ Disclaimer

> **INI BUKAN FINANCIAL ADVICE.**
> Bot ini experimental dan menggunakan uang nyata memiliki risiko tinggi.
> Kamu bisa kehilangan SEMUA modal.
> Backtest dulu sebelum pakai dengan uang nyata.
> Jangan gunakan jika kamu tidak memahami apa yang kamu lakukan.

## 📝 License

MIT — Gunakan dengan risiko sendiri.
