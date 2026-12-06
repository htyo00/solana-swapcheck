# SwapCheck — Check Before You Swap

**Track:** Long Tail hackathon (CoinGecko + Superteam) — Consumer Apps with CoinGecko Data
**Live demo:** https://htyo00.github.io/solana-swapcheck/
**Built:** 1–15 Dec 2026 (hackathon window)

SwapCheck is a consumer app for people who have never used crypto. Everything is
in plain words, with big clear verdicts and no trading jargon. Three tabs:

1. **Check a Token** — paste a Solana token address (or tap a trending token).
   SwapCheck reads live CoinGecko data and gives a plain-language safety report:
   what the token is, price, liquidity, holders, top-10 concentration, honeypot
   check, mint/freeze authority, 24h volume — each explained in one simple
   sentence ("what this means") — ending in a clear verdict: **SAFE / BE CAREFUL /
   AVOID** with the reasons listed. No scores, no agent reasoning trace.
2. **Pay With Any Token** — enter a USD amount and pick any Solana token; the app
   shows live how many of that token are needed (live CoinGecko price) and a
   Solana Pay-style payment summary. **Quote only — no real transaction is ever
   sent.**
3. **My Weekly Digest** — connect your wallet; the app reads your token balances
   (Solana public RPC, read-only) and shows a weekly digest: each holding's price
   now vs about a week ago, total portfolio change in USD, best/worst holding —
   all from live CoinGecko prices. If a price lookup fails for a token, that row
   shows "data unavailable" — never invented numbers.

## How CoinGecko API is used

SwapCheck is built on the CoinGecko API — it is the core of all three tabs:

| Feature | Endpoint (GeckoTerminal onchain, network `solana`) |
|---|---|
| Trending tokens (quick picks) | `GET /networks/solana/trending_pools` |
| Token identity & price | `GET /networks/solana/tokens/{mint}` |
| Liquidity pools | `GET /networks/solana/tokens/{mint}/pools` |
| Pool stats (volume, 24h change, trades) | `GET /networks/solana/pools/{pool}` |
| Security & holders | `GET /networks/solana/tokens/{mint}/info` |
| Price ~7 days ago (digest) | `GET /networks/solana/pools/{pool}/ohlcv/day?aggregate=1&limit=10` |

Wallet balances come from the public Solana JSON-RPC
(`https://api.mainnet-beta.solana.com`, `getTokenAccountsByOwner`, read-only).

**Two API modes.** Default: CoinGecko's official **keyless public API**
(GeckoTerminal, `api.geckoterminal.com/api/v2`, documented at
https://docs.coingecko.com/docs/keyless-public-api) — no key needed.
Optional: paste a free CoinGecko Demo API key in the in-app Settings; the app
then uses `api.coingecko.com/api/v3/onchain` with the `x-cg-demo-api-key`
header. The key stays in the browser's localStorage only and is never committed
(see `.env.example`). Note (verified 2026-12-06): the `/onchain` endpoints on
`api.coingecko.com` return 401 without a key, which is why the keyless mode is
the default.

**Attribution:** data is credited to CoinGecko in the header, footer, on every
data panel, and in this README, wherever CoinGecko data is shown.

## Solana integration

- Onchain data on the Solana network (`solana`) for all three tabs.
- Wallet connect via the official `@solana/wallet-adapter-wallets`
  (Phantom / Solflare, lazy-loaded from esm.sh) with an injected-provider
  fallback. Connect shows the address and live SOL balance. **No transaction
  is ever requested or sent.**

## Run locally

```bash
cd solana-swapcheck
python3 -m http.server 8000
# open http://localhost:8000
```

No build step, no backend, no dependencies to install (the wallet adapter is
loaded from esm.sh only when the user clicks Connect).

## Test

```bash
node scripts/smoke-test.mjs
```

Runs the Check, Pay-quote, and Digest logic against live CoinGecko data
(BONK, JUP, USDC + a real wallet's balances) and prints PASS/FAIL per check.
It paces API calls (≥1.2s apart) and retries on 429 with backoff, because the
keyless tier is IP-rate-limited.

## What is NOT here

- No real payments, no signing, no private keys, no backend server.
- No fake data: every number comes from a live API call. Missing data is shown
  as "data unavailable", never invented.
- SwapCheck is a hackathon demo, not financial advice. Always do your own research.
