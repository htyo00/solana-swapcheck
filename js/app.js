// app.js — SwapCheck UI wiring.
// Tabs: Check Token / Pay With Any Token / My Weekly Digest.
// Wallet connect: official wallet-adapter packages via esm.sh (lazy-loaded
// only when the user clicks Connect), with an injected-provider fallback.
// No transaction is ever requested or sent anywhere in this app.

import {
  fetchTrending, fetchTokenFacts, fetchPoolOhlcvDay,
  fetchWalletBalances, fetchSolBalance, apiGet,
  setApiKey, getApiMode,
  fmtUSD, fmtNum, fmtPct, fmtPrice, fmtTokenAmount,
} from "./api.js";
import { checkToken, quotePayment, digestRows } from "./consumer.js";

const $ = (id) => document.getElementById(id);
const els = {
  tabs: document.querySelectorAll(".tab-btn"),
  panels: document.querySelectorAll(".tab-panel"),
  // check tab
  checkInput: $("check-input"), checkBtn: $("check-btn"), checkStatus: $("check-status"),
  checkResult: $("check-result"), trendingList: $("trending-list"),
  // pay tab
  payTokenList: $("pay-token-list"), payUsd: $("pay-usd"), payQuoteBtn: $("pay-quote-btn"),
  payResult: $("pay-result"), payRecipient: $("pay-recipient"), payMemo: $("pay-memo"),
  // digest tab
  connectBtn: $("connect-wallet"), walletInfo: $("wallet-info"),
  digestBtn: $("digest-btn"), digestStatus: $("digest-status"), digestResult: $("digest-result"),
  // settings
  apiKeyInput: $("api-key-input"), apiKeySave: $("api-key-save"), apiMode: $("api-mode"),
  settingsToggle: $("settings-toggle"), settingsPanel: $("settings-panel"),
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Restore saved API key (browser only, never leaves the device).
try {
  const saved = localStorage.getItem("swapcheck-cg-key");
  if (saved) { setApiKey(saved); els.apiKeyInput.value = saved; }
} catch { /* ignore */ }
els.apiMode.textContent = `Data: CoinGecko API (${getApiMode()})`;

els.settingsToggle.addEventListener("click", () => {
  els.settingsPanel.classList.toggle("open");
});
els.apiKeySave.addEventListener("click", () => {
  setApiKey(els.apiKeyInput.value);
  try { localStorage.setItem("swapcheck-cg-key", els.apiKeyInput.value.trim()); } catch { /* ignore */ }
  els.apiMode.textContent = `Data: CoinGecko API (${getApiMode()})`;
  alert("Saved. The key stays in this browser only and is never sent to our servers (there are none).");
});

// ---------- tabs ----------
els.tabs.forEach((btn) => {
  btn.addEventListener("click", () => {
    els.tabs.forEach((b) => b.classList.remove("active"));
    els.panels.forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    $(`panel-${btn.dataset.tab}`).classList.add("active");
  });
});

function showError(box, err) {
  const msg = err?.status === 429
    ? "CoinGecko is rate-limiting this shared connection right now. Please wait a minute and try again."
    : (err?.message || String(err));
  box.innerHTML = `<div class="error">${escapeHtml(msg)}</div>`;
}
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const shortAddr = (a) => (a && a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a || "");

// ---------- CHECK TOKEN ----------
let trendingCache = null;
async function loadTrending() {
  if (trendingCache) return trendingCache;
  const { pools } = await fetchTrending(10);
  trendingCache = pools;
  els.trendingList.innerHTML = pools.map((p) => `
    <button class="chip" data-mint="${escapeHtml(p.baseMint)}" title="${escapeHtml(p.name)} — ${fmtPrice(p.priceUsd)}">
      ${escapeHtml(p.baseSymbol || p.name)} <span class="chip-sub">${fmtPct(p.change24h)}</span>
    </button>`).join("");
  els.trendingList.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      els.checkInput.value = chip.dataset.mint;
      els.checkBtn.click();
      els.checkResult.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
  return pools;
}
loadTrending().catch(() => {
  els.trendingList.innerHTML = `<span class="muted">Trending list could not be loaded right now — you can still paste a token address below.</span>`;
});

els.checkBtn.addEventListener("click", async () => {
  const mint = els.checkInput.value.trim();
  if (!mint) { els.checkStatus.textContent = "Paste a Solana token address first (or tap a trending token above)."; return; }
  els.checkBtn.disabled = true;
  els.checkStatus.textContent = "Checking live data from CoinGecko…";
  els.checkResult.innerHTML = "";
  try {
    const facts = await fetchTokenFacts(mint);
    const report = checkToken(facts);
    els.checkStatus.textContent = "";
    const toneClass = report.verdict === "SAFE" ? "verdict-safe"
      : report.verdict === "BE CAREFUL" ? "verdict-careful" : "verdict-avoid";
    els.checkResult.innerHTML = `
      <div class="verdict ${toneClass}">
        <div class="verdict-word">${report.verdict}</div>
        <p>${escapeHtml(report.verdictText)}</p>
        ${report.flags.length ? `<ul class="flags">${report.flags.map((f) => `<li class="${f.level === "bad" ? "flag-bad" : "flag-warn"}">${escapeHtml(f.text)}</li>`).join("")}</ul>` : ""}
      </div>
      <div class="fact-grid">
        ${report.facts.map((f) => `
          <div class="fact tone-${f.tone}">
            <div class="fact-label">${escapeHtml(f.label)}</div>
            <div class="fact-value">${escapeHtml(f.value)}</div>
            <div class="fact-means">${escapeHtml(f.means)}</div>
          </div>`).join("")}
      </div>
      <p class="source">Source: CoinGecko API (GeckoTerminal onchain, Solana) — live data, fetched just now.
      ${facts.topPool ? `<br>Top pool: ${escapeHtml(facts.topPool.name)} on ${escapeHtml(facts.topPool.dex || "unknown DEX")}.` : ""}</p>`;
  } catch (e) {
    els.checkStatus.textContent = "";
    showError(els.checkResult, e);
  } finally {
    els.checkBtn.disabled = false;
  }
});

// ---------- PAY WITH ANY TOKEN ----------
let payTokens = null;
async function loadPayTokens() {
  if (payTokens) return payTokens;
  const { pools } = await fetchTrending(10);
  // Dedupe by mint, keep the biggest pool per token.
  const byMint = new Map();
  for (const p of pools) {
    const prev = byMint.get(p.baseMint);
    if (!prev || (p.reserveUsd || 0) > (prev.reserveUsd || 0)) byMint.set(p.baseMint, p);
  }
  payTokens = [...byMint.values()];
  els.payTokenList.innerHTML = payTokens.map((p, i) => `
    <label class="pay-token"><input type="radio" name="pay-token" value="${escapeHtml(p.baseMint)}" data-symbol="${escapeHtml(p.baseSymbol)}" data-price="${p.priceUsd}" ${i === 0 ? "checked" : ""}>
    <span><b>${escapeHtml(p.baseSymbol || p.name)}</b> <span class="muted">${fmtPrice(p.priceUsd)} each</span></span></label>`).join("")
    + `<label class="pay-token"><input type="radio" name="pay-token" value="custom" data-symbol="" data-price="">
    <span><b>Another token…</b> <span class="muted">paste its address below</span></span></label>
    <input id="pay-custom-mint" class="input" placeholder="Token address (optional)" style="display:none">`;
  const customRadio = els.payTokenList.querySelector('input[value="custom"]');
  const customInput = $("pay-custom-mint");
  els.payTokenList.querySelectorAll('input[name="pay-token"]').forEach((r) => {
    r.addEventListener("change", () => { customInput.style.display = r === customRadio && r.checked ? "" : "none"; });
  });
  return payTokens;
}
loadPayTokens().catch(() => {
  els.payTokenList.innerHTML = `<span class="muted">Token list could not be loaded right now — try again in a minute.</span>`;
});

els.payQuoteBtn.addEventListener("click", async () => {
  const selected = els.payTokenList.querySelector('input[name="pay-token"]:checked');
  if (!selected) { els.payResult.innerHTML = `<div class="error">Pick a token first.</div>`; return; }
  const usd = els.payUsd.value.trim();
  let price = Number(selected.dataset.price);
  let symbol = selected.dataset.symbol;
  els.payQuoteBtn.disabled = true;
  els.payResult.innerHTML = `<p class="muted">Getting the live price…</p>`;
  try {
    if (selected.value === "custom") {
      const mint = $("pay-custom-mint").value.trim();
      if (!mint) throw new Error("Paste a token address for 'Another token…'.");
      const facts = await fetchTokenFacts(mint);
      price = facts.priceUsd;
      symbol = facts.symbol;
    }
    const q = quotePayment(usd, price, symbol);
    if (q.error) throw new Error(q.error);
    const recipient = els.payRecipient.value.trim();
    const memo = els.payMemo.value.trim();
    els.payResult.innerHTML = `
      <div class="quote">
        <div class="quote-line">You want to pay <b>${fmtUSD(q.usd)}</b></div>
        <div class="quote-line big">≈ <b>${fmtTokenAmount(q.tokenAmount, q.symbol)}</b></div>
        <div class="muted">Live price: 1 ${escapeHtml(q.symbol)} = ${fmtPrice(q.price)} (CoinGecko, just now). Price moves — this quote is only valid for a moment.</div>
        <hr>
        <div class="quote-summary">
          <div><span class="muted">Pay to:</span> ${recipient ? escapeHtml(recipient) : "<span class='muted'>— (enter the shop's wallet address above)</span>"}</div>
          <div><span class="muted">Note:</span> ${memo ? escapeHtml(memo) : "<span class='muted'>—</span>"}</div>
          <div><span class="muted">Network:</span> Solana mainnet</div>
        </div>
        <p class="note">This is a quote only — <b>no payment was sent</b>. SwapCheck never moves your money. To actually pay, copy these details into your wallet (e.g. Phantom) and confirm there.</p>
        <button class="btn secondary" id="pay-copy">Copy payment details</button>
      </div>`;
    $("pay-copy").addEventListener("click", async () => {
      const text = `Pay ${fmtTokenAmount(q.tokenAmount, q.symbol)} (${fmtUSD(q.usd)}) on Solana${recipient ? ` to ${recipient}` : ""}${memo ? ` — note: ${memo}` : ""}. Price: 1 ${q.symbol} = ${fmtPrice(q.price)} (CoinGecko, live quote).`;
      try { await navigator.clipboard.writeText(text); $("pay-copy").textContent = "Copied!"; }
      catch { $("pay-copy").textContent = "Copy failed — select the text manually."; }
    });
  } catch (e) {
    showError(els.payResult, e);
  } finally {
    els.payQuoteBtn.disabled = false;
  }
});

// ---------- WEEKLY DIGEST ----------
let walletAddress = null;
let walletConnection = null;

async function loadAdapter() {
  const [{ Connection }, wallets] = await Promise.all([
    import("https://esm.sh/@solana/web3.js@1.98.0"),
    import("https://esm.sh/@solana/wallet-adapter-wallets@0.19.35"),
  ]);
  walletConnection = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
  const phantom = new wallets.PhantomWalletAdapter();
  const solflare = new wallets.SolflareWalletAdapter();
  return { phantom, solflare };
}

els.connectBtn.addEventListener("click", async () => {
  els.connectBtn.disabled = true;
  els.connectBtn.textContent = "Connecting…";
  try {
    const injected = window.solana?.isPhantom ? window.solana : window.solflare?.isSolflare ? window.solflare : null;
    let pubkey;
    if (injected) {
      const resp = await injected.connect();
      pubkey = resp.publicKey.toString();
    } else {
      const { phantom, solflare } = await loadAdapter();
      const adapter = window.solana ? phantom : solflare;
      adapter.on("disconnect", () => {
        walletAddress = null;
        els.connectBtn.textContent = "Connect wallet";
        els.walletInfo.textContent = "";
        els.digestResult.innerHTML = "";
      });
      await adapter.connect();
      pubkey = adapter.publicKey.toString();
    }
    walletAddress = pubkey;
    const sol = await fetchSolBalance(pubkey).catch(() => null);
    els.walletInfo.textContent = `Connected: ${shortAddr(pubkey)}${sol !== null ? ` · ${sol.toFixed(4)} SOL` : ""} · Solana mainnet`;
    els.connectBtn.textContent = "Connected ✓";
    els.digestBtn.disabled = false;
  } catch (e) {
    els.walletInfo.textContent = e?.message?.includes("User rejected")
      ? "Connection cancelled."
      : "No Solana wallet found. Install Phantom (phantom.com) or Solflare, then try again.";
    els.connectBtn.textContent = "Connect wallet";
  } finally {
    els.connectBtn.disabled = false;
  }
});

els.digestBtn.addEventListener("click", async () => {
  if (!walletAddress) { els.digestStatus.textContent = "Connect your wallet first."; return; }
  els.digestBtn.disabled = true;
  els.digestStatus.textContent = "Reading your token balances (Solana RPC) and live prices (CoinGecko)…";
  els.digestResult.innerHTML = "";
  try {
    const balances = await fetchWalletBalances(walletAddress);
    if (!balances.length) {
      els.digestStatus.textContent = "";
      els.digestResult.innerHTML = `<p class="muted">This wallet holds no tokens with a balance (besides SOL). Nothing to digest this week.</p>`;
      return;
    }
    // For each holding: name + price now (token endpoint) and price ~7 days ago
    // (top pool daily OHLCV). Failures per token are shown as "data unavailable",
    // never invented.
    const holdings = [];
    for (const b of balances) {
      let name = shortAddr(b.mint), symbol = shortAddr(b.mint), priceNow = null, priceWeekAgo = null;
      try {
        const tok = await apiGet(`/networks/solana/tokens/${b.mint}`);
        const ta = tok?.data?.attributes;
        if (ta) { name = ta.name; symbol = ta.symbol; priceNow = Number(ta.price_usd) || null; }
      } catch { /* keep name as address, price unknown */ }
      await sleep(1200);
      try {
        const poolsJson = await apiGet(`/networks/solana/tokens/${b.mint}/pools?page=1`);
        const pools = (poolsJson?.data || [])
          .map((p) => ({ address: p.attributes?.address, reserve: Number(p.attributes?.reserve_in_usd) || 0 }))
          .filter((p) => p.address)
          .sort((a, b2) => b2.reserve - a.reserve);
        if (pools.length) {
          const candles = await fetchPoolOhlcvDay(pools[0].address, 10);
          if (candles.length >= 2) {
            const weekAgo = candles[0]; // oldest candle in the window (~7+ days ago)
            priceWeekAgo = weekAgo.close;
            if (priceNow === null) priceNow = candles[candles.length - 1].close;
          }
        }
      } catch { /* price history unavailable for this token */ }
      holdings.push({ mint: b.mint, name, symbol, amount: b.amount, priceNow, priceWeekAgo });
      await sleep(1200);
    }
    const digest = digestRows(holdings);
    els.digestStatus.textContent = "";
    const totalLine = digest.totalChangePct !== null
      ? `<div class="digest-total">Your tokens are worth <b>${fmtUSD(digest.totalNow)}</b> — ${digest.totalChangePct >= 0 ? "up" : "down"} <b>${fmtPct(digest.totalChangePct)}</b> vs about a week ago (${fmtUSD(digest.totalWeekAgo)}).</div>`
      : `<div class="digest-total">Your tokens are worth <b>${fmtUSD(digest.totalNow)}</b>. A week-ago comparison is unavailable (price history missing for every holding).</div>`;
    els.digestResult.innerHTML = `
      ${totalLine}
      <table class="digest-table">
        <thead><tr><th>Token</th><th>You hold</th><th>Price now</th><th>~A week ago</th><th>Value now</th><th>Change</th></tr></thead>
        <tbody>
          ${digest.rows.map((r) => `
            <tr>
              <td><b>${escapeHtml(r.symbol)}</b><br><span class="muted">${escapeHtml(r.name)}</span></td>
              <td>${fmtTokenAmount(r.amount, "")}</td>
              <td>${r.priceNow !== null ? fmtPrice(r.priceNow) : "n/a"}</td>
              <td>${r.priceWeekAgo !== null ? fmtPrice(r.priceWeekAgo) : "n/a"}</td>
              <td>${r.usdNow !== null ? fmtUSD(r.usdNow) : "data unavailable"}</td>
              <td class="${r.changePct === null ? "" : r.changePct >= 0 ? "up" : "down"}">${r.changePct !== null ? fmtPct(r.changePct) : "data unavailable"}</td>
            </tr>`).join("")}
        </tbody>
      </table>
      <p class="muted">Best this week: ${digest.best ? `${escapeHtml(digest.best.symbol)} (${fmtPct(digest.best.changePct)})` : "n/a"} · Worst: ${digest.worst ? `${escapeHtml(digest.worst.symbol)} (${fmtPct(digest.worst.changePct)})` : "n/a"}</p>
      <p class="source">Prices: CoinGecko API (live). Balances: Solana public RPC (read-only — SwapCheck never asks you to sign anything).</p>`;
  } catch (e) {
    els.digestStatus.textContent = "";
    showError(els.digestResult, e);
  } finally {
    els.digestBtn.disabled = false;
  }
});
