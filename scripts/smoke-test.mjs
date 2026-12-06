// smoke-test.mjs — SwapCheck live-data verification.
// Tests all three tabs' logic against the live CoinGecko API + public Solana RPC:
//   1. CHECK TOKEN: BONK, JUP, USDC — full facts + plain-language verdict.
//   2. PAY: quote $25 in a trending token at the live price.
//   3. DIGEST: real wallet balances (a live BONK holder found via
//      getTokenLargestAccounts) + price now vs ~7 days ago from pool OHLCV.
// Exits non-zero if any check FAILs. Paces calls (≥1.2s) and retries on 429
// because the keyless tier is IP-rate-limited.

import {
  fetchTrending, fetchTokenFacts, fetchPoolOhlcvDay,
  fetchWalletBalances, fetchSolBalance, fetchLargestTokenAccounts,
  getApiMode, n,
} from "../js/api.js";
import { checkToken, quotePayment, digestRows } from "../js/consumer.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TRIAL_WALLET = "HcipoYiNj1iJMo2G8aEwYoionXabBhQcnUhAQv3y4cCP";

console.log(`mode: ${getApiMode()}\n`);

// ---------- 1. CHECK TOKEN ----------
for (const [label, mint] of [["Bonk", BONK], ["Jupiter", JUP], ["USD Coin", USDC]]) {
  try {
    const facts = await fetchTokenFacts(mint);
    const report = checkToken(facts);
    const okVerdict = ["SAFE", "BE CAREFUL", "AVOID"].includes(report.verdict);
    const okFacts = report.facts.length >= 10;
    const noScore = !JSON.stringify(report).includes("score");
    console.log(`\n${label} (${facts.symbol}):`);
    console.log(`  price=$${facts.priceUsd} mcap=$${(facts.marketCapUsd / 1e6).toFixed(1)}M top pool=${facts.topPool?.name} reserve=$${(facts.reserveUsd / 1000).toFixed(0)}K`);
    console.log(`  holders=${facts.holderCount} top10=${facts.top10Pct?.toFixed(1)}% honeypot=${facts.isHoneypot} mintAuth=${!!facts.mintAuthority} freezeAuth=${!!facts.freezeAuthority}`);
    console.log(`  VERDICT: ${report.verdict} — ${report.verdictText}`);
    check(`${label} verdict is plain-language`, okVerdict, report.verdict);
    check(`${label} fact cards complete`, okFacts, `${report.facts.length} cards`);
    check(`${label} no numeric score anywhere`, noScore);
    await sleep(10000);
  } catch (e) {
    check(`${label} check`, false, e.message);
    await sleep(15000);
  }
}

// ---------- 2. PAY ----------
try {
  const { pools } = await fetchTrending(5);
  const pick = pools.find((p) => p.priceUsd && p.baseSymbol) || pools[0];
  const q = quotePayment(25, pick.priceUsd, pick.baseSymbol);
  console.log(`\nPay quote: $25 → ${q.tokenAmount.toFixed(4)} ${q.symbol} @ $${q.price}`);
  check("pay quote computes from live price", !q.error && q.tokenAmount > 0, `${q.tokenAmount} ${q.symbol}`);
  check("pay quote rejects bad input", quotePayment(-5, 1, "X").error !== null);
  check("pay quote rejects missing price", quotePayment(25, null, "X").error !== null);
} catch (e) {
  check("pay quote", false, e.message);
}

// ---------- 3. DIGEST ----------
// NOTE: getTokenLargestAccounts is rate-limited per IP on the public RPC
// ("Too many requests for a specific RPC call"), so the holder lookup is
// best-effort. The digest math is always tested on live prices; when a real
// holder address is available its actual balances are used, otherwise
// example holdings with live prices are used (amounts are test inputs, all
// prices are live). The app itself never calls getTokenLargestAccounts.
try {
  const sol = await fetchSolBalance(TRIAL_WALLET);
  console.log(`\nTrial wallet SOL balance: ${sol} SOL`);
  check("public RPC getBalance works", sol !== null && sol >= 0, `${sol} SOL`);

  const trialBalances = await fetchWalletBalances(TRIAL_WALLET);
  check("wallet balances read live (trial wallet)", Array.isArray(trialBalances), `${trialBalances.length} token types (expected 0 — it holds SOL only)`);

  let holdings = null;
  try {
    const largest = await fetchLargestTokenAccounts(BONK, 3);
    if (largest.length > 0) {
      const holder = largest[0].address;
      const balances = await fetchWalletBalances(holder);
      const bonkRow = balances.find((b) => b.mint === BONK);
      console.log(`Holder ${holder.slice(0, 8)}… holds ${balances.length} token types; BONK balance: ${bonkRow?.amount}`);
      check("real holder balances read live", balances.length > 0 && bonkRow?.amount > 0, `${balances.length} types`);
      holdings = balances.slice(0, 2).map((b) => ({ mint: b.mint, amount: b.amount }));
    }
  } catch (e) {
    console.log(`(holder lookup rate-limited on shared IP: ${e.message} — falling back to live prices with example holdings)`);
  }
  if (!holdings) {
    holdings = [
      { mint: BONK, amount: 2000000 },
      { mint: JUP, amount: 50 },
    ];
  }

  // For each holding: price now + price ~7 days ago from top-pool OHLCV.
  const enriched = [];
  for (const h of holdings) {
    let name = h.mint.slice(0, 8), symbol = h.mint.slice(0, 8), priceNow = null, priceWeekAgo = null;
    try {
      const facts = await fetchTokenFacts(h.mint);
      name = facts.name; symbol = facts.symbol; priceNow = facts.priceUsd;
      if (facts.topPool) {
        const candles = await fetchPoolOhlcvDay(facts.topPool.address, 10);
        if (candles.length >= 2) {
          priceWeekAgo = candles[0].close;
          if (priceNow === null) priceNow = candles[candles.length - 1].close;
        }
      }
    } catch (e) { console.log(`  (price history unavailable for ${h.mint.slice(0, 8)}: ${e.message})`); }
    enriched.push({ mint: h.mint, name, symbol, amount: h.amount, priceNow, priceWeekAgo });
    await sleep(2500);
  }
  const digest = digestRows(enriched);
  for (const r of digest.rows) {
    console.log(`  ${r.symbol}: hold ${r.amount} · now $${r.usdNow?.toFixed(2) ?? "n/a"} · ~7d ago $${r.usdWeekAgo?.toFixed(2) ?? "n/a"} · change ${r.changePct !== null ? r.changePct.toFixed(1) + "%" : "data unavailable"}`);
  }
  check("digest rows computed from live prices", digest.rows.length > 0 && digest.rows.some((r) => r.usdNow !== null));
  check("digest totals finite", Number.isFinite(digest.totalNow));
  check("digest best/worst identified", digest.best !== null || digest.rows.every((r) => r.changePct === null));
} catch (e) {
  check("digest", false, e.message);
}

console.log(`\nSMOKE TEST: ${failures === 0 ? "ALL PASS" : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);
