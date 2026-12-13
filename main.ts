// Lumia Token Radar — entrypoint for make.fun token-radar-01.
// Reads the sealed snapshot, writes board.json, data.js, dashboard/,
// screenshots/ and dossier.json to the output directory. Deterministic:
// two runs write identical bytes. Node 22.18+, standard library only.

import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSnapshot, fitModel, buildBoard, gateCheck } from "./lib/model.ts";

const here = dirname(fileURLToPath(import.meta.url));

function argValue(flag: string): string | null {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

const inputPath = argValue("--input") ?? "/input/snapshot.json";
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

const raw = JSON.parse(readFileSync(inputPath, "utf8")) as unknown;
const { protocols, watchlist } = parseSnapshot(raw);
const fit = fitModel(protocols);
const rows = buildBoard(protocols, watchlist, fit);

const errors = gateCheck(rows, watchlist);
if (errors.length) {
  console.error(`gate failed:\n${errors.slice(0, 20).join("\n")}`);
  process.exit(1);
}

const liveToken = protocols.filter((p) => p.hasToken).length;
const board = {
  model: {
    name: "lumia-radar-1",
    formula:
      "implied = exp(a + b*ln(TVL)) * growth * maturity; curve fitted by Huber-reweighted OLS on log(mcap) vs log(TVL) over the snapshot's live-token protocols; category term excluded after holdout ablation showed it hurt MAPE on the sealed snapshot",
    a: Math.round(fit.a * 10000) / 10000,
    b: Math.round(fit.b * 10000) / 10000,
    comparables: fit.comps,
    residualIqr: Math.round(fit.residualIqr * 1000) / 1000,
    holdout: {
      mape: Math.round(fit.holdoutMape * 1000) / 1000,
      spearman: Math.round(fit.holdoutSpearman * 1000) / 1000,
      note: "deterministic 80/20 split by slug hash; refit on train only",
    },
    ablation: fit.ablation.map((x) => ({ term: x.term, mapeWithout: Math.round(x.mapeWithout * 1000) / 1000 })),
    categoryAdjustments: Object.fromEntries(
      [...fit.catAdj.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([k, v]) => [k, Math.round(Math.exp(v) * 1000) / 1000]),
    ),
    funnel: {
      snapshotProtocols: protocols.length,
      liveToken,
      preToken: protocols.length - liveToken,
      watchlist: watchlist.size,
      boardRows: rows.length,
    },
    farmEvAssumption:
      "expected airdrop value assumes qualifying farmers collectively capture 1% of implied value across 50,000 wallets; EV/hour = (expected - cost) / hours, floored at 0",
  },
  rows,
};

mkdirSync(outDir, { recursive: true });
const boardJson = JSON.stringify(board, null, 1) + "\n";
writeFileSync(join(outDir, "board.json"), boardJson);
writeFileSync(join(outDir, "data.js"), `window.RADAR = ${JSON.stringify(board)};\n`);

const dashSrc = join(here, "dashboard");
if (existsSync(dashSrc)) cpSync(dashSrc, join(outDir, "dashboard"), { recursive: true });
const shotsSrc = join(here, "screenshots");
if (existsSync(shotsSrc)) cpSync(shotsSrc, join(outDir, "screenshots"), { recursive: true });

// dossier.json — written by the kit's vendor/makefun-board.ts when present;
// otherwise a local equivalent carrying the same facts the judge reads.
let dossier: unknown = null;
const vendorPath = join(here, "vendor", "makefun-board.ts");
if (existsSync(vendorPath)) {
  const vendor = (await import(vendorPath)) as { buildDossier?: (dir: string, caps: unknown) => Uint8Array };
  if (typeof vendor.buildDossier === "function")
    dossier = vendor.buildDossier(outDir, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } });
}
if (!dossier) {
  dossier = {
    format: "lumia-dossier-fallback/1",
    note: "replace with vendor/makefun-board.ts buildDossier output from the official kit before submission",
    competition: "token-radar-01",
    boardRows: rows.length,
    watchlistCovered: rows.filter((r) => r.watchlist).length,
    model: board.model,
    top10: rows.slice(0, 10).map((r) => ({ rank: r.rank, name: r.name, impliedUsd: r.impliedUsd, readiness: r.readiness })),
  };
}
writeFileSync(join(outDir, "dossier.json"), dossier instanceof Uint8Array ? dossier : JSON.stringify(dossier, null, 1) + "\n");

console.log(`board: ${rows.length} rows, watchlist ${rows.filter((r) => r.watchlist).length}/${watchlist.size}, comps ${fit.comps}`);
