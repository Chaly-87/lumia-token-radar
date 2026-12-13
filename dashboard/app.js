"use strict";
const DATA = window.RADAR || { model: {}, rows: [] };
const rows = DATA.rows || [];
const model = DATA.model || {};
const fmt = (n) => {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "k";
  return "$" + Math.round(n);
};
const el = (id) => document.getElementById(id);

const funnel = model.funnel || {};
const totalImplied = rows.reduce((s, r) => s + r.impliedUsd, 0);
el("kpis").innerHTML = [
  [rows.length, "protocols ranked"],
  [fmt(totalImplied), "combined implied value"],
  [model.comparables || 0, "live-token comparables"],
  [(funnel.watchlist || 0) + "/" + (funnel.watchlist || 0), "watchlist covered"],
  [model.holdout ? model.holdout.spearman : "—", "holdout rank correlation"],
].map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join("");

el("formula").textContent =
  `log(market cap) = ${model.a} + ${model.b} × log(TVL), fitted by Huber-reweighted regression on ${model.comparables} live-token protocols, then a capped 7-day growth term and a maturity term. A per-category adjustment was tested and excluded: on the sealed snapshot's holdout it raised the error, so the shipped model does not use it.`;
el("validation").textContent = model.holdout
  ? `Out-of-sample check (refit on 80%, scored on 20%): mean absolute percentage error ${Math.round(model.holdout.mape * 100)}%, Spearman rank correlation ${model.holdout.spearman}. Removing each term below shows what it earns:`
  : "";
el("ablation").innerHTML =
  "<tr><th>Term removed</th><th>Holdout error</th></tr>" +
  (model.ablation || []).map((a) => `<tr><td>${a.term}</td><td>${Math.round(a.mapeWithout * 100)}%</td></tr>`).join("");

const cats = [...new Set(rows.map((r) => r.category))].sort();
const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
el("cat").innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${c}</option>`).join("");
el("chain").innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${c}</option>`).join("");

const pinned = new Set();
function visible() {
  const q = el("q").value.toLowerCase();
  const cat = el("cat").value;
  const chain = el("chain").value;
  const watch = el("watchOnly").checked;
  const sort = el("sort").value;
  let out = rows.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)) &&
    (!cat || r.category === cat) &&
    (!chain || r.chains.includes(chain)) &&
    (!watch || r.watchlist));
  const key = { implied: "impliedUsd", readiness: "readiness", ev: "farmEvPerHourUsd", tvl: "tvlUsd" }[sort];
  out = [...out].sort((a, b) => b[key] - a[key]);
  return out;
}

function render() {
  const out = visible();
  el("count").textContent = `${out.length} of ${rows.length} protocols`;
  const maxBand = Math.max(...rows.map((r) => r.impliedHighUsd), 1);
  el("board").querySelector("tbody").innerHTML = out.map((r) => `
    <tr data-slug="${r.slug}">
      <td>${r.rank}</td>
      <td><strong>${r.name}</strong>${r.watchlist ? '<span class="badge">watchlist</span>' : ""}<br><small>${r.chains.join(", ")}</small></td>
      <td>${r.category}</td>
      <td>${fmt(r.tvlUsd)}</td>
      <td><strong>${fmt(r.impliedUsd)}</strong><br><small>${r.multiple}× TVL</small></td>
      <td>${fmt(r.impliedLowUsd)} – ${fmt(r.impliedHighUsd)}</td>
      <td>#${r.rankLow}–#${r.rankHigh}</td>
      <td><div class="meter"><i style="width:${r.readiness}%"></i></div>${r.readiness}/100</td>
      <td>${r.farmEvPerHourUsd > 0 ? "$" + r.farmEvPerHourUsd + "/h" : "—"}</td>
      <td><button class="pin ${pinned.has(r.slug) ? "on" : ""}" data-pin="${r.slug}">compare</button></td>
    </tr>`).join("");
  document.querySelectorAll("#board tbody tr").forEach((tr) => {
    tr.addEventListener("click", (e) => {
      if (e.target.dataset.pin) return;
      openDetail(tr.dataset.slug);
    });
  });
  document.querySelectorAll("[data-pin]").forEach((b) => {
    b.addEventListener("click", () => {
      const slug = b.dataset.pin;
      if (pinned.has(slug)) pinned.delete(slug);
      else if (pinned.size < 3) pinned.add(slug);
      renderCompare();
      render();
    });
  });
  void maxBand;
}

function renderCompare() {
  const sel = rows.filter((r) => pinned.has(r.slug));
  el("comparePanel").hidden = sel.length < 2;
  el("compare").innerHTML = sel.map((r) => `
    <div class="card"><h3>#${r.rank} ${r.name}</h3><dl>
      <dt>Implied</dt><dd>${fmt(r.impliedUsd)}</dd>
      <dt>Band</dt><dd>${fmt(r.impliedLowUsd)} – ${fmt(r.impliedHighUsd)}</dd>
      <dt>Rank range</dt><dd>#${r.rankLow}–#${r.rankHigh}</dd>
      <dt>Readiness</dt><dd>${r.readiness}/100</dd>
      <dt>Farm cost</dt><dd>$${r.farmCostUsd}</dd>
      <dt>Farm EV/h</dt><dd>$${r.farmEvPerHourUsd}</dd>
    </dl></div>`).join("");
}

function openDetail(slug) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  const lo = Math.log10(Math.max(r.impliedLowUsd, 1));
  const hi = Math.log10(Math.max(r.impliedHighUsd, 10));
  const mid = Math.log10(Math.max(r.impliedUsd, 1));
  const left = ((lo - 5) / 5) * 100;
  const width = Math.max(2, ((hi - lo) / 5) * 100);
  const dot = ((mid - 5) / 5) * 100;
  el("detailBody").innerHTML = `
    <h2>#${r.rank} ${r.name}</h2>
    <p>${r.category} · ${r.chains.join(", ")}${r.watchlist ? " · watchlist" : ""}</p>
    <div class="bar"><i style="left:${left}%;width:${width}%"></i><b style="left:${dot}%"></b></div>
    <dl class="kv">
      <dt>TVL</dt><dd>${fmt(r.tvlUsd)}</dd>
      <dt>Implied value</dt><dd>${fmt(r.impliedUsd)} (${r.multiple}× TVL)</dd>
      <dt>Uncertainty band</dt><dd>${fmt(r.impliedLowUsd)} – ${fmt(r.impliedHighUsd)}</dd>
      <dt>Rank stability</dt><dd>#${r.rankLow}–#${r.rankHigh} (bootstrap)</dd>
      <dt>Launch readiness</dt><dd>${r.readiness}/100</dd>
      <dt>Curve value</dt><dd>${fmt(r.breakdown.curveUsd)}</dd>
      <dt>Category ×</dt><dd>${r.breakdown.categoryAdj}</dd>
      <dt>Growth ×</dt><dd>${r.breakdown.growthMult}</dd>
      <dt>Maturity ×</dt><dd>${r.breakdown.maturityMult}</dd>
      <dt>Farm cost / time</dt><dd>$${r.farmCostUsd} · ${r.farmHours}h</dd>
      <dt>Farm EV/hour</dt><dd>$${r.farmEvPerHourUsd}</dd>
    </dl>
    <h3>Farm plan</h3>
    <ol>${r.farm.map((s) => `<li>${s}</li>`).join("")}</ol>
    <p><small>Readiness blends age, size, 7-day growth, chain breadth and category comparables density. It is a heuristic, printed so you can disagree with it.</small></p>`;
  el("detail").hidden = false;
}

el("closeDetail").addEventListener("click", () => (el("detail").hidden = true));
["q", "cat", "chain", "watchOnly", "sort"].forEach((id) => el(id).addEventListener("input", render));
render();

// deep-link for screenshots: ?detail=<slug> opens a detail view, ?filter=<text> pre-filters
const params = new URLSearchParams(location.search);
if (params.get("filter")) { el("q").value = params.get("filter"); render(); }
if (params.get("detail")) openDetail(params.get("detail"));
