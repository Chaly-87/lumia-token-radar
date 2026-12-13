// Token Radar dashboard logic.
// Reads window.RADAR (written by the generator as data.js) and renders
// KPIs, model validation, the filterable board, pin-to-compare cards,
// and a per-protocol detail panel. No network calls; all data is local.

(function () {
  "use strict";

  var RADAR = window.RADAR || {};
  var model = RADAR.model || {};
  var rows = Array.isArray(RADAR.rows) ? RADAR.rows : [];

  var kpisEl = document.getElementById("kpis");
  var formulaEl = document.getElementById("formula");
  var validationEl = document.getElementById("validation");
  var ablationBodyEl = document.getElementById("ablationBody");
  var farmAssumptionEl = document.getElementById("farmAssumption");
  var funnelEl = document.getElementById("funnel");
  var qEl = document.getElementById("q");
  var catEl = document.getElementById("cat");
  var chainEl = document.getElementById("chain");
  var watchOnlyEl = document.getElementById("watchOnly");
  var sortEl = document.getElementById("sort");
  var countEl = document.getElementById("count");
  var boardBodyEl = document.getElementById("boardBody");
  var comparePanelEl = document.getElementById("comparePanel");
  var compareEl = document.getElementById("compare");
  var detailEl = document.getElementById("detail");
  var detailBodyEl = document.getElementById("detailBody");
  var closeDetailEl = document.getElementById("closeDetail");

  var pins = [];
  var selectedSlug = null;

  // Shared log10 scale for detail band bars, spanning the whole board.
  var minLog = Infinity;
  var maxLog = -Infinity;
  rows.forEach(function (row) {
    [row.impliedLowUsd, row.impliedHighUsd].forEach(function (value) {
      var logged = Math.log10(Math.max(Number(value) || 1, 1));
      if (logged < minLog) minLog = logged;
      if (logged > maxLog) maxLog = logged;
    });
  });
  if (!isFinite(minLog) || !isFinite(maxLog)) {
    minLog = 0;
    maxLog = 1;
  }
  if (maxLog <= minLog) maxLog = minLog + 1;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function fmtUsd(value) {
    var n = Number(value);
    if (!isFinite(n)) return "—";
    var abs = Math.abs(n);
    if (abs >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (abs >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
    if (abs >= 1e3) return "$" + (n / 1e3).toFixed(1) + "k";
    if (abs > 0 && abs < 1) return "$" + n.toFixed(2);
    return "$" + Math.round(n).toLocaleString("en-US");
  }

  function fmtExactUsd(value) {
    var n = Number(value);
    if (!isFinite(n)) return "—";
    return "$" + Math.round(n).toLocaleString("en-US");
  }

  function fmtMoney(value) {
    var n = Number(value);
    if (!isFinite(n)) return "—";
    return "$" + n.toFixed(2);
  }

  function multipleText(row) {
    return (Number(row.multiple) || 0).toFixed(2) + "× TVL";
  }

  function bandText(row) {
    return fmtUsd(row.impliedLowUsd) + " – " + fmtUsd(row.impliedHighUsd);
  }

  function rangeText(row) {
    return "#" + row.rankLow + "–#" + row.rankHigh;
  }

  function evText(row) {
    var ev = Number(row.farmEvPerHourUsd) || 0;
    return ev > 0 ? "$" + ev.toFixed(2) + "/h" : "—";
  }

  function logPosition(value) {
    var logged = Math.log10(Math.max(Number(value) || 1, 1));
    var pct = ((logged - minLog) / (maxLog - minLog)) * 100;
    return Math.min(100, Math.max(0, pct));
  }

  function kvList(pairs) {
    var list = el("dl", "kv");
    pairs.forEach(function (pair) {
      list.appendChild(el("dt", null, pair[0]));
      list.appendChild(el("dd", null, pair[1]));
    });
    return list;
  }

  function findRow(slug) {
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slug === slug) return rows[i];
    }
    return null;
  }

  // ---------- header, validation, funnel ----------

  function renderKpis() {
    var combined = rows.reduce(function (sum, row) {
      return sum + (Number(row.impliedUsd) || 0);
    }, 0);
    var covered = rows.filter(function (row) {
      return row.watchlist;
    }).length;
    var watchTotal =
      model.funnel && typeof model.funnel.watchlist === "number"
        ? model.funnel.watchlist
        : covered;
    var spearman =
      model.holdout && typeof model.holdout.spearman === "number"
        ? model.holdout.spearman.toFixed(3)
        : "—";

    var cards = [
      ["Protocols ranked", String(rows.length), "Pre-token protocols on this board"],
      ["Combined implied value", fmtUsd(combined), "Sum of point estimates; read with bands"],
      [
        "Live-token comparables",
        typeof model.comparables === "number" ? String(model.comparables) : "—",
        "Protocols used to fit the curve",
      ],
      ["Watchlist covered", covered + "/" + watchTotal, "Watchlist protocols present on the board"],
      ["Holdout Spearman", spearman, "Rank correlation on held-out protocols"],
    ];

    kpisEl.replaceChildren();
    cards.forEach(function (card) {
      var box = el("div", "kpi");
      box.appendChild(el("span", "kpi-label", card[0]));
      box.appendChild(el("strong", "kpi-value", card[1]));
      box.appendChild(el("span", "kpi-note", card[2]));
      kpisEl.appendChild(box);
    });
  }

  function renderModelText() {
    if (typeof model.a === "number" && typeof model.b === "number") {
      formulaEl.textContent =
        "Implied value = exp(" +
        model.a.toFixed(4) +
        " + " +
        model.b.toFixed(4) +
        " × ln TVL) × growth × maturity, fitted on " +
        (typeof model.comparables === "number" ? model.comparables : "the") +
        " live-token comparables by Huber-weighted log-log regression. A per-category adjustment was fitted and tested, then excluded from the final value because it raised holdout error; the breakdown therefore keeps category at ×1.00.";
    } else if (model.formula) {
      formulaEl.textContent = model.formula;
    }

    if (model.holdout && typeof model.holdout.mape === "number") {
      var mapePct = (model.holdout.mape * 100).toFixed(1);
      var spearmanText =
        typeof model.holdout.spearman === "number"
          ? model.holdout.spearman.toFixed(3)
          : "—";
      var iqrText =
        typeof model.residualIqr === "number"
          ? " The residual interquartile range (" +
            model.residualIqr.toFixed(3) +
            " in log space) sets each value band, so wider bands mean the comparables disagreed more."
          : "";
      validationEl.textContent =
        "On a deterministic 80/20 holdout split by slug hash, the refit model scores MAPE " +
        mapePct +
        "% and Spearman " +
        spearmanText +
        " against held-out live-token market caps." +
        iqrText;
    }

    ablationBodyEl.replaceChildren();
    var ablation = Array.isArray(model.ablation) ? model.ablation : [];
    if (ablation.length === 0) {
      var emptyRow = el("tr");
      var emptyCell = el("td", null, "No ablation data in this build.");
      emptyCell.colSpan = 2;
      emptyRow.appendChild(emptyCell);
      ablationBodyEl.appendChild(emptyRow);
    } else {
      ablation.forEach(function (entry) {
        var tr = el("tr");
        tr.appendChild(el("td", null, entry.term || "Variant"));
        var mape =
          typeof entry.mapeWithout === "number"
            ? (entry.mapeWithout * 100).toFixed(1) + "%"
            : "—";
        tr.appendChild(el("td", null, mape));
        ablationBodyEl.appendChild(tr);
      });
    }

    if (model.farmEvAssumption) {
      farmAssumptionEl.textContent = model.farmEvAssumption;
    }

    if (model.funnel) {
      var f = model.funnel;
      funnelEl.textContent =
        "Funnel: " +
        Number(f.snapshotProtocols || 0).toLocaleString("en-US") +
        " snapshot protocols → " +
        Number(f.liveToken || 0).toLocaleString("en-US") +
        " with live tokens and " +
        Number(f.preToken || 0).toLocaleString("en-US") +
        " pre-token → " +
        Number(f.watchlist || 0).toLocaleString("en-US") +
        " on the watchlist → " +
        Number(f.boardRows || 0).toLocaleString("en-US") +
        " rows on this board after rule-based exclusions (live tokens, exchanges, bridges, staking wrappers, versioned redeployments, and child listings).";
    }
  }

  function populateSelects() {
    var categories = [];
    var chains = [];
    rows.forEach(function (row) {
      if (categories.indexOf(row.category) === -1) categories.push(row.category);
      (row.chains || []).forEach(function (chain) {
        if (chains.indexOf(chain) === -1) chains.push(chain);
      });
    });
    categories.sort(function (a, b) {
      return a.localeCompare(b);
    });
    chains.sort(function (a, b) {
      return a.localeCompare(b);
    });
    categories.forEach(function (category) {
      var option = el("option", null, category);
      option.value = category;
      catEl.appendChild(option);
    });
    chains.forEach(function (chain) {
      var option = el("option", null, chain);
      option.value = chain;
      chainEl.appendChild(option);
    });
  }

  // ---------- board table ----------

  function filteredRows() {
    var query = qEl.value.trim().toLowerCase();
    var category = catEl.value;
    var chain = chainEl.value;
    var watchOnly = watchOnlyEl.checked;
    var sortKey = sortEl.value;

    var list = rows.filter(function (row) {
      if (watchOnly && !row.watchlist) return false;
      if (category && row.category !== category) return false;
      if (chain && (row.chains || []).indexOf(chain) === -1) return false;
      if (query) {
        var inName = row.name.toLowerCase().indexOf(query) !== -1;
        var inSlug = row.slug.toLowerCase().indexOf(query) !== -1;
        if (!inName && !inSlug) return false;
      }
      return true;
    });

    var field =
      sortKey === "readiness"
        ? "readiness"
        : sortKey === "ev"
          ? "farmEvPerHourUsd"
          : sortKey === "tvl"
            ? "tvlUsd"
            : "impliedUsd";

    list.sort(function (a, b) {
      var primary = (Number(b[field]) || 0) - (Number(a[field]) || 0);
      if (primary !== 0) return primary;
      var secondary = (Number(b.impliedUsd) || 0) - (Number(a.impliedUsd) || 0);
      if (secondary !== 0) return secondary;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });

    return list;
  }

  function render() {
    var list = filteredRows();
    boardBodyEl.replaceChildren();

    if (rows.length === 0) {
      countEl.textContent =
        "No board data loaded. Run the generator to produce data.js, then reload this page.";
    } else {
      countEl.textContent =
        "Showing " +
        list.length +
        " of " +
        rows.length +
        " protocols" +
        (list.length !== rows.length ? " (filters active)" : "") +
        ".";
    }

    if (list.length === 0) {
      var emptyRow = el("tr", "empty-row");
      var emptyCell = el(
        "td",
        null,
        "No protocols match these filters. Clear the search or widen the category and chain filters.",
      );
      emptyCell.colSpan = 10;
      emptyRow.appendChild(emptyCell);
      boardBodyEl.appendChild(emptyRow);
      return;
    }

    list.forEach(function (row) {
      var tr = el("tr");
      tr.dataset.slug = row.slug;
      if (row.slug === selectedSlug) tr.classList.add("selected");

      tr.appendChild(el("td", "rank-cell", String(row.rank)));

      var protoCell = el("td", "proto");
      protoCell.appendChild(el("span", "proto-name", row.name));
      if (row.watchlist) protoCell.appendChild(el("span", "badge", "Watchlist"));
      protoCell.appendChild(el("span", "proto-chains", (row.chains || []).join(" · ")));
      tr.appendChild(protoCell);

      tr.appendChild(el("td", null, row.category));
      tr.appendChild(el("td", null, fmtUsd(row.tvlUsd)));

      var impliedCell = el("td", "implied-cell");
      impliedCell.appendChild(el("strong", null, fmtUsd(row.impliedUsd)));
      impliedCell.appendChild(el("span", "multiple", multipleText(row)));
      tr.appendChild(impliedCell);

      tr.appendChild(el("td", "band-cell", bandText(row)));
      tr.appendChild(el("td", "range-cell", rangeText(row)));

      var readinessCell = el("td");
      var meterWrap = el("div", "meter-wrap");
      var meter = el("div", "meter");
      var fill = el("div", "meter-fill");
      var readiness = Math.min(100, Math.max(0, Number(row.readiness) || 0));
      fill.style.width = readiness + "%";
      meter.appendChild(fill);
      meterWrap.appendChild(meter);
      meterWrap.appendChild(el("span", "readiness-val", String(row.readiness)));
      readinessCell.appendChild(meterWrap);
      tr.appendChild(readinessCell);

      var evCell = el("td", "ev-cell" + ((Number(row.farmEvPerHourUsd) || 0) > 0 ? " positive" : ""), evText(row));
      tr.appendChild(evCell);

      var actionCell = el("td");
      var pinned = pins.indexOf(row.slug) !== -1;
      var pinButton = el("button", "pin" + (pinned ? " on" : ""), pinned ? "Pinned" : "Pin");
      pinButton.type = "button";
      pinButton.setAttribute("aria-pressed", pinned ? "true" : "false");
      pinButton.setAttribute(
        "aria-label",
        (pinned ? "Remove " : "Pin ") + row.name + (pinned ? " from" : " for") + " comparison",
      );
      pinButton.addEventListener("click", function (event) {
        event.stopPropagation();
        togglePin(row.slug);
      });
      actionCell.appendChild(pinButton);
      tr.appendChild(actionCell);

      tr.addEventListener("click", function (event) {
        if (event.target.closest && event.target.closest(".pin")) return;
        openDetail(row);
      });

      boardBodyEl.appendChild(tr);
    });
  }

  // ---------- compare ----------

  function togglePin(slug) {
    var index = pins.indexOf(slug);
    if (index !== -1) {
      pins.splice(index, 1);
    } else if (pins.length < 3) {
      pins.push(slug);
    } else {
      return;
    }
    render();
    renderCompare();
  }

  function renderCompare() {
    compareEl.replaceChildren();
    comparePanelEl.hidden = pins.length < 2;

    pins.forEach(function (slug) {
      var row = findRow(slug);
      if (!row) return;
      var card = el("article", "compare-card");
      var title = el("h3", null, "#" + row.rank + " " + row.name);
      if (row.watchlist) title.appendChild(el("span", "badge", "Watchlist"));
      card.appendChild(title);
      card.appendChild(
        el("p", "meta", row.category + " · " + (row.chains || []).join(", ")),
      );
      card.appendChild(
        kvList([
          ["Implied value", fmtUsd(row.impliedUsd) + " (" + multipleText(row) + ")"],
          ["Band", bandText(row)],
          ["Rank range", rangeText(row)],
          ["Readiness", String(row.readiness) + "/100"],
          [
            "Farm cost",
            fmtMoney(row.farmCostUsd) + " · " + (Number(row.farmHours) || 0).toFixed(1) + "h",
          ],
          ["Farm EV/h", evText(row)],
        ]),
      );
      var remove = el("button", "unpin", "Remove");
      remove.type = "button";
      remove.addEventListener("click", function () {
        togglePin(row.slug);
      });
      card.appendChild(remove);
      compareEl.appendChild(card);
    });
  }

  // ---------- detail panel ----------

  function updateDetailParam(slug) {
    try {
      var url = new URL(window.location.href);
      if (slug) url.searchParams.set("detail", slug);
      else url.searchParams.delete("detail");
      window.history.replaceState(null, "", url.toString());
    } catch (error) {
      // Deep-link updates are best-effort (e.g. file:// restrictions).
    }
  }

  function openDetail(row) {
    selectedSlug = row.slug;
    detailBodyEl.replaceChildren();

    var head = el("div", "detail-head");
    var title = el("h2", null, "#" + row.rank + " " + row.name);
    title.id = "detail-title";
    if (row.watchlist) title.appendChild(el("span", "badge", "Watchlist"));
    head.appendChild(title);
    head.appendChild(
      el("p", "meta", row.category + " · " + (row.chains || []).join(", ")),
    );
    detailBodyEl.appendChild(head);

    detailBodyEl.appendChild(el("h3", null, "Implied value band (log scale)"));
    var bar = el("div", "band-bar");
    var segment = el("div", "band-segment");
    var left = logPosition(row.impliedLowUsd);
    var right = logPosition(row.impliedHighUsd);
    segment.style.left = left + "%";
    segment.style.width = Math.max(right - left, 1) + "%";
    bar.appendChild(segment);
    var marker = el("div", "band-marker");
    marker.style.left = logPosition(row.impliedUsd) + "%";
    bar.appendChild(marker);
    detailBodyEl.appendChild(bar);

    var labels = el("div", "band-labels");
    labels.appendChild(el("span", null, fmtUsd(row.impliedLowUsd)));
    labels.appendChild(el("strong", null, fmtUsd(row.impliedUsd)));
    labels.appendChild(el("span", null, fmtUsd(row.impliedHighUsd)));
    detailBodyEl.appendChild(labels);
    detailBodyEl.appendChild(
      el(
        "p",
        "meta",
        "The white marker is the point estimate; the shaded segment is the uncertainty band on a log10 scale shared by the whole board.",
      ),
    );

    var breakdown = row.breakdown || {};
    var ev = Number(row.farmEvPerHourUsd) || 0;
    detailBodyEl.appendChild(el("h3", null, "Breakdown"));
    detailBodyEl.appendChild(
      kvList([
        ["TVL", fmtUsd(row.tvlUsd) + " (" + fmtExactUsd(row.tvlUsd) + ")"],
        [
          "Implied value",
          fmtUsd(row.impliedUsd) + " (" + fmtExactUsd(row.impliedUsd) + ", " + multipleText(row) + ")",
        ],
        ["Value band", bandText(row)],
        [
          "Rank stability (bootstrap)",
          rangeText(row) + " (point rank #" + row.rank + ")",
        ],
        ["Readiness", String(row.readiness) + "/100"],
        ["Curve value", fmtUsd(breakdown.curveUsd)],
        [
          "Category adjustment",
          "×" + (Number(breakdown.categoryAdj) || 1).toFixed(2) + " (excluded from final value)",
        ],
        ["Growth multiplier", "×" + (Number(breakdown.growthMult) || 1).toFixed(3)],
        ["Maturity multiplier", "×" + (Number(breakdown.maturityMult) || 1).toFixed(3)],
        [
          "Farm cost / time",
          fmtMoney(row.farmCostUsd) + " · " + (Number(row.farmHours) || 0).toFixed(1) + " hours",
        ],
        [
          "Farm EV/h",
          ev > 0
            ? "$" + ev.toFixed(2) + " per hour"
            : "— (expected value does not cover cost under the stated assumption)",
        ],
      ]),
    );

    detailBodyEl.appendChild(el("h3", null, "Farm plan"));
    var planList = el("ol", "farm-plan");
    var steps = row.farm_steps || row.farm || [];
    steps.forEach(function (step) {
      planList.appendChild(el("li", null, step));
    });
    detailBodyEl.appendChild(planList);

    detailBodyEl.appendChild(
      el(
        "p",
        "note",
        "Readiness is a heuristic score from age, size, recent growth, chain breadth, and category density. It describes how established a protocol looks, not the probability or timing of any token launch. Farm plans are research checklists, not financial advice.",
      ),
    );

    detailEl.hidden = false;
    detailEl.scrollTop = 0;
    updateDetailParam(row.slug);
    render();
  }

  function closeDetail() {
    detailEl.hidden = true;
    selectedSlug = null;
    updateDetailParam(null);
    render();
  }

  // ---------- wiring & deep links ----------

  qEl.addEventListener("input", render);
  catEl.addEventListener("input", render);
  catEl.addEventListener("change", render);
  chainEl.addEventListener("input", render);
  chainEl.addEventListener("change", render);
  watchOnlyEl.addEventListener("input", render);
  watchOnlyEl.addEventListener("change", render);
  sortEl.addEventListener("input", render);
  sortEl.addEventListener("change", render);
  closeDetailEl.addEventListener("click", closeDetail);
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !detailEl.hidden) closeDetail();
  });

  var params = new URLSearchParams(window.location.search);
  var filterParam = params.get("filter");
  if (filterParam) qEl.value = filterParam;

  renderKpis();
  renderModelText();
  populateSelects();
  render();
  renderCompare();

  var detailParam = params.get("detail");
  if (detailParam) {
    var target = findRow(detailParam);
    if (!target) {
      var lowered = detailParam.toLowerCase();
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].slug.toLowerCase() === lowered) {
          target = rows[i];
          break;
        }
      }
    }
    if (target) openDetail(target);
  }
})();
