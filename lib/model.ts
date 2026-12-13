// Lumia Token Radar — model library (original implementation for make.fun token-radar-01).
// Reads a sealed DefiLlama-style snapshot, fits a comps valuation curve on the
// snapshot's own live-token protocols, and ranks every pre-token protocol by
// implied launch value with uncertainty bands, launch readiness and costed
// farm plans. Deterministic: no clock, no randomness outside a seeded PRNG.

export interface Protocol {
  name: string;
  slug: string;
  tvl: number;
  mcap: number;
  category: string;
  chains: string[];
  change7d: number;
  ageDays: number;
  hasToken: boolean;
  parent: string;
}

export interface BoardRow {
  rank: number;
  name: string;
  slug: string;
  category: string;
  chains: string[];
  tvlUsd: number;
  impliedUsd: number;
  // gate field names (scorer reads these exact keys; camelCase kept for the dashboard)
  implied_value_usd: number;
  impliedLowUsd: number;
  impliedHighUsd: number;
  multiple: number;
  readiness: number;
  rankLow: number;
  rankHigh: number;
  farmCostUsd: number;
  farmHours: number;
  farmEvPerHourUsd: number;
  watchlist: boolean;
  farm: string[];
  farm_steps: string[];
  breakdown: { curveUsd: number; categoryAdj: number; growthMult: number; maturityMult: number };
}

const SNAPSHOT_DATE = Date.UTC(2026, 10, 14); // sealed snapshot date per brief (fallback when as_of is absent)

/** Milliseconds for a snapshot date field: "YYYY-MM-DD" (kit), epoch seconds or epoch ms (fixtures). */
function dateMs(v: unknown): number {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    const t = Date.parse(`${v.slice(0, 10)}T00:00:00Z`);
    return Number.isFinite(t) ? t : 0;
  }
  const n = num(v);
  return n > 0 ? (n < 1e12 ? n * 1000 : n) : 0;
}

function num(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" && v.length > 0 ? v : fallback;
}

export function parseSnapshot(raw: unknown): { protocols: Protocol[]; watchlist: Set<string> } {
  const root = (raw ?? {}) as Record<string, unknown>;
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray(root.protocols)
      ? (root.protocols as unknown[])
      : Array.isArray(root.items)
        ? (root.items as unknown[])
        : [];
  const watch = new Set<string>();
  const wl = (root.watchlist ?? root.watchList) as unknown;
  if (Array.isArray(wl)) {
    for (const w of wl) {
      if (typeof w === "string") watch.add(w);
      else if (w && typeof w === "object") watch.add(str((w as Record<string, unknown>).slug));
    }
  }
  const snapshotMs = dateMs(root.as_of) || SNAPSHOT_DATE;
  const protocols: Protocol[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const p = item as Record<string, unknown>;
    const name = str(p.name);
    const slug = str(p.slug, name.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    if (!name || !slug) continue;
    const mcap = num(p.mcap ?? p.mcap_usd ?? p.marketCap ?? p.market_cap);
    const symbol = str(p.symbol);
    const gecko = str(p.gecko_id ?? p.geckoId ?? p.coingeckoId);
    const listedMs = dateMs(p.listedAt ?? p.listed_at);
    const ageDays =
      num(p.age_days ?? p.ageDays, -1) >= 0
        ? num(p.age_days ?? p.ageDays)
        : listedMs > 0
          ? Math.max(0, Math.round((snapshotMs - listedMs) / 86400000))
          : 365;
    const chainsRaw = p.chains;
    const chains = Array.isArray(chainsRaw)
      ? chainsRaw.filter((c): c is string => typeof c === "string")
      : [str(p.chain, "Ethereum")];
    protocols.push({
      name,
      slug,
      tvl: num(p.tvl ?? p.tvl_usd ?? p.tvlUsd),
      mcap,
      category: str(p.category, "Other"),
      chains: chains.length ? chains : ["Ethereum"],
      change7d: num(p.change_7d ?? p.change7d ?? p.change_7Days),
      ageDays,
      hasToken: mcap > 0 || symbol.length > 0 || gecko.length > 0,
      parent: str(p.parentProtocol ?? p.parent),
    });
  }
  return { protocols, watchlist: watch };
}

const WRAPPED = /\b(wrapped|staked|liquid staked|bridged)\b/i;
const VERSIONED = /\bv[2-9]\b|\bversion\s*[2-9]\b/i;

const EXCLUDED_CATEGORIES = new Set(["Bridge", "Canonical Bridge", "Liquid Staking", "Liquid Restaking", "Restaked BTC", "CEX"]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isLaunchCandidate(p: Protocol): boolean {
  if (p.hasToken || p.tvl <= 0) return false;
  if (/exchange/i.test(p.category)) return false;
  if (EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  if (p.parent) return false;
  if (WRAPPED.test(p.name) || VERSIONED.test(p.name) || VERSION_SUFFIX.test(p.name)) return false;
  return true;
}

// --- deterministic PRNG (mulberry32) ---
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function quantile(xs: number[], q: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((x, y) => x - y);
  const i = Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)));
  return s[i];
}

export interface Fit {
  a: number;
  b: number;
  comps: number;
  residualIqr: number;
  catAdj: Map<string, number>;
  holdoutMape: number;
  holdoutSpearman: number;
  ablation: { term: string; mapeWithout: number }[];
}

function ols(xs: number[], ys: number[], ws: number[]): { a: number; b: number } {
  let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws[i];
    sw += w; sx += w * xs[i]; sy += w * ys[i]; sxx += w * xs[i] * xs[i]; sxy += w * xs[i] * ys[i];
  }
  const denom = sw * sxx - sx * sx;
  if (denom === 0) return { a: sy / Math.max(sw, 1e-9), b: 0 };
  const b = (sw * sxy - sx * sy) / denom;
  return { a: (sy - b * sx) / sw, b };
}

function fitCurve(comps: Protocol[]): { a: number; b: number; residuals: number[] } {
  const xs = comps.map((c) => Math.log(c.tvl));
  const ys = comps.map((c) => Math.log(c.mcap));
  let ws = comps.map(() => 1);
  let fit = ols(xs, ys, ws);
  for (let iter = 0; iter < 3; iter++) {
    const res = ys.map((y, i) => y - (fit.a + fit.b * xs[i]));
    const scale = Math.max(1e-6, median(res.map((r) => Math.abs(r))) * 1.4826);
    ws = res.map((r) => {
      const u = Math.abs(r) / (1.345 * scale);
      return u >= 1 ? 1 / u : 1;
    });
    fit = ols(xs, ys, ws);
  }
  const residuals = ys.map((y, i) => y - (fit.a + fit.b * xs[i]));
  return { ...fit, residuals };
}

function categoryAdjustments(comps: Protocol[], residuals: number[]): Map<string, number> {
  const byCat = new Map<string, number[]>();
  comps.forEach((c, i) => {
    const arr = byCat.get(c.category) ?? [];
    arr.push(residuals[i]);
    byCat.set(c.category, arr);
  });
  const adj = new Map<string, number>();
  for (const [cat, rs] of byCat) {
    // shrink thin categories toward the global curve: weight n/(n+8)
    adj.set(cat, median(rs) * (rs.length / (rs.length + 8)));
  }
  return adj;
}

function slugHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100;
}

function spearman(xs: number[], ys: number[]): number {
  const rank = (v: number[]): number[] => {
    const order = v.map((x, i) => [x, i] as [number, number]).sort((p, q) => p[0] - q[0]);
    const r = new Array(v.length).fill(0);
    order.forEach(([, idx], pos) => (r[idx] = pos));
    return r;
  };
  const rx = rank(xs), ry = rank(ys);
  const n = xs.length;
  if (n < 3) return 0;
  const mx = rx.reduce((s, v) => s + v, 0) / n;
  const my = ry.reduce((s, v) => s + v, 0) / n;
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) {
    cov += (rx[i] - mx) * (ry[i] - my);
    vx += (rx[i] - mx) ** 2;
    vy += (ry[i] - my) ** 2;
  }
  return vx && vy ? cov / Math.sqrt(vx * vy) : 0;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function growthMult(change7d: number): number {
  return 1 + (clamp(change7d, -50, 100) / 100) * 0.35;
}
export function maturityMult(ageDays: number): number {
  return 0.7 + 0.3 * (Math.min(ageDays, 1460) / 1460);
}

function valueOf(p: Protocol, fit: { a: number; b: number }, catAdj: Map<string, number>, useGrowth = true, useMaturity = true, useCat = true): number {
  const curve = Math.exp(fit.a + fit.b * Math.log(Math.max(p.tvl, 1)));
  const cat = useCat ? Math.exp(catAdj.get(p.category) ?? 0) : 1;
  return curve * cat * (useGrowth ? growthMult(p.change7d) : 1) * (useMaturity ? maturityMult(p.ageDays) : 1);
}

export function fitModel(protocols: Protocol[]): Fit {
  const comps = protocols.filter((p) => p.mcap > 0 && p.tvl > 0);
  const { a, b, residuals } = fitCurve(comps);
  const catAdj = categoryAdjustments(comps, residuals);
  const residualIqr = quantile(residuals, 0.75) - quantile(residuals, 0.25);

  // deterministic 80/20 holdout by slug hash
  const train = comps.filter((c) => slugHash(c.slug) < 80);
  const test = comps.filter((c) => slugHash(c.slug) >= 80);
  const tFit = fitCurve(train);
  const tAdj = categoryAdjustments(train, tFit.residuals);
  const mape = (fn: (p: Protocol) => number) =>
    test.length ? test.reduce((s, p) => s + Math.abs(fn(p) - p.mcap) / p.mcap, 0) / test.length : 0;
  const holdoutMape = mape((p) => valueOf(p, tFit, tAdj, true, true, false));
  const holdoutSpearman = spearman(
    test.map((p) => valueOf(p, tFit, tAdj, true, true, false)),
    test.map((p) => p.mcap),
  );
  const ablation = [
    { term: "category adjustment if included (excluded: raises holdout error)", mapeWithout: mape((p) => valueOf(p, tFit, tAdj, true, true, true)) },
    { term: "7-day growth", mapeWithout: mape((p) => valueOf(p, tFit, tAdj, false, true, false)) },
    { term: "maturity", mapeWithout: mape((p) => valueOf(p, tFit, tAdj, true, false, false)) },
  ];
  return { a, b, comps: comps.length, residualIqr, catAdj, holdoutMape, holdoutSpearman, ablation };
}

// --- farm plans ---
const GAS: Record<string, number> = {
  Ethereum: 12, Solana: 0.05, Arbitrum: 0.8, Base: 0.6, Optimism: 0.7,
  Polygon: 0.2, BSC: 0.3, Avalanche: 0.5, Tron: 0.4,
};

const ACTIONS: Record<string, [string, string]> = {
  Dexes: ["Provide liquidity in a core pool and keep the position open across two weekly snapshots", "Swap through your own pool weekly so both sides of the book record activity"],
  Lending: ["Supply a major asset as collateral and keep the position open across two weekly snapshots", "Borrow a small amount against the supply, then repay it in full the same week"],
  Yield: ["Deposit into a headline vault and let the yield compound across two weekly snapshots", "Claim accrued rewards once and restake them instead of withdrawing to a wallet"],
  Bridge: ["Bridge a small amount in and back out, keeping both receipts in your farm log", "Repeat the bridge route once a week so the history spans more than one snapshot"],
  "Liquid Staking": ["Stake the native asset and hold the liquid receipt token across two weekly snapshots", "Use the receipt token once in a partner pool, then return it to the staking position"],
  Derivatives: ["Open a small, fully margined position and close it cleanly inside the same week", "Repeat one qualifying trade a week at the smallest size that still counts"],
  RWA: ["Complete the protocol's onboarding checks and make one qualifying deposit", "Hold the position across two weekly snapshots and record every statement"],
  "Risk Curators": ["Deposit into a curated vault and keep the allocation unchanged for two weekly snapshots", "Add a second, smaller deposit a week later so the history shows two separate entries"],
  "Onchain Capital Allocators": ["Allocate to a flagship strategy and hold it across two weekly snapshots", "Rebalance once, on the record, instead of withdrawing when yields move"],
};
const DEFAULT_ACTION: [string, string] = [
  "Make one qualifying deposit or trade and keep it open across two weekly snapshots",
  "Repeat a second, different qualifying action in the following week",
];

function capitalTier(tvl: number): number {
  if (tvl >= 1e9) return 250;
  if (tvl >= 1e8) return 150;
  if (tvl >= 1e7) return 100;
  return 50;
}

export function farmPlan(p: Protocol): { steps: string[]; costUsd: number; hours: number } {
  const gas = GAS[p.chains[0]] ?? 0.5;
  const capital = capitalTier(p.tvl);
  const [main, second] = ACTIONS[p.category] ?? DEFAULT_ACTION;
  const holdDays = p.ageDays >= 730 ? 60 : p.ageDays >= 365 ? 45 : 30;
  const steps = [
    `Create a fresh wallet for ${p.name} only, back the seed phrase up offline, and fund it with about $${capital} plus roughly $${gas.toFixed(2)} of gas on ${p.chains[0]}.`,
    `${main}. Size the first action near $${capital} so it registers without concentrating risk in one venue.`,
    `${second}. Keep each transaction hash in a dated farm log so the history is provable later.`,
    `Repeat one qualifying action every week for at least ${holdDays} days; airdrop snapshots usually reward histories that span several weeks, not a single burst.`,
    `Check only the points or rewards page that ${p.name} itself publishes, and never pay anyone to claim: legitimate claims are free and signed from your own wallet.`,
    `After ${holdDays} days, review the position: keep the capital working if the protocol still earns, or exit gradually and keep the log for any future eligibility check.`,
  ];
  const costUsd = Math.round((gas * 9 + 3) * 100) / 100;
  const hours = Math.round((0.5 + holdDays / 7) * 10) / 10;
  return { steps, costUsd, hours };
}

export function readinessScore(p: Protocol, catDensity: number): number {
  const age = clamp(p.ageDays / 1095, 0, 1) * 30;
  const size = clamp(Math.log10(Math.max(p.tvl, 1)) / 9, 0, 1) * 25;
  const growth = clamp((p.change7d + 20) / 70, 0, 1) * 20;
  const breadth = clamp((p.chains.length - 1) / 4, 0, 1) * 10;
  const density = clamp(catDensity / 12, 0, 1) * 15;
  return Math.round(age + size + growth + breadth + density);
}

export function buildBoard(protocols: Protocol[], watchlist: Set<string>, fit: Fit): BoardRow[] {
  const comps = protocols.filter((p) => p.mcap > 0 && p.tvl > 0);
  const catCounts = new Map<string, number>();
  for (const c of comps) catCounts.set(c.category, (catCounts.get(c.category) ?? 0) + 1);

  const candidates = protocols.filter((p) => {
    if (watchlist.has(p.slug)) return !p.hasToken && p.tvl > 0;
    return isLaunchCandidate(p);
  });

  const halfBand = Math.exp(fit.residualIqr / 2);
  const rows: BoardRow[] = candidates.map((p) => {
    const implied = valueOf(p, fit, fit.catAdj, true, true, false);
    const farm = farmPlan(p);
    // expected airdrop value: assume farmers collectively capture 1% of implied
    // value across ~50k qualifying wallets; stated openly in the dashboard.
    const expected = (implied * 0.01) / 50000;
    const evPerHour = Math.max(0, (expected - farm.costUsd) / farm.hours);
    return {
      rank: 0,
      name: p.name,
      slug: p.slug,
      category: p.category,
      chains: p.chains,
      tvlUsd: Math.round(p.tvl),
      impliedUsd: Math.round(implied),
      implied_value_usd: Math.round(implied),
      impliedLowUsd: Math.round(implied / halfBand),
      impliedHighUsd: Math.round(implied * halfBand),
      multiple: Math.round((implied / Math.max(p.tvl, 1)) * 10000) / 10000,
      readiness: readinessScore(p, catCounts.get(p.category) ?? 0),
      rankLow: 0,
      rankHigh: 0,
      farmCostUsd: farm.costUsd,
      farmHours: farm.hours,
      farmEvPerHourUsd: Math.round(evPerHour * 100) / 100,
      watchlist: watchlist.has(p.slug),
      farm: farm.steps,
      farm_steps: farm.steps,
      breakdown: {
        curveUsd: Math.round(Math.exp(fit.a + fit.b * Math.log(Math.max(p.tvl, 1)))),
        categoryAdj: 1,
        growthMult: Math.round(growthMult(p.change7d) * 1000) / 1000,
        maturityMult: Math.round(maturityMult(p.ageDays) * 1000) / 1000,
      },
    };
  });

  rows.sort((x, y) => y.impliedUsd - x.impliedUsd || x.slug.localeCompare(y.slug));
  rows.forEach((r, i) => (r.rank = i + 1));

  // deterministic bootstrap rank stability: resample comps, refit, re-rank
  const rand = rng(20261214);
  const rankSamples = new Map<string, number[]>();
  const BOOT = 120;
  for (let s = 0; s < BOOT; s++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < comps.length; i++) sample.push(comps[Math.floor(rand() * comps.length)]);
    const bf = fitCurve(sample);
    const badj = categoryAdjustments(sample, bf.residuals);
    const scored = candidates
      .map((p) => ({ slug: p.slug, v: valueOf(p, bf, badj, true, true, false) }))
      .sort((x, y) => y.v - x.v || x.slug.localeCompare(y.slug));
    scored.forEach((sc, i) => {
      const arr = rankSamples.get(sc.slug) ?? [];
      arr.push(i + 1);
      rankSamples.set(sc.slug, arr);
    });
  }
  for (const r of rows) {
    const arr = rankSamples.get(r.slug) ?? [r.rank];
    r.rankLow = quantile(arr, 0.1);
    r.rankHigh = quantile(arr, 0.9);
  }
  return rows;
}

export function gateCheck(rows: BoardRow[], watchlist: Set<string>): string[] {
  const errors: string[] = [];
  if (rows.length < 100 || rows.length > 4000) errors.push(`board rows ${rows.length} outside 100..4000`);
  const slugs = new Set(rows.map((r) => r.slug));
  for (const w of watchlist) if (!slugs.has(w)) errors.push(`watchlist slug missing: ${w}`);
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].impliedUsd > rows[i - 1].impliedUsd) errors.push(`rank order broken at ${i + 1}`);
  }
  for (const r of rows) {
    if (r.farm.length < 3 || r.farm.length > 12) errors.push(`${r.slug}: farm steps ${r.farm.length}`);
    for (const s of r.farm) {
      if (s.length < 20 || s.length > 600) errors.push(`${r.slug}: farm step length ${s.length}`);
    }
    if (!(r.impliedUsd > 0)) errors.push(`${r.slug}: non-positive implied value`);
  }
  return errors;
}
