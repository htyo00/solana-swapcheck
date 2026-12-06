// consumer.js — plain-language logic for SwapCheck.
// Pure logic (works in the browser and in Node for scripts/smoke-test.mjs).
// No scores, no agent reasoning trace — just clear words a first-time
// crypto user can understand, with one "what this means" sentence per fact.

import { n, fmtUSD, fmtNum, fmtPct, timeAgo } from "./api.js";

// ---------- CHECK TOKEN: plain-language safety report ----------
// Verdicts: SAFE (green) / BE CAREFUL (amber) / AVOID (red).
// Each fact card: { label, value, tone: 'good'|'warn'|'bad'|'neutral', means }
export function checkToken(f) {
  const facts = [];
  const flags = []; // { level: 'bad'|'warn', text }

  // 1. What is it?
  facts.push({
    label: "What is this?",
    value: `${f.name || "?"} (${f.symbol || "?"})`,
    tone: "neutral",
    means: "The name and short code (symbol) of this token.",
  });

  // 2. Price
  facts.push({
    label: "Price now",
    value: f.priceUsd !== null ? fmtUSD(f.priceUsd) : "n/a",
    tone: "neutral",
    means: "What one token costs in US dollars right now.",
  });

  // 3. Liquidity — the most important safety fact for a buyer.
  const liq = f.reserveUsd;
  let liqTone = "neutral";
  if (liq !== null) {
    if (liq >= 1000000) liqTone = "good";
    else if (liq >= 50000) liqTone = "good";
    else if (liq >= 10000) { liqTone = "warn"; flags.push({ level: "warn", text: "Low liquidity — the price can move a lot when someone buys or sells." }); }
    else { liqTone = "bad"; flags.push({ level: "bad", text: "Very low liquidity — this token is barely tradeable, and the price can crash on a single sale." }); }
  }
  facts.push({
    label: "Money in the trading pool (liquidity)",
    value: liq !== null ? fmtUSD(liq) : "n/a",
    tone: liqTone,
    means: "The cash sitting in the biggest trading pool. More cash means you can buy and sell without the price jumping around. Less cash means risky.",
  });

  // 4. 24h volume
  const vol = f.volume24h;
  let volTone = "neutral";
  if (vol !== null && liq) {
    const ratio = vol / liq;
    if (ratio < 0.05) { volTone = "warn"; flags.push({ level: "warn", text: "Almost no trading today — hardly anyone is buying or selling this token." }); }
    else if (ratio > 5) { volTone = "warn"; flags.push({ level: "warn", text: "Trading today is many times bigger than the pool — that can be a sign of fake wash trading." }); }
  }
  facts.push({
    label: "Traded in the last 24 hours",
    value: vol !== null ? fmtUSD(vol) : "n/a",
    tone: volTone,
    means: "How much of this token changed hands in the last day. Healthy tokens are traded every day.",
  });

  // 5. 24h price move
  if (f.change24h !== null) {
    let tone = "neutral";
    if (f.change24h < -50) { tone = "bad"; flags.push({ level: "warn", text: `Price fell sharply in the last day (${fmtPct(f.change24h)}) — it is dropping fast.` }); }
    else if (f.change24h > 100) { tone = "warn"; flags.push({ level: "warn", text: `Price more than doubled in the last day (${fmtPct(f.change24h)}) — buying now means arriving late to a pump.` }); }
    facts.push({
      label: "Price change, last 24 hours",
      value: fmtPct(f.change24h),
      tone,
      means: "How much the price moved in one day. Big jumps in either direction mean high risk.",
    });
  }

  // 6. Holders
  const holders = f.holderCount;
  let hTone = "neutral";
  if (holders !== null) {
    if (holders >= 10000) hTone = "good";
    else if (holders >= 1000) hTone = "neutral";
    else { hTone = "warn"; flags.push({ level: "warn", text: `Only ${fmtNum(holders)} people hold this token — very few owners means one seller can crash it.` }); }
  }
  facts.push({
    label: "How many people hold it",
    value: holders !== null ? fmtNum(holders) : "n/a",
    tone: hTone,
    means: "More holders usually means a real community. Very few holders means one person can move the price.",
  });

  // 7. Top-10 concentration
  const top10 = f.top10Pct;
  let tTone = "neutral";
  if (top10 !== null) {
    if (top10 < 20) tTone = "good";
    else if (top10 <= 50) tTone = "neutral";
    else { tTone = "bad"; flags.push({ level: "bad", text: `The 10 biggest holders own ${top10.toFixed(1)}% of all tokens — if a few of them sell, the price can collapse.` }); }
  }
  facts.push({
    label: "Share owned by the 10 biggest holders",
    value: top10 !== null ? `${top10.toFixed(1)}%` : "n/a",
    tone: tTone,
    means: "If a few wallets own most of the tokens, they can dump on everyone else. Under 20% is healthy.",
  });

  // 8. Honeypot — hard red flag.
  if (f.isHoneypot === true) {
    flags.push({ level: "bad", text: "FLAGGED AS A HONEYPOT — CoinGecko says people may not be able to sell this token after buying it." });
  }
  facts.push({
    label: "Can you sell it again after buying?",
    value: f.isHoneypot === true ? "⚠️ Flagged — may be a honeypot" : "No honeypot flag",
    tone: f.isHoneypot === true ? "bad" : "good",
    means: "A 'honeypot' is a trap token: you can buy it, but selling is blocked. If this is flagged, do not buy.",
  });

  // 9. Mint authority
  if (f.mintAuthority) {
    flags.push({ level: "warn", text: "The creator can still print more tokens — your share can be diluted at any time." });
  }
  facts.push({
    label: "Can the creator print more tokens?",
    value: f.mintAuthority ? "Yes — mint authority is still active" : "No — mint authority is renounced",
    tone: f.mintAuthority ? "warn" : "good",
    means: "If the creator can print new tokens, they can flood the market and crash the price.",
  });

  // 10. Freeze authority
  if (f.freezeAuthority) {
    flags.push({ level: "warn", text: "The creator can freeze wallets — your tokens could be locked." });
  }
  facts.push({
    label: "Can anyone freeze your tokens?",
    value: f.freezeAuthority ? "Yes — freeze authority is still active" : "No",
    tone: f.freezeAuthority ? "warn" : "good",
    means: "A freeze authority lets the creator lock people's tokens so they cannot be moved or sold.",
  });

  // 11. Developer holding
  if (f.devHoldingPct !== null && f.devHoldingPct > 10) {
    flags.push({ level: "warn", text: `The developer still holds ${f.devHoldingPct.toFixed(1)}% of the supply — they can sell a large chunk at once.` });
  }
  if (f.devHoldingPct !== null) {
    facts.push({
      label: "Share still held by the developer",
      value: `${f.devHoldingPct.toFixed(1)}%`,
      tone: f.devHoldingPct > 10 ? "warn" : "good",
      means: "If the person who made the token still owns a big share, they can sell it and crash the price.",
    });
  }

  // 12. Pool age
  if (f.poolCreatedAt) {
    const days = (Date.now() - new Date(f.poolCreatedAt).getTime()) / 86400000;
    let tone = "neutral";
    if (days < 7) { tone = "warn"; flags.push({ level: "warn", text: `This trading pool was created ${timeAgo(f.poolCreatedAt)} — it is brand new and unproven.` }); }
    else if (days > 365) tone = "good";
    facts.push({
      label: "How old is the trading pool?",
      value: timeAgo(f.poolCreatedAt),
      tone,
      means: "Older pools have survived longer. Brand-new pools have no track record yet.",
    });
  }

  // 13. Market cap vs FDV (low float warning)
  if (f.marketCapUsd !== null && f.fdvUsd) {
    const ratio = f.marketCapUsd / f.fdvUsd;
    if (ratio < 0.2) {
      flags.push({ level: "warn", text: `Only ${(ratio * 100).toFixed(0)}% of all tokens are in circulation (${fmtUSD(f.marketCapUsd)} of ${fmtUSD(f.fdvUsd)} total) — more tokens can enter the market later and push the price down.` });
    }
    facts.push({
      label: "Market cap vs total value",
      value: `${fmtUSD(f.marketCapUsd)} of ${fmtUSD(f.fdvUsd)} total`,
      tone: ratio < 0.2 ? "warn" : "neutral",
      means: "Market cap is what all circulating tokens are worth. Total value counts tokens not released yet. A big gap means more supply is coming.",
    });
  }

  // ----- verdict -----
  const bad = flags.filter((x) => x.level === "bad");
  const warn = flags.filter((x) => x.level === "warn");
  let verdict, verdictText;
  if (f.isHoneypot === true || liq === null || (liq !== null && liq < 500)) {
    verdict = "AVOID";
    verdictText = f.isHoneypot === true
      ? "Do not buy this token. It is flagged as a honeypot, which means you may not be able to sell it after buying."
      : "Do not buy this token. There is almost no money in its trading pool, so you may not be able to sell it at a fair price.";
  } else if (bad.length > 0 || warn.length >= 2) {
    verdict = "BE CAREFUL";
    verdictText = "This token has real warning signs (listed below). If you still want it, only use money you can afford to lose completely, and a small amount.";
  } else if (warn.length === 1) {
    verdict = "BE CAREFUL";
    verdictText = "This token looks mostly fine, but one thing is worth knowing before you buy (listed below).";
  } else {
    verdict = "SAFE";
    verdictText = "No warning signs were found in the live data. That does not guarantee the price will go up — every crypto token can lose value — but nothing here looks like a trap.";
  }

  return { facts, flags, verdict, verdictText };
}

// ---------- PAY WITH ANY TOKEN: quote ----------
// amount = usdAmount / priceUsd. Returns null fields when price is unknown.
export function quotePayment(usdAmount, priceUsd, symbol) {
  const usd = n(usdAmount);
  const price = n(priceUsd);
  if (usd === null || usd <= 0) return { error: "Enter an amount in US dollars (for example 10)." };
  if (price === null || price <= 0) return { error: "No live price for this token right now — the quote cannot be calculated." };
  return {
    usd,
    price,
    symbol: symbol || "TOKEN",
    tokenAmount: usd / price,
    error: null,
  };
}

// ---------- WEEKLY DIGEST: per-holding change ----------
// holding: { mint, symbol, name, amount, priceNow, priceWeekAgo }
// Returns rows with usdNow, usdWeekAgo, changePct (null when history missing).
export function digestRows(holdings) {
  const rows = holdings.map((h) => {
    const priceNow = n(h.priceNow);
    const priceWeekAgo = n(h.priceWeekAgo);
    const amount = n(h.amount);
    const usdNow = priceNow !== null && amount !== null ? priceNow * amount : null;
    const usdWeekAgo = priceWeekAgo !== null && amount !== null ? priceWeekAgo * amount : null;
    const changePct = usdNow !== null && usdWeekAgo !== null && usdWeekAgo > 0
      ? ((usdNow - usdWeekAgo) / usdWeekAgo) * 100 : null;
    return { ...h, usdNow, usdWeekAgo, changePct };
  });
  const totalNow = rows.reduce((s, r) => s + (r.usdNow || 0), 0);
  const totalWeekAgo = rows.reduce((s, r) => s + (r.usdWeekAgo || 0), 0);
  const totalChangePct = totalWeekAgo > 0 ? ((totalNow - totalWeekAgo) / totalWeekAgo) * 100 : null;
  const withChange = rows.filter((r) => r.changePct !== null);
  const best = withChange.length ? withChange.reduce((a, b) => (b.changePct > a.changePct ? b : a)) : null;
  const worst = withChange.length ? withChange.reduce((a, b) => (b.changePct < a.changePct ? b : a)) : null;
  return { rows, totalNow, totalWeekAgo, totalChangePct, best, worst };
}
