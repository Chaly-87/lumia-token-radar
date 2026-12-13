// Token Radar entry point.
//
// Reads a protocol snapshot, fits the implied-value model, builds the
// ranked board, enforces the quality gate, and writes board.json,
// data.js, the dashboard, and dossier.json into the output directory.
// Node standard library only; no network, no dependencies.

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildBoard, fitModel, gateCheck, parseSnapshot } from "./lib/model.ts";

function roundTo(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function inputPathFromArgs(argv: string[]): string {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--input" && argv[i + 1]) return argv[i + 1];
    if (arg.startsWith("--input=")) return arg.slice("--input=".length);
  }
  return "/input/snapshot.json";
}

async function buildDossier(entryDir: string, outDir: string, fallback: unknown): Promise<unknown> {
  const vendorPath = path.join(entryDir, "vendor", "makefun-board.ts");
  if (!existsSync(vendorPath)) return fallback;

  const caps = {
    text_max_bytes: 65536,
    screenshots: { max: 4, max_bytes: 524288 },
    dashboard: { max_files: 400, max_bytes: 4194304 },
  };

  try {
    const mod = await import(pathToFileURL(vendorPath).href);
    const build = mod.buildDossier ?? mod.default?.buildDossier ?? mod.default;
    if (typeof build !== "function") return fallback;
    // The kit builder reads board.json, dashboard/, and screenshots/
    // from the output directory and returns the dossier bytes.
    const result = await build(outDir, caps);
    if (result instanceof Uint8Array) return result;
    if (typeof result === "string" && result.trim() !== "") return result;
    if (result && typeof result === "object") return result;
    return fallback;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`dossier builder failed, using fallback dossier: ${detail}`);
    return fallback;
  }
}

async function run(): Promise<void> {
  const entryDir = path.dirname(fileURLToPath(import.meta.url));
  const inputPath = inputPathFromArgs(process.argv.slice(2));
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  mkdirSync(outDir, { recursive: true });

  const raw: unknown = JSON.parse(readFileSync(inputPath, "utf8"));
  const { protocols, watchlist } = parseSnapshot(raw);
  const fit = fitModel(protocols);
  const rows = buildBoard(protocols, watchlist, fit);

  const errors = gateCheck(rows, watchlist);
  if (errors.length > 0) {
    for (const error of errors.slice(0, 20)) console.error(error);
    process.exit(1);
  }

  const categoryAdjustments: Record<string, number> = {};
  for (const category of [...fit.catAdj.keys()].sort()) {
    categoryAdjustments[category] = roundTo(Math.exp(fit.catAdj.get(category) ?? 0), 3);
  }

  const liveToken = protocols.filter((p) => p.hasToken).length;
  const board = {
    model: {
      name: "lumia-radar-1",
      formula:
        "Implied value = exp(a + b * ln(TVL)) * growth multiplier * maturity multiplier. The curve is fitted by Huber-weighted log-log regression on live-token comparables (market cap > 0 and TVL > 0). A per-category adjustment was fitted and tested, then excluded from the final value because it raised holdout error in ablation; breakdown.categoryAdj therefore stays at 1.",
      a: roundTo(fit.a, 4),
      b: roundTo(fit.b, 4),
      comparables: fit.comps,
      residualIqr: roundTo(fit.residualIqr, 3),
      holdout: {
        mape: roundTo(fit.holdoutMape, 3),
        spearman: roundTo(fit.holdoutSpearman, 3),
        note: "Deterministic 80/20 split by FNV-1a slug hash: hash % 100 below 80 trains, 80 or above tests. The curve and category adjustments are refit on the training split only, then scored on the held-out protocols.",
      },
      ablation: fit.ablation.map((entry) => ({
        term: entry.term,
        mapeWithout: roundTo(entry.mapeWithout, 3),
      })),
      categoryAdjustments,
      funnel: {
        snapshotProtocols: protocols.length,
        liveToken,
        preToken: protocols.length - liveToken,
        watchlist: watchlist.size,
        boardRows: rows.length,
      },
      farmEvAssumption:
        "Illustrative farm economics: expected value assumes 1% of implied value shared across 50,000 wallets, so expected = implied * 0.01 / 50000 and EV per hour = (expected - cost) / hours, floored at 0. This is a planning assumption, not a promise that any token or airdrop will exist.",
    },
    rows,
  };

  writeFileSync(path.join(outDir, "board.json"), JSON.stringify(board, null, 1) + "\n", "utf8");
  writeFileSync(path.join(outDir, "data.js"), "window.RADAR = " + JSON.stringify(board) + ";\n", "utf8");

  for (const dir of ["dashboard", "screenshots"]) {
    const source = path.join(entryDir, dir);
    if (existsSync(source)) {
      cpSync(source, path.join(outDir, dir), { recursive: true });
    }
  }

  const rowSlugs = new Set(rows.map((row) => row.slug));
  const covered = [...watchlist].filter((slug) => rowSlugs.has(slug)).length;
  const fallback = {
    format: "lumia-dossier-fallback/1",
    note: "Vendor dossier builder unavailable; this fallback dossier embeds the model summary and the top 10 board rows.",
    competition: "token-radar-01",
    boardRows: rows.length,
    watchlistCovered: covered,
    model: board.model,
    top10: rows.slice(0, 10),
  };

  const dossier = await buildDossier(entryDir, outDir, fallback);
  if (dossier instanceof Uint8Array) {
    writeFileSync(path.join(outDir, "dossier.json"), dossier);
  } else {
    const dossierText =
      typeof dossier === "string"
        ? dossier.endsWith("\n")
          ? dossier
          : dossier + "\n"
        : JSON.stringify(dossier, null, 1) + "\n";
    writeFileSync(path.join(outDir, "dossier.json"), dossierText, "utf8");
  }

  console.log(`board: ${rows.length} rows, watchlist ${covered}/${watchlist.size}, comps ${fit.comps}`);
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exit(1);
});
