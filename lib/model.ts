// lumia-radar-1 — implied-value model for pre-token protocols.
//
// The curve log(market cap) = a + b * log(TVL) is fitted on live-token
// comparables from the snapshot. A protocol without a token is then valued
// as if the market priced it like those comparables, adjusted for recent
// growth and maturity. Validation (deterministic holdout + ablation) is
// part of the fit so the board can print its own evidence.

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
  breakdown: {
    curveUsd: number;
    categoryAdj: number;
    growthMult: number;
    maturityMult: number;
  };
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

// ---------- small numeric helpers ----------

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function roundTo(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function median(values: number[]): number {
  return quantile(values, 0.5);
}

// ---------- snapshot parsing ----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const parsed = Number(value.trim().replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function pickNumber(rec: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const value = rec[key];
    if (value !== undefined && value !== null && value !== "") {
      return toNumber(value);
    }
  }
  return 0;
}

function pickString(rec: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return "";
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function epochToMs(value: number): number {
  // Snapshot epochs arrive either in seconds or milliseconds.
  return value > 1e12 ? value : value * 1000;
}

function snapshotTime(root: Record<string, unknown> | null): number {
  const fallback = Date.UTC(2026, 10, 14);
  if (!root) return fallback;
  const raw = root.as_of;
  if (typeof raw === "number" && Number.isFinite(raw)) return epochToMs(raw);
  if (typeof raw === "string" && raw.trim() !== "") {
    const text = raw.trim();
    if (/^-?\d+(\.\d+)?$/.test(text)) return epochToMs(Number(text));
    const parsed = Date.parse(text);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback;
}

function listedTime(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return epochToMs(value);
  if (typeof value === "string" && value.trim() !== "") {
    const text = value.trim();
    if (/^-?\d+(\.\d+)?$/.test(text)) return epochToMs(Number(text));
    const parsed = Date.parse(text);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function parseAgeDays(rec: Record<string, unknown>, snapMs: number): number {
  for (const key of ["age_days", "ageDays"]) {
    const value = rec[key];
    if (value !== undefined && value !== null && value !== "") {
      const parsed =
        typeof value === "number" ? value : Number(String(value).trim().replace(/,/g, ""));
      if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
    }
  }
  for (const key of ["listedAt", "listed_at"]) {
    const listed = listedTime(rec[key]);
    if (listed !== null) {
      return Math.max(0, Math.floor((snapMs - listed) / 86400000));
    }
  }
  return 365;
}

export function parseSnapshot(raw: unknown): {
  protocols: Protocol[];
  watchlist: Set<string>;
} {
  let items: unknown[] = [];
  let root: Record<string, unknown> | null = null;
  if (Array.isArray(raw)) {
    items = raw;
  } else if (isRecord(raw)) {
    root = raw;
    if (Array.isArray(raw.protocols)) items = raw.protocols;
    else if (Array.isArray(raw.items)) items = raw.items;
  }

  const watchlist = new Set<string>();
  if (root) {
    const rawWatch = root.watchlist ?? root.watchList;
    if (Array.isArray(rawWatch)) {
      for (const entry of rawWatch) {
        if (typeof entry === "string" && entry.trim() !== "") {
          watchlist.add(entry.trim());
        } else if (isRecord(entry) && typeof entry.slug === "string" && entry.slug.trim() !== "") {
          watchlist.add(entry.slug.trim());
        }
      }
    }
  }

  const snapMs = snapshotTime(root);
  const protocols: Protocol[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (name === "") continue;
    const slugField = typeof item.slug === "string" ? item.slug.trim() : "";
    const slug = slugField !== "" ? slugField : slugify(name);
    if (slug === "") continue;

    const mcap = pickNumber(item, ["mcap", "mcap_usd", "marketCap", "market_cap"]);
    const tvl = pickNumber(item, ["tvl", "tvl_usd", "tvlUsd"]);
    const symbol = pickString(item, ["symbol"]);
    const gecko = pickString(item, ["gecko_id", "geckoId", "coingeckoId"]);
    const hasToken = mcap > 0 || symbol !== "" || gecko !== "";

    const category = pickString(item, ["category"]) || "Other";

    let chains: string[] = [];
    if (Array.isArray(item.chains)) {
      chains = item.chains
        .filter((c): c is string => typeof c === "string" && c.trim() !== "")
        .map((c) => c.trim());
    } else {
      const single = pickString(item, ["chain"]);
      if (single !== "") chains = [single];
    }
    if (chains.length === 0) chains = ["Ethereum"];

    const change7d = pickNumber(item, ["change_7d", "change7d", "change_7Days"]);
    const ageDays = parseAgeDays(item, snapMs);

    const rawParent = item.parentProtocol ?? item.parent;
    let parent = "";
    if (typeof rawParent === "string") parent = rawParent.trim();
    else if (isRecord(rawParent)) parent = pickString(rawParent, ["name", "slug"]);

    protocols.push({
      name,
      slug,
      tvl,
      mcap,
      category,
      chains,
      change7d,
      ageDays,
      hasToken,
      parent,
    });
  }

  return { protocols, watchlist };
}

// ---------- launch-candidate rules ----------

const EXCLUDED_CATEGORIES = new Set([
  "bridge",
  "canonical bridge",
  "liquid staking",
  "liquid restaking",
  "restaked btc",
  "cex",
]);

const EXCHANGE_NAME_PREFIXES = [
  "binance",
  "coinbase",
  "bybit",
  "kraken",
  "bitget",
  "okx",
  "bitfinex",
  "gemini",
];

export function isLaunchCandidate(p: Protocol): boolean {
  if (p.hasToken || p.tvl <= 0) return false;

  const category = p.category.trim().toLowerCase();
  if (category.includes("exchange")) return false;
  if (EXCLUDED_CATEGORIES.has(category)) return false;

  const nameLower = p.name.trim().toLowerCase();
  for (const prefix of EXCHANGE_NAME_PREFIXES) {
    if (nameLower.startsWith(prefix)) return false;
  }

  if (p.parent.trim() !== "") return false;

  // Wrapped / staked / bridged listings are wrappers, not new launches.
  if (/\b(?:wrapped|staked|liquid staked|bridged)\b/i.test(p.name)) return false;
  // Mid-name version markers such as "V2" or "Version 3".
  if (/\bv[2-9](?:\.\d+)?\b/i.test(p.name)) return false;
  if (/\bversion\s*[2-9]\b/i.test(p.name)) return false;
  // Trailing version suffixes such as " V2", " v3.1" or " 2.0".
  if (/\s+(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i.test(p.name.trim())) return false;

  return true;
}

// ---------- value model ----------

export function growthMult(change7d: number): number {
  return 1 + (clamp(change7d, -50, 100) / 100) * 0.35;
}

export function maturityMult(ageDays: number): number {
  const capped = Math.min(Math.max(ageDays, 0), 1460);
  return 0.7 + 0.3 * (capped / 1460);
}

function weightedLine(
  xs: number[],
  ys: number[],
  ws: number[],
): { a: number; b: number } {
  let sw = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < xs.length; i++) {
    sw += ws[i];
    sx += ws[i] * xs[i];
    sy += ws[i] * ys[i];
  }
  if (sw <= 0) return { a: 0, b: 0 };
  const xbar = sx / sw;
  const ybar = sy / sw;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - xbar;
    numerator += ws[i] * dx * (ys[i] - ybar);
    denominator += ws[i] * dx * dx;
  }
  const b = denominator > 0 ? numerator / denominator : 0;
  return { a: ybar - b * xbar, b };
}

function fitCurve(comps: Protocol[]): { a: number; b: number; residuals: number[] } {
  if (comps.length === 0) return { a: 0, b: 0, residuals: [] };
  const xs = comps.map((p) => Math.log(p.tvl));
  const ys = comps.map((p) => Math.log(p.mcap));

  let weights = xs.map(() => 1);
  let { a, b } = weightedLine(xs, ys, weights);

  // Huber IRLS: three reweighting passes so a few extreme comparables
  // cannot drag the whole curve.
  for (let iter = 0; iter < 3; iter++) {
    const residuals = ys.map((y, i) => y - (a + b * xs[i]));
    const scale = Math.max(median(residuals.map((r) => Math.abs(r))) * 1.4826, 1e-6);
    weights = residuals.map((r) => {
      const u = Math.abs(r) / (1.345 * scale);
      return u < 1 ? 1 : 1 / u;
    });
    const next = weightedLine(xs, ys, weights);
    a = next.a;
    b = next.b;
  }

  const residuals = ys.map((y, i) => y - (a + b * xs[i]));
  return { a, b, residuals };
}

function categoryAdjustments(
  comps: Protocol[],
  residuals: number[],
): Map<string, number> {
  const byCategory = new Map<string, number[]>();
  comps.forEach((p, i) => {
    const bucket = byCategory.get(p.category) ?? [];
    bucket.push(residuals[i]);
    byCategory.set(p.category, bucket);
  });
  const adjustments = new Map<string, number>();
  for (const [category, bucket] of byCategory) {
    // Shrink small categories toward zero: n / (n + 8).
    adjustments.set(category, median(bucket) * (bucket.length / (bucket.length + 8)));
  }
  return adjustments;
}

function valueOf(
  p: Protocol,
  fit: { a: number; b: number },
  catAdj: Map<string, number>,
  useGrowth: boolean,
  useMaturity: boolean,
  useCat: boolean,
): number {
  const curve = Math.exp(fit.a + fit.b * Math.log(Math.max(p.tvl, 1)));
  const categoryFactor = useCat ? Math.exp(catAdj.get(p.category) ?? 0) : 1;
  const growthFactor = useGrowth ? growthMult(p.change7d) : 1;
  const maturityFactor = useMaturity ? maturityMult(p.ageDays) : 1;
  return curve * categoryFactor * growthFactor * maturityFactor;
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i) & 0xff;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function ranksWithTies(values: number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((x, y) => x.v - y.v);
  const ranks = new Array<number>(values.length).fill(0);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && order[end + 1].v === order[start].v) end++;
    const average = (start + end) / 2 + 1;
    for (let k = start; k <= end; k++) ranks[order[k].i] = average;
    start = end + 1;
  }
  return ranks;
}

function spearman(xs: number[], ys: number[]): number {
  if (xs.length < 2) return 0;
  const rx = ranksWithTies(xs);
  const ry = ranksWithTies(ys);
  const meanX = rx.reduce((sum, v) => sum + v, 0) / rx.length;
  const meanY = ry.reduce((sum, v) => sum + v, 0) / ry.length;
  let numerator = 0;
  let denomX = 0;
  let denomY = 0;
  for (let i = 0; i < rx.length; i++) {
    const dx = rx[i] - meanX;
    const dy = ry[i] - meanY;
    numerator += dx * dy;
    denomX += dx * dx;
    denomY += dy * dy;
  }
  if (denomX <= 0 || denomY <= 0) return 0;
  return numerator / Math.sqrt(denomX * denomY);
}

function mapeOf(
  test: Protocol[],
  fit: { a: number; b: number },
  catAdj: Map<string, number>,
  useGrowth: boolean,
  useMaturity: boolean,
  useCat: boolean,
): number {
  if (test.length === 0) return 0;
  let sum = 0;
  for (const p of test) {
    const predicted = valueOf(p, fit, catAdj, useGrowth, useMaturity, useCat);
    sum += Math.abs(predicted - p.mcap) / p.mcap;
  }
  return sum / test.length;
}

export function fitModel(protocols: Protocol[]): Fit {
  const comps = protocols.filter((p) => p.mcap > 0 && p.tvl > 0);
  const curve = fitCurve(comps);
  const catAdj = categoryAdjustments(comps, curve.residuals);
  const residualIqr = quantile(curve.residuals, 0.75) - quantile(curve.residuals, 0.25);

  // Deterministic 80/20 holdout keyed by slug hash, refit on train only.
  const train = comps.filter((p) => fnv1a(p.slug) % 100 < 80);
  const test = comps.filter((p) => fnv1a(p.slug) % 100 >= 80);
  const trainCurve = fitCurve(train);
  const trainCat = categoryAdjustments(train, trainCurve.residuals);
  const trainFit = { a: trainCurve.a, b: trainCurve.b };

  const holdoutMape = mapeOf(test, trainFit, trainCat, true, true, false);
  const predictions = test.map((p) => valueOf(p, trainFit, trainCat, true, true, false));
  const holdoutSpearman = spearman(
    predictions,
    test.map((p) => p.mcap),
  );

  const mapeWithCategory = mapeOf(test, trainFit, trainCat, true, true, true);
  const mapeWithoutGrowth = mapeOf(test, trainFit, trainCat, false, true, false);
  const mapeWithoutMaturity = mapeOf(test, trainFit, trainCat, true, false, false);

  return {
    a: curve.a,
    b: curve.b,
    comps: comps.length,
    residualIqr,
    catAdj,
    holdoutMape,
    holdoutSpearman,
    ablation: [
      {
        term: "Category adjustment included (excluded from the final model because it raised holdout error)",
        mapeWithout: mapeWithCategory,
      },
      { term: "Growth multiplier removed", mapeWithout: mapeWithoutGrowth },
      { term: "Maturity multiplier removed", mapeWithout: mapeWithoutMaturity },
    ],
  };
}

// ---------- farm plans ----------

const GAS_BY_CHAIN: Record<string, number> = {
  Ethereum: 12,
  Solana: 0.05,
  Arbitrum: 0.8,
  Base: 0.6,
  Optimism: 0.7,
  Polygon: 0.2,
  BSC: 0.3,
  Avalanche: 0.5,
  Tron: 0.4,
};

function gasFor(chain: string): number {
  if (chain in GAS_BY_CHAIN) return GAS_BY_CHAIN[chain];
  const lower = chain.toLowerCase();
  for (const [name, gas] of Object.entries(GAS_BY_CHAIN)) {
    if (name.toLowerCase() === lower) return gas;
  }
  return 0.5;
}

const CATEGORY_ACTIONS: Record<string, [string, string]> = {
  Dexes: [
    "Add liquidity to a core pool using the main trading pair and leave it in place for two weekly snapshots.",
    "Make one small swap between core assets each week so the wallet shows regular, varied trading activity.",
  ],
  Lending: [
    "Supply the capital as collateral in a main lending market and keep the position open across weekly checks.",
    "Borrow a small amount against the collateral and repay it within the same week to show complete borrow-and-repay use.",
  ],
  Yield: [
    "Deposit into a main yield vault and hold the position through two weekly snapshots without chasing the highest rate.",
    "Claim any rewards and restake them once, recording the amounts and transaction hashes in your log.",
  ],
  Bridge: [
    "Bridge a small amount to the destination chain and back, saving both bridge receipts with their dates.",
    "Repeat one small bridge transfer each week, alternating direction when fees stay reasonable.",
  ],
  "Liquid Staking": [
    "Stake the capital and hold the liquid staking receipt token through two weekly snapshots.",
    "Use the receipt token once in a partner pool or market, then record the position and hashes in your log.",
  ],
  Derivatives: [
    "Open one small, fully margined position and close it within the same week, keeping leverage at the minimum.",
    "Repeat one small fully margined trade each week and close it promptly, logging entry and exit hashes.",
  ],
  RWA: [
    "Complete the official onboarding checks, then make one qualified deposit sized to the capital plan.",
    "Hold the position through two weekly snapshots and keep statements or records for every step.",
  ],
  "Risk Curators": [
    "Deposit into a curated vault and hold through two weekly snapshots, noting the curator and vault name.",
    "Add a second, smaller deposit one week later and record both deposits in the dated log.",
  ],
  "Onchain Capital Allocators": [
    "Allocate to the flagship strategy or vault and hold through two weekly snapshots without frequent switching.",
    "Make one recorded rebalance or follow-up allocation and note the reason and date in your log.",
  ],
};

const DEFAULT_ACTIONS: [string, string] = [
  "Make one qualified deposit or trade sized to the capital plan and hold it through two weekly snapshots.",
  "Take a second, different qualifying action the following week and record both actions with dates and hashes.",
];

function actionsFor(category: string): [string, string] {
  if (category in CATEGORY_ACTIONS) return CATEGORY_ACTIONS[category];
  const lower = category.toLowerCase();
  for (const [name, actions] of Object.entries(CATEGORY_ACTIONS)) {
    if (name.toLowerCase() === lower) return actions;
  }
  return DEFAULT_ACTIONS;
}

export function farmPlan(p: Protocol): { steps: string[]; costUsd: number; hours: number } {
  const chain = p.chains[0] ?? "Ethereum";
  const gas = gasFor(chain);
  const capital = p.tvl >= 1e9 ? 250 : p.tvl >= 1e8 ? 150 : p.tvl >= 1e7 ? 100 : 50;
  const holdDays = p.ageDays >= 730 ? 60 : p.ageDays >= 365 ? 45 : 30;
  const [firstAction, secondAction] = actionsFor(p.category);

  const steps = [
    `Create a fresh wallet used only for ${p.name}; write the seed phrase offline and never share it. Fund it with about $${capital} plus about $${gas} for gas on ${chain}.`,
    `Main action sized at about $${capital}: ${firstAction}`,
    `Second action, different from the first: ${secondAction} Record every transaction hash in a dated log.`,
    `Repeat the main action once a week for at least ${holdDays} days, keeping amounts consistent and avoiding last-minute bursts. Note each weekly action in the same dated log.`,
    `Check points or eligibility only on the official ${p.name} website or app. Never pay anyone to claim, unlock, or verify an airdrop, and ignore direct messages asking for wallet access.`,
    `After ${holdDays} days, review the position and your log. Keep, reduce, or exit gradually based on costs and risk, and archive the log with dates and hashes for your records.`,
  ];

  return {
    steps,
    costUsd: roundTo(gas * 9 + 3, 2),
    hours: roundTo(0.5 + holdDays / 7, 1),
  };
}

// ---------- readiness ----------

export function readinessScore(p: Protocol, catDensity: number): number {
  const agePart = clamp01(p.ageDays / 1095) * 30;
  const sizePart = clamp01(Math.log10(Math.max(p.tvl, 1)) / 9) * 25;
  const growthPart = clamp01((p.change7d + 20) / 70) * 20;
  const breadthPart = clamp01((p.chains.length - 1) / 4) * 10;
  const densityPart = clamp01(catDensity / 12) * 15;
  return Math.round(agePart + sizePart + growthPart + breadthPart + densityPart);
}

// ---------- board construction ----------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return function next(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildBoard(
  protocols: Protocol[],
  watchlist: Set<string>,
  fit: Fit,
): BoardRow[] {
  const comps = protocols.filter((p) => p.mcap > 0 && p.tvl > 0);
  const density = new Map<string, number>();
  for (const p of comps) density.set(p.category, (density.get(p.category) ?? 0) + 1);

  // Watchlist protocols only need to be pre-token with real TVL; every
  // other protocol must also pass the launch-candidate rules.
  const candidates = protocols.filter((p) =>
    watchlist.has(p.slug) ? !p.hasToken && p.tvl > 0 : isLaunchCandidate(p),
  );

  const fitPoint = { a: fit.a, b: fit.b };
  const halfBand = Math.exp(fit.residualIqr / 2);

  interface Draft {
    p: Protocol;
    implied: number;
    impliedUsd: number;
    plan: { steps: string[]; costUsd: number; hours: number };
    evPerHour: number;
  }

  const drafts: Draft[] = candidates.map((p) => {
    // Final values exclude the category adjustment (see ablation).
    const implied = valueOf(p, fitPoint, fit.catAdj, true, true, false);
    const plan = farmPlan(p);
    const expected = (implied * 0.01) / 50000;
    const evPerHour = roundTo(Math.max(0, (expected - plan.costUsd) / plan.hours), 2);
    return { p, implied, impliedUsd: Math.round(implied), plan, evPerHour };
  });

  drafts.sort(
    (x, y) =>
      y.impliedUsd - x.impliedUsd || (x.p.slug < y.p.slug ? -1 : x.p.slug > y.p.slug ? 1 : 0),
  );

  // Deterministic bootstrap: resample comparables, refit, re-rank.
  const sampledPositions = new Map<string, number[]>();
  for (const draft of drafts) sampledPositions.set(draft.p.slug, []);
  if (comps.length > 0 && drafts.length > 0) {
    const random = mulberry32(20261214);
    for (let iteration = 0; iteration < 120; iteration++) {
      const sample: Protocol[] = [];
      for (let i = 0; i < comps.length; i++) {
        sample.push(comps[Math.floor(random() * comps.length)]);
      }
      const bootCurve = fitCurve(sample);
      const bootCat = categoryAdjustments(sample, bootCurve.residuals);
      const bootFit = { a: bootCurve.a, b: bootCurve.b };
      const scored = drafts.map((draft) => ({
        slug: draft.p.slug,
        value: Math.round(valueOf(draft.p, bootFit, bootCat, true, true, false)),
      }));
      scored.sort(
        (x, y) => y.value - x.value || (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0),
      );
      scored.forEach((entry, index) => {
        sampledPositions.get(entry.slug)?.push(index + 1);
      });
    }
  }

  return drafts.map((draft, index) => {
    const p = draft.p;
    const positions = sampledPositions.get(p.slug) ?? [];
    const lowQuantile =
      positions.length > 0 ? clamp(Math.round(quantile(positions, 0.1)), 1, drafts.length) : index + 1;
    const highQuantile =
      positions.length > 0 ? clamp(Math.round(quantile(positions, 0.9)), 1, drafts.length) : index + 1;
    const curveUsd = Math.round(
      Math.exp(fit.a + fit.b * Math.log(Math.max(p.tvl, 1))),
    );

    return {
      rank: index + 1,
      name: p.name,
      slug: p.slug,
      category: p.category,
      chains: [...p.chains],
      tvlUsd: Math.round(p.tvl),
      impliedUsd: draft.impliedUsd,
      implied_value_usd: draft.impliedUsd,
      impliedLowUsd: Math.round(draft.implied / halfBand),
      impliedHighUsd: Math.round(draft.implied * halfBand),
      multiple: roundTo(draft.implied / Math.max(p.tvl, 1), 4),
      readiness: readinessScore(p, density.get(p.category) ?? 0),
      rankLow: Math.min(lowQuantile, highQuantile),
      rankHigh: Math.max(lowQuantile, highQuantile),
      farmCostUsd: draft.plan.costUsd,
      farmHours: draft.plan.hours,
      farmEvPerHourUsd: draft.evPerHour,
      watchlist: watchlist.has(p.slug),
      farm: draft.plan.steps,
      farm_steps: draft.plan.steps,
      breakdown: {
        curveUsd,
        categoryAdj: 1,
        growthMult: roundTo(growthMult(p.change7d), 3),
        maturityMult: roundTo(maturityMult(p.ageDays), 3),
      },
    };
  });
}

// ---------- quality gate ----------

export function gateCheck(rows: BoardRow[], watchlist: Set<string>): string[] {
  const errors: string[] = [];

  if (rows.length < 100) {
    errors.push(`board has ${rows.length} rows; at least 100 are required`);
  }
  if (rows.length > 4000) {
    errors.push(`board has ${rows.length} rows; at most 4000 are allowed`);
  }

  const present = new Set(rows.map((row) => row.slug));
  for (const slug of watchlist) {
    if (!present.has(slug)) errors.push(`watchlist slug missing from board: ${slug}`);
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.rank !== i + 1) {
      errors.push(`rank sequence broken at position ${i + 1}: found rank ${row.rank}`);
    }
    if (i > 0 && row.impliedUsd > rows[i - 1].impliedUsd) {
      errors.push(`rank order broken at rank ${row.rank}: implied value increases`);
    }
    if (row.impliedUsd <= 0) {
      errors.push(`non-positive implied value for ${row.slug}`);
    }
    const steps = row.farm_steps ?? row.farm ?? [];
    if (steps.length < 3 || steps.length > 12) {
      errors.push(
        `farm plan for ${row.slug} has ${steps.length} steps; expected 3 to 12`,
      );
    }
    steps.forEach((step, stepIndex) => {
      if (step.length < 20 || step.length > 600) {
        errors.push(
          `farm step ${stepIndex + 1} for ${row.slug} has length ${step.length}; expected 20 to 600`,
        );
      }
    });
  }

  return errors;
}
