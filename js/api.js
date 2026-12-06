// api.js — data layer for SwapCheck.
// Pure logic (works in the browser and in Node for scripts/smoke-test.mjs).
//
// DATA SOURCES — all live, nothing hardcoded:
//   * CoinGecko API (official, keyless public tier): GeckoTerminal onchain API
//     https://api.geckoterminal.com/api/v2 — the keyless public API documented at
//     https://docs.coingecko.com/docs/keyless-public-api. Same onchain DEX data
//     (pools, tokens, trades, holders, OHLCV) that powers api.coingecko.com.
//   * Keyed mode (optional CoinGecko Demo API key): the same endpoints under
//     https://api.coingecko.com/api/v3/onchain with the `x-cg-demo-api-key` header.
//     NOTE (verified 2026-12-06): the /onchain endpoints on api.coingecko.com now
//     return 401 without a key, so the keyless GeckoTerminal base is the default.
//     A key can be set with setApiKey() — it is never committed (see .env.example).
//   * Solana public JSON-RPC (https://api.mainnet-beta.solana.com) for wallet
//     token balances in the Weekly Digest tab — read-only, no keys, no signing.

export const NETWORK = "solana";
const GT_BASE = "https://api.geckoterminal.com/api/v2";
const CG_BASE = "https://api.coingecko.com/api/v3";
const SOL_RPC = "https://api.mainnet-beta.solana.com";

let apiKey = null;
export function setApiKey(key) {
  apiKey = key && key.trim() ? key.trim() : null;
}
export function getApiMode() {
  return apiKey ? "coingecko-keyed" : "geckoterminal-keyless";
}
export function getBaseUrl() {
  return apiKey ? CG_BASE : GT_BASE;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// GET one CoinGecko onchain path, e.g. `/networks/solana/tokens/<mint>`.
// Retries on 429 (respects Retry-After when present). The keyless tier is
// IP-rate-limited, so retries wait longer than the default.
export async function apiGet(path, { retries = 3 } = {}) {
  const prefix = apiKey ? "/onchain" : "";
  const url = `${getBaseUrl()}${prefix}${path}`;
  const headers = { Accept: "application/json" };
  if (apiKey) headers["x-cg-demo-api-key"] = apiKey;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, { headers });
    if (res.status === 429 && attempt < retries) {
      // GeckoTerminal's Retry-After can be tiny (1s) while the per-minute
      // quota window is still exhausted — wait at least 15s so the retry
      // has a real chance, capped at 60s.
      const wait = Math.max(15, Number(res.headers.get("retry-after") || 15)) * 1000;
      await sleep(Math.min(wait, 60000));
      continue;
    }
    if (res.status === 404) {
      throw new ApiError(404, `Not found on CoinGecko (404): ${path}`);
    }
    if (!res.ok) {
      let detail = "";
      try {
        const body = await res.json();
        detail = body?.status?.error_message || body?.errors?.[0]?.detail || "";
      } catch { /* ignore */ }
      throw new ApiError(res.status, `CoinGecko API error ${res.status} on ${path}${detail ? ` — ${detail}` : ""}`);
    }
    return res.json();
  }
  throw new ApiError(429, "CoinGecko rate limit (429) — please wait a minute and try again.");
}

// Public URL of the raw endpoint used (shown in the UI for transparency).
export function rawUrl(path) {
  const prefix = apiKey ? "/onchain" : "";
  return `${getBaseUrl()}${prefix}${path}`;
}

// ---------- formatting (plain, beginner-friendly) ----------
export const n = (v) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
export function fmtUSD(v) {
  const x = n(v);
  if (x === null) return "n/a";
  const abs = Math.abs(x);
  if (abs >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(x / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(x / 1e3).toFixed(2)}K`;
  if (abs >= 1) return `$${x.toFixed(2)}`;
  if (abs >= 0.01) return `$${x.toFixed(4)}`;
  return `$${x.toFixed(6)}`;
}
export function fmtNum(v) {
  const x = n(v);
  if (x === null) return "n/a";
  return x.toLocaleString("en-US", { maximumFractionDigits: 0 });
}
export function fmtPct(v, digits = 1) {
  const x = n(v);
  if (x === null) return "n/a";
  return `${x >= 0 ? "+" : ""}${x.toFixed(digits)}%`;
}
export function fmtPrice(v) {
  const x = n(v);
  if (x === null) return "n/a";
  if (x >= 1) return `$${x.toFixed(2)}`;
  if (x >= 0.01) return `$${x.toFixed(4)}`;
  if (x >= 0.0001) return `$${x.toFixed(6)}`;
  return `$${x.toExponential(2)}`;
}
export function fmtTokenAmount(v, symbol) {
  const x = n(v);
  if (x === null) return "n/a";
  const s = x >= 1000000 ? x.toLocaleString("en-US", { maximumFractionDigits: 0 })
    : x >= 1000 ? x.toLocaleString("en-US", { maximumFractionDigits: 2 })
    : x >= 1 ? x.toFixed(4)
    : x.toFixed(6);
  return symbol ? `${s} ${symbol}` : s;
}
export function timeAgo(iso) {
  if (!iso) return "unknown";
  const days = (Date.now() - new Date(iso).getTime()) / 86400000;
  if (days < 1) return `${Math.max(1, Math.round(days * 24))}h ago`;
  if (days < 30) return `${Math.round(days)}d ago`;
  if (days < 365) return `${(days / 30).toFixed(1)}mo ago`;
  return `${(days / 365).toFixed(1)}y ago`;
}

// ---------- CoinGecko: trending pools (quick picks) ----------
export async function fetchTrending(limit = 10) {
  const path = `/networks/${NETWORK}/trending_pools`;
  const json = await apiGet(path);
  const pools = (json?.data || []).slice(0, limit).map((p) => {
    const a = p.attributes || {};
    const baseId = p.relationships?.base_token?.data?.id || "";
    return {
      poolAddress: a.address,
      name: a.name,
      dexId: p.relationships?.dex?.data?.id || null,
      priceUsd: n(a.base_token_price_usd),
      reserveUsd: n(a.reserve_in_usd),
      change24h: n(a.price_change_percentage?.h24),
      volume24h: n(a.volume_usd?.h24),
      baseMint: baseId.replace(/^solana_/, ""),
      baseSymbol: (a.name || "").split(" / ")[0] || "",
      poolCreatedAt: a.pool_created_at,
    };
  });
  return { pools, endpoint: rawUrl(path) };
}

// ---------- CoinGecko: full token facts (Check tab) ----------
export async function fetchTokenFacts(mint) {
  const clean = String(mint || "").trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(clean)) {
    throw new Error("That does not look like a Solana token address (letters and numbers, 32–44 characters).");
  }
  const facts = { mint: clean };

  const tok = await apiGet(`/networks/${NETWORK}/tokens/${clean}`);
  const ta = tok?.data?.attributes;
  if (!ta) throw new ApiError(404, "Token not found on CoinGecko for this address.");
  Object.assign(facts, {
    name: ta.name, symbol: ta.symbol, decimals: ta.decimals,
    priceUsd: n(ta.price_usd), marketCapUsd: n(ta.market_cap_usd), fdvUsd: n(ta.fdv_usd),
    totalSupply: n(ta.total_supply), volume24h: n(ta.volume_usd?.h24),
    imageUrl: ta.image_url,
  });
  await sleep(1200);

  const poolsJson = await apiGet(`/networks/${NETWORK}/tokens/${clean}/pools?page=1`);
  const pools = (poolsJson?.data || [])
    .map((p) => ({
      address: p.attributes?.address, name: p.attributes?.name,
      dex: p.relationships?.dex?.data?.id || null,
      reserve: n(p.attributes?.reserve_in_usd), created: p.attributes?.pool_created_at,
    }))
    .filter((p) => p.address)
    .sort((a, b) => (b.reserve || 0) - (a.reserve || 0));
  facts.pools = pools;
  if (pools.length) {
    const top = pools[0];
    facts.topPool = top;
    facts.reserveUsd = top.reserve;
    facts.poolCreatedAt = top.created;
    await sleep(1200);
    const poolJson = await apiGet(`/networks/${NETWORK}/pools/${top.address}`);
    const pa = poolJson?.data?.attributes || {};
    const tx24 = pa.transactions?.h24 || {};
    Object.assign(facts, {
      change24h: n(pa.price_change_percentage?.h24),
      change1h: n(pa.price_change_percentage?.h1),
      volume24hPool: n(pa.volume_usd?.h24),
      buys24h: n(tx24.buys), sells24h: n(tx24.sells),
    });
    if (facts.volume24hPool !== null) facts.volume24h = facts.volume24hPool;
  }
  await sleep(1200);

  const infoJson = await apiGet(`/networks/${NETWORK}/tokens/${clean}/info`);
  const ia = infoJson?.data?.attributes || {};
  Object.assign(facts, {
    gtScore: n(ia.gt_score),
    holderCount: n(ia.holders?.count),
    top10Pct: n(ia.holders?.distribution_percentage?.top_10),
    isHoneypot: ia.is_honeypot === true,
    mintAuthority: ia.mint_authority ?? null,
    freezeAuthority: ia.freeze_authority ?? null,
    devHoldingPct: n(ia.developer_holding_percentage),
  });
  facts.mode = getApiMode();
  return facts;
}

// ---------- CoinGecko: daily OHLCV for a pool (Digest "a week ago" price) ----------
// Returns candles oldest-first: [{ time (ms), open, high, low, close, volume }]
export async function fetchPoolOhlcvDay(poolAddress, limit = 10) {
  const path = `/networks/${NETWORK}/pools/${poolAddress}/ohlcv/day?aggregate=1&limit=${limit}`;
  const json = await apiGet(path);
  const list = json?.data?.attributes?.ohlcv_list || [];
  return list
    .map((c) => ({ time: c[0] * 1000, open: n(c[1]), high: n(c[2]), low: n(c[3]), close: n(c[4]), volume: n(c[5]) }))
    .sort((a, b) => a.time - b.time);
}

// ---------- Solana public RPC: token balances of a wallet (read-only) ----------
// Queries both the classic Token program and Token-2022, jsonParsed encoding.
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

async function rpcCall(method, params, { retries = 2 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(SOL_RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (res.status === 429 && attempt < retries) {
      await sleep(5000);
      continue;
    }
    if (!res.ok) throw new ApiError(res.status, `Solana RPC error ${res.status} on ${method}`);
    const json = await res.json();
    if (json.error) throw new ApiError(-1, `Solana RPC error: ${json.error.message || JSON.stringify(json.error)}`);
    return json.result;
  }
  throw new ApiError(429, "Solana RPC rate limit — please wait a minute and try again.");
}

export async function fetchWalletBalances(ownerAddress) {
  const out = [];
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const result = await rpcCall("getTokenAccountsByOwner", [
      ownerAddress,
      { programId },
      { encoding: "jsonParsed" },
    ]);
    for (const acc of result?.value || []) {
      const info = acc?.account?.data?.parsed?.info;
      const amount = info?.tokenAmount;
      if (!info?.mint || !amount) continue;
      const ui = n(amount.uiAmount);
      if (ui === null || ui <= 0) continue;
      out.push({
        mint: info.mint,
        amount: ui,
        decimals: amount.decimals,
        programId,
      });
    }
    await sleep(500);
  }
  // Dedupe by mint (same mint cannot appear twice across programs in practice,
  // but keep the larger balance just in case).
  const byMint = new Map();
  for (const b of out) {
    const prev = byMint.get(b.mint);
    if (!prev || b.amount > prev.amount) byMint.set(b.mint, b);
  }
  return [...byMint.values()];
}

export async function fetchSolBalance(ownerAddress) {
  const result = await rpcCall("getBalance", [ownerAddress]);
  const lamports = n(result?.value);
  return lamports === null ? null : lamports / 1e9;
}

// Largest token accounts of a mint (used by the smoke test to find a real
// wallet that actually holds tokens, so the digest path is tested live).
export async function fetchLargestTokenAccounts(mint, limit = 5) {
  const result = await rpcCall("getTokenLargestAccounts", [mint]);
  return (result?.value || []).slice(0, limit).map((a) => ({
    address: a.address,
    amount: n(a.uiAmount),
    decimals: a.decimals,
  }));
}
