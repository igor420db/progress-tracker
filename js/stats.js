import {
  CATEGORIES,
  MATERIAL_STATUSES,
  normalizeCategoryKey,
  getCategoryConfig,
  getSubcategoryLabel,
} from "./config.js";
import {
  getTodayLocal,
  formatDateKey,
  formatShortDate,
  formatRating,
  parseDateKey,
  getISOWeekInfo,
} from "./utils.js";
import { computeMaterialProgress, formatDuration } from "./library.js";

function shiftDateKeyDays(dateKey, days) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getEntryRating(entry) {
  const raw = entry.rating ?? entry.details?.rating;
  if (raw === null || raw === undefined || raw === "") return null;
  const num = Number(raw);
  return Number.isNaN(num) ? null : num;
}

function averageRating(entries) {
  const vals = entries.map(getEntryRating).filter((r) => r !== null);
  if (vals.length === 0) return null;
  return vals.reduce((s, v) => s + v, 0) / vals.length;
}

function roundNum(val, decimals = 1) {
  const factor = 10 ** decimals;
  return Math.round((Number(val) || 0) * factor) / factor;
}

export function initStats({ state }) {
  const root = document.getElementById("stats-root");
  const todayInit = getTodayLocal();
  const [ty, tm] = todayInit.split("-").map(Number);

  const st = {
    period: "month", // "week" | "month" | "year" | "all"
    anchorDate: todayInit,
    anchorYear: ty,
    anchorMonth: tm - 1,
    selectedCats: new Set(), // empty = All categories
    chartMetric: "time", // context-dependent: "logs" | "time" | "pages" | "km"
    showAllMaterials: false,
    // Film filters & sort
    filmSub: "all", // "all" | "movie" | "short_film" | "series"
    filmDirector: "",
    filmTag: "", // lowercased tag key
    filmSort: "recent", // "recent" | "rating" | "title" | "director" | "duration"
  };

  let chartInstance = null;

  function destroyChart() {
    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }
  }

  function getPeriodBounds() {
    if (st.period === "all") {
      return { start: null, end: null, label: "All time", sub: "Everything logged" };
    }
    if (st.period === "year") {
      return {
        start: `${st.anchorYear}-01-01`,
        end: `${st.anchorYear}-12-31`,
        label: String(st.anchorYear),
        sub: "Full year",
      };
    }
    if (st.period === "month") {
      const lastDay = new Date(st.anchorYear, st.anchorMonth + 1, 0).getDate();
      const dt = new Date(st.anchorYear, st.anchorMonth, 1);
      return {
        start: formatDateKey(st.anchorYear, st.anchorMonth, 1),
        end: formatDateKey(st.anchorYear, st.anchorMonth, lastDay),
        label: dt.toLocaleString("en-US", { month: "long", year: "numeric" }),
        sub: "",
      };
    }
    const info = getISOWeekInfo(st.anchorDate);
    return {
      start: info.weekStart,
      end: info.weekEnd,
      label: `Week ${info.isoWeek} · ${info.isoYear}`,
      sub: `${formatShortDate(info.weekStart)} – ${formatShortDate(info.weekEnd)}`,
    };
  }

  function shiftPeriod(delta) {
    if (st.period === "week") {
      st.anchorDate = shiftDateKeyDays(st.anchorDate, delta * 7);
      const [y, m] = st.anchorDate.split("-").map(Number);
      st.anchorYear = y;
      st.anchorMonth = m - 1;
    } else if (st.period === "month") {
      const dt = new Date(st.anchorYear, st.anchorMonth + delta, 1);
      st.anchorYear = dt.getFullYear();
      st.anchorMonth = dt.getMonth();
      st.anchorDate = formatDateKey(st.anchorYear, st.anchorMonth, 1);
    } else if (st.period === "year") {
      st.anchorYear += delta;
      st.anchorDate = `${st.anchorYear}-01-01`;
    }
    render();
  }

  function jumpToToday() {
    const today = getTodayLocal();
    const [y, m] = today.split("-").map(Number);
    st.anchorDate = today;
    st.anchorYear = y;
    st.anchorMonth = m - 1;
    render();
  }

  function inBounds(entryDate, bounds) {
    if (bounds.start && entryDate < bounds.start) return false;
    if (bounds.end && entryDate > bounds.end) return false;
    return true;
  }

  function matchesSelectedCats(entry) {
    if (st.selectedCats.size === 0) return true;
    return st.selectedCats.has(normalizeCategoryKey(entry.category));
  }

  function getSingleSelectedCat() {
    if (st.selectedCats.size !== 1) return null;
    return Array.from(st.selectedCats)[0];
  }

  function defaultChartMetricFor(singleCat) {
    if (singleCat === "books") return "pages";
    if (singleCat === "running" || singleCat === "hiking") return "km";
    if (singleCat === "film") return "logs";
    if (singleCat === "gym" || singleCat === "projects" || singleCat === "language") return "time";
    return "logs";
  }

  function toggleCategory(key) {
    const prevSingle = getSingleSelectedCat();
    if (key === "all") {
      st.selectedCats.clear();
    } else if (st.selectedCats.has(key)) {
      st.selectedCats.delete(key);
    } else {
      st.selectedCats.add(key);
    }
    const nextSingle = getSingleSelectedCat();
    if (nextSingle !== prevSingle) {
      st.chartMetric = defaultChartMetricFor(nextSingle);
      st.showAllMaterials = false;
    }
    render();
  }

  function getMetricExtractor(metric) {
    if (metric === "time") return (e) => Number(e.details?.duration_min) || 0;
    if (metric === "pages") return (e) => Number(e.details?.pages) || 0;
    if (metric === "km") return (e) => Number(e.details?.distance_km) || 0;
    return () => 1;
  }

  function getMetricUnit(metric) {
    if (metric === "time") return "min";
    if (metric === "pages") return "pages";
    if (metric === "km") return "km";
    return "logs";
  }

  function buildSummaryTiles(entries, singleCat) {
    const grid = document.createElement("div");
    grid.className = "stats-grid";

    const tiles = [];
    const activeDays = new Set(entries.map((e) => e.entry_date)).size;
    const totalMin = entries.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
    const totalPages = entries.reduce((s, e) => s + (Number(e.details?.pages) || 0), 0);
    const totalKm = entries.reduce((s, e) => s + (Number(e.details?.distance_km) || 0), 0);
    const avg = averageRating(entries);

    tiles.push({ value: String(entries.length), label: "Logs" });
    tiles.push({ value: String(activeDays), label: "Active days" });

    if (singleCat === "books") {
      tiles.push({ value: String(Math.round(totalPages)), label: "Pages" });
      tiles.push({ value: formatDuration(totalMin) || "0 min", label: "Time" });
    } else if (singleCat === "running" || singleCat === "hiking") {
      tiles.push({ value: `${roundNum(totalKm, 1)} km`, label: "Distance" });
      tiles.push({ value: formatDuration(totalMin) || "—", label: "Time" });
    } else if (singleCat === "gym") {
      const weights = entries
        .map((e) => Number(e.details?.top_weight_kg))
        .filter((w) => !Number.isNaN(w) && w > 0);
      tiles.push({ value: formatDuration(totalMin) || "0 min", label: "Time" });
      tiles.push({ value: weights.length ? `${Math.max(...weights)} kg` : "—", label: "Top weight" });
    } else if (singleCat === "film") {
      tiles.push({ value: formatDuration(totalMin) || "0 min", label: "Watch time" });
      tiles.push({ value: avg !== null ? `★ ${formatRating(avg)}` : "—", label: "Avg rating" });
    } else {
      tiles.push({ value: formatDuration(totalMin) || "0 min", label: "Time" });
      tiles.push({ value: avg !== null ? `★ ${formatRating(avg)}` : "—", label: "Avg rating" });
    }

    grid.classList.add("stats-grid-4");
    for (const t of tiles) {
      const card = document.createElement("div");
      card.className = "surface-card stat-tile";
      const num = document.createElement("span");
      num.className = "stat-num";
      num.textContent = t.value;
      const cap = document.createElement("span");
      cap.className = "stat-caption";
      cap.textContent = t.label;
      card.appendChild(num);
      card.appendChild(cap);
      grid.appendChild(card);
    }
    return grid;
  }

  function buildChartSection(entries, bounds, singleCat) {
    const section = document.createElement("div");
    section.className = "section-block";

    // Metric toggle options depending on current selection
    let metricOptions = [];
    if (!singleCat) {
      metricOptions = [["logs", "Logs"], ["time", "Time"]];
    } else if (singleCat === "books") {
      const hasPages = entries.some((e) => Number(e.details?.pages) > 0);
      metricOptions = hasPages ? [["pages", "Pages"], ["time", "Time"]] : [];
      if (!hasPages) st.chartMetric = "time";
    } else if (singleCat === "film") {
      metricOptions = [["logs", "Logs"], ["time", "Time"]];
    } else if (singleCat === "running" || singleCat === "hiking") {
      metricOptions = [["km", "km"], ["time", "Time"]];
    }

    const head = document.createElement("div");
    head.className = "st-section-head";
    const lbl = document.createElement("span");
    lbl.className = "section-label";
    lbl.style.margin = "0 0 0 4px";
    lbl.textContent = singleCat
      ? `${getCategoryConfig(singleCat).label} · ${getMetricUnit(st.chartMetric)}`
      : `By category · ${getMetricUnit(st.chartMetric)}`;
    head.appendChild(lbl);

    if (metricOptions.length > 1) {
      const seg = document.createElement("div");
      seg.className = "segmented";
      for (const [mKey, mLabel] of metricOptions) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn seg-btn-sm" + (st.chartMetric === mKey ? " active" : "");
        b.textContent = mLabel;
        b.addEventListener("click", () => {
          st.chartMetric = mKey;
          render();
        });
        seg.appendChild(b);
      }
      head.appendChild(seg);
    }

    section.appendChild(head);

    if (entries.length === 0 || !window.Chart) {
      const emptyCard = document.createElement("div");
      emptyCard.className = "surface-card st-empty-card";
      emptyCard.textContent = !window.Chart
        ? "Chart library could not load."
        : "No data for this period.";
      section.appendChild(emptyCard);
      return section;
    }

    const extract = getMetricExtractor(st.chartMetric);
    const unit = getMetricUnit(st.chartMetric);
    const isInt = st.chartMetric !== "km";

    let labels = [];
    let values = [];
    let colors = "#0a84ff";

    if (!singleCat) {
      const totals = {};
      for (const e of entries) {
        const k = normalizeCategoryKey(e.category);
        totals[k] = (totals[k] || 0) + extract(e);
      }
      const keys = Object.keys(CATEGORIES).filter((k) => totals[k] > 0);
      if (keys.length === 0) {
        const emptyCard = document.createElement("div");
        emptyCard.className = "surface-card st-empty-card";
        emptyCard.textContent = `No ${unit} values recorded in this period.`;
        section.appendChild(emptyCard);
        return section;
      }
      labels = keys.map((k) => CATEGORIES[k].label);
      values = keys.map((k) => (isInt ? Math.round(totals[k]) : roundNum(totals[k], 1)));
      colors = keys.map((k) => CATEGORIES[k].color);
    } else {
      colors = getCategoryConfig(singleCat).color;

      if (st.period === "week") {
        labels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
        values = new Array(7).fill(0);
        const [sy, sm, sd] = bounds.start.split("-").map(Number);
        const startMs = Date.UTC(sy, sm - 1, sd);
        for (const e of entries) {
          const [ey, em, ed] = e.entry_date.split("-").map(Number);
          const idx = Math.round((Date.UTC(ey, em - 1, ed) - startMs) / 86400000);
          if (idx >= 0 && idx < 7) values[idx] += extract(e);
        }
      } else if (st.period === "month") {
        const daysInMonth = new Date(st.anchorYear, st.anchorMonth + 1, 0).getDate();
        labels = Array.from({ length: daysInMonth }, (_, i) => String(i + 1));
        values = new Array(daysInMonth).fill(0);
        for (const e of entries) {
          const day = Number(e.entry_date.split("-")[2]);
          if (day >= 1 && day <= daysInMonth) values[day - 1] += extract(e);
        }
      } else if (st.period === "year") {
        labels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        values = new Array(12).fill(0);
        for (const e of entries) {
          const month = Number(e.entry_date.split("-")[1]);
          if (month >= 1 && month <= 12) values[month - 1] += extract(e);
        }
      } else {
        const byMonth = {};
        for (const e of entries) {
          const key = e.entry_date.slice(0, 7);
          byMonth[key] = (byMonth[key] || 0) + extract(e);
        }
        labels = Object.keys(byMonth).sort();
        values = labels.map((k) => byMonth[k]);
      }

      values = values.map((v) => (isInt ? Math.round(v) : roundNum(v, 1)));
      if (values.every((v) => v === 0)) {
        const emptyCard = document.createElement("div");
        emptyCard.className = "surface-card st-empty-card";
        emptyCard.textContent = `No ${unit} values recorded in this period.`;
        section.appendChild(emptyCard);
        return section;
      }
    }

    const wrap = document.createElement("div");
    wrap.className = "surface-card st-chart-wrap";
    const canvas = document.createElement("canvas");
    wrap.appendChild(canvas);
    section.appendChild(wrap);

    chartInstance = new window.Chart(canvas, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            data: values,
            backgroundColor: colors,
            borderRadius: 6,
            maxBarThickness: 32,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 180 },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.parsed.y} ${unit}`,
            },
          },
        },
        scales: {
          x: {
            ticks: { color: "#8e8e93", maxRotation: 0, autoSkip: true, font: { size: 11 } },
            grid: { display: false },
            border: { display: false },
          },
          y: {
            beginAtZero: true,
            ticks: {
              color: "#8e8e93",
              precision: isInt ? 0 : undefined,
              font: { size: 11 },
            },
            grid: { color: "rgba(255, 255, 255, 0.06)" },
            border: { display: false },
          },
        },
      },
    });

    return section;
  }

  function buildMaterialProgressCard(mat, bounds) {
    const catCfg = getCategoryConfig(mat.category);
    const statusCfg = MATERIAL_STATUSES[mat.status] || { label: mat.status, color: "#8e8e93" };
    const allMatLogs = state.entries.filter((e) => e.material_id === mat.id);
    const upToLogs = bounds.end ? allMatLogs.filter((e) => e.entry_date <= bounds.end) : allMatLogs;
    const periodLogs = allMatLogs.filter((e) => inBounds(e.entry_date, bounds));

    const upToMin = upToLogs.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
    const periodMin = periodLogs.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
    const upToPages = upToLogs.reduce((s, e) => s + (Number(e.details?.pages) || 0), 0);
    const periodPages = periodLogs.reduce((s, e) => s + (Number(e.details?.pages) || 0), 0);
    const avg = averageRating(periodLogs.length > 0 ? periodLogs : upToLogs);

    const isBounded = st.period !== "all";
    const card = document.createElement("article");
    card.className = "lib-card surface-card";

    const top = document.createElement("div");
    top.className = "lib-card-top";
    const titles = document.createElement("div");
    titles.className = "lib-card-titles";

    const kicker = document.createElement("div");
    kicker.className = "lib-card-kicker";
    const dot = document.createElement("span");
    dot.className = "chip-dot";
    dot.style.backgroundColor = catCfg.color;
    const subSpan = document.createElement("span");
    subSpan.textContent = getSubcategoryLabel(mat.category, mat.subcategory);
    kicker.appendChild(dot);
    kicker.appendChild(subSpan);
    titles.appendChild(kicker);

    const h3 = document.createElement("h3");
    h3.className = "lib-card-title";
    h3.textContent = mat.title;
    titles.appendChild(h3);

    if (mat.creator) {
      const cr = document.createElement("div");
      cr.className = "lib-card-creator";
      cr.textContent = mat.creator;
      titles.appendChild(cr);
    }
    top.appendChild(titles);

    const rightWrap = document.createElement("div");
    rightWrap.className = "st-card-badges";
    if (avg !== null) {
      const rBadge = document.createElement("span");
      rBadge.className = "rating-badge";
      rBadge.textContent = `★ ${formatRating(avg)}`;
      rightWrap.appendChild(rBadge);
    }
    const sBadge = document.createElement("span");
    sBadge.className = "status-badge";
    sBadge.textContent = statusCfg.label;
    sBadge.style.color = statusCfg.color;
    sBadge.style.backgroundColor = `${statusCfg.color}22`;
    rightWrap.appendChild(sBadge);
    top.appendChild(rightWrap);
    card.appendChild(top);

    let barPct = null;
    const totalLine = [];
    let deltaText = "";

    if (mat.subcategory === "book") {
      const totalPages = Number(mat.meta?.total_pages) || 0;
      if (totalPages > 0) {
        barPct = Math.min(100, Math.round((upToPages / totalPages) * 100));
        totalLine.push(`${upToPages} / ${totalPages} pages (${barPct}%)`);
      } else {
        totalLine.push(`${upToPages} pages`);
      }
      if (upToMin > 0) totalLine.push(`Time: ${formatDuration(upToMin)}`);

      if (isBounded && periodLogs.length > 0) {
        const share = upToPages > 0 ? Math.round((periodPages / upToPages) * 100) : 0;
        const bits = [];
        if (periodPages > 0) {
          bits.push(`+${periodPages} pages (${share}% of ${upToPages} read so far)`);
        }
        if (periodMin > 0) bits.push(`+${formatDuration(periodMin)}`);
        deltaText = bits.join(" · ");
      }
    } else if (mat.subcategory === "audiobook") {
      const totalDur = Number(mat.meta?.total_duration_min) || 0;
      if (totalDur > 0) {
        barPct = Math.min(100, Math.round((upToMin / totalDur) * 100));
        totalLine.push(`${formatDuration(upToMin) || "0 min"} / ${formatDuration(totalDur)} (${barPct}%)`);
      } else {
        totalLine.push(`Time: ${formatDuration(upToMin) || "0 min"}`);
      }
      if (isBounded && periodMin > 0) {
        const share = upToMin > 0 ? Math.round((periodMin / upToMin) * 100) : 0;
        deltaText = `+${formatDuration(periodMin)} (${share}% of ${formatDuration(upToMin)} listened so far)`;
      }
    } else if (mat.subcategory === "series") {
      const totalEps = state.episodes.filter((ep) => ep.material_id === mat.id).length;
      const upToEpIds = new Set(upToLogs.filter((e) => e.episode_id).map((e) => e.episode_id));
      const periodEpIds = new Set(periodLogs.filter((e) => e.episode_id).map((e) => e.episode_id));
      if (totalEps > 0) {
        barPct = Math.min(100, Math.round((upToEpIds.size / totalEps) * 100));
        totalLine.push(`${upToEpIds.size} / ${totalEps} ep (${barPct}%)`);
      } else if (upToLogs.length > 0) {
        totalLine.push(`${upToLogs.length} ${upToLogs.length === 1 ? "log" : "logs"}`);
      }
      if (upToMin > 0) totalLine.push(`Time: ${formatDuration(upToMin)}`);

      if (isBounded && periodLogs.length > 0) {
        const bits = [];
        if (periodEpIds.size > 0) {
          const share = upToEpIds.size > 0 ? Math.round((periodEpIds.size / upToEpIds.size) * 100) : 0;
          bits.push(`+${periodEpIds.size} ep (${share}% of ${upToEpIds.size} watched so far)`);
        } else {
          bits.push(`${periodLogs.length} ${periodLogs.length === 1 ? "log" : "logs"}`);
        }
        if (periodMin > 0) bits.push(`+${formatDuration(periodMin)}`);
        deltaText = bits.join(" · ");
      }
    } else if (mat.subcategory === "movie" || mat.subcategory === "short_film") {
      const runtime = Number(mat.meta?.duration_min) || 0;
      if (runtime > 0) totalLine.push(`${runtime} min`);
      totalLine.push(`Logged ${upToLogs.length}×`);
      if (isBounded && periodLogs.length > 0) {
        const sources = Array.from(new Set(periodLogs.map((e) => e.source).filter(Boolean)));
        deltaText = `In period: ${periodLogs.length}×${sources.length ? ` · ${sources.join(", ")}` : ""}`;
      }
    } else if (mat.subcategory === "project") {
      totalLine.push(`${upToLogs.length} ${upToLogs.length === 1 ? "session" : "sessions"}`);
      totalLine.push(`Time: ${formatDuration(upToMin) || "0 min"}`);
      if (isBounded && periodLogs.length > 0) {
        const share = upToMin > 0 ? Math.round((periodMin / upToMin) * 100) : 0;
        deltaText = `+${formatDuration(periodMin) || "0 min"} (${share}% of ${formatDuration(upToMin) || "0 min"} so far) · ${periodLogs.length} ${periodLogs.length === 1 ? "session" : "sessions"}`;
      }
    }

    if (totalLine.length > 0) {
      const pText = document.createElement("div");
      pText.className = "lib-progress-text";
      pText.textContent = totalLine.join(" · ");
      card.appendChild(pText);
    }

    if (barPct !== null) {
      const track = document.createElement("div");
      track.className = "progress-track";
      const fill = document.createElement("div");
      fill.className = "progress-fill";
      fill.style.width = `${barPct}%`;
      fill.style.backgroundColor = mat.status === "completed" ? "var(--success)" : catCfg.color;
      track.appendChild(fill);
      card.appendChild(track);
    }

    if (deltaText) {
      const delta = document.createElement("div");
      delta.className = "st-delta-pill";
      delta.textContent = deltaText;
      card.appendChild(delta);
    }

    if (Array.isArray(mat.tags) && mat.tags.length > 0) {
      const tagRow = document.createElement("div");
      tagRow.className = "tag-row";
      for (const tag of mat.tags) {
        const pill = document.createElement("span");
        pill.className = "tag-pill";
        pill.textContent = `#${tag}`;
        tagRow.appendChild(pill);
      }
      card.appendChild(tagRow);
    }

    return card;
  }

  function buildBarBreakdown(title, rows, color) {
    const section = document.createElement("div");
    section.className = "section-block";
    const lbl = document.createElement("span");
    lbl.className = "section-label";
    lbl.textContent = title;
    section.appendChild(lbl);

    const card = document.createElement("div");
    card.className = "surface-card st-breakdown-card";
    const maxVal = Math.max(...rows.map((r) => r.value), 1);

    for (const r of rows) {
      const row = document.createElement("div");
      row.className = "st-break-row";

      const head = document.createElement("div");
      head.className = "st-break-head";
      const name = document.createElement("span");
      name.className = "st-break-name";
      name.textContent = r.name;
      const val = document.createElement("span");
      val.className = "st-break-val";
      val.textContent = r.display;
      head.appendChild(name);
      head.appendChild(val);

      const track = document.createElement("div");
      track.className = "progress-track";
      const fill = document.createElement("div");
      fill.className = "progress-fill";
      fill.style.width = `${Math.max(4, Math.round((r.value / maxVal) * 100))}%`;
      fill.style.backgroundColor = r.color || color;
      track.appendChild(fill);

      row.appendChild(head);
      row.appendChild(track);
      card.appendChild(row);
    }

    section.appendChild(card);
    return section;
  }

  function buildManualLogsSection(entries, title = "Manual logs (not in Library)") {
    if (entries.length === 0) return null;
    const section = document.createElement("div");
    section.className = "section-block";
    const lbl = document.createElement("span");
    lbl.className = "section-label";
    lbl.textContent = title;
    section.appendChild(lbl);

    const group = document.createElement("div");
    group.className = "diary-group";

    for (const e of entries) {
      const row = document.createElement("div");
      row.className = "diary-row";
      const left = document.createElement("div");
      left.className = "diary-left";
      const bar = document.createElement("div");
      bar.className = "diary-accent-bar";
      bar.style.backgroundColor = getCategoryConfig(e.category).color;
      const content = document.createElement("div");
      content.className = "diary-content";

      const t = document.createElement("div");
      t.className = "diary-title";
      t.textContent = e.details?.title || e.details?.topic || e.details?.summit || e.details?.language_name || getCategoryConfig(e.category).label;

      const metaBits = [formatShortDate(e.entry_date)];
      if (e.details?.pages) metaBits.push(`${e.details.pages} pages`);
      if (e.details?.distance_km) metaBits.push(`${e.details.distance_km} km`);
      if (e.details?.duration_min) metaBits.push(`${e.details.duration_min} min`);
      if (e.source) metaBits.push(e.source);
      const m = document.createElement("div");
      m.className = "diary-meta";
      m.textContent = metaBits.join(" · ");

      content.appendChild(t);
      content.appendChild(m);
      left.appendChild(bar);
      left.appendChild(content);
      row.appendChild(left);

      const rVal = getEntryRating(e);
      if (rVal !== null) {
        const badge = document.createElement("span");
        badge.className = "rating-badge";
        badge.textContent = `★ ${formatRating(rVal)}`;
        row.appendChild(badge);
      }

      group.appendChild(row);
    }

    section.appendChild(group);
    return section;
  }

  function renderFilmView(bounds, allFilmEntries) {
    const filmMats = state.materials.filter((m) => m.category === "film");

    // Collect unique directors & tags across Film materials
    const directorSet = new Set();
    const tagMap = new Map();
    for (const m of filmMats) {
      if (m.creator && m.creator.trim()) directorSet.add(m.creator.trim());
      for (const tag of Array.isArray(m.tags) ? m.tags : []) {
        const key = tag.toLowerCase();
        if (!tagMap.has(key)) tagMap.set(key, tag);
      }
    }
    const directors = Array.from(directorSet).sort((a, b) => a.localeCompare(b));
    const tags = Array.from(tagMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));

    // Clear stale filters if deleted
    if (st.filmDirector && !directorSet.has(st.filmDirector)) st.filmDirector = "";
    if (st.filmTag && !tagMap.has(st.filmTag)) st.filmTag = "";

    // Subcategory chips
    const subChips = document.createElement("div");
    subChips.className = "wrap-chips st-sub-row";
    for (const [k, label] of [["all", "All Film"], ["movie", "Movie"], ["short_film", "Short film"], ["series", "Series"]]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip chip-sm" + (st.filmSub === k ? " active" : "");
      btn.textContent = label;
      btn.addEventListener("click", () => {
        st.filmSub = k;
        render();
      });
      subChips.appendChild(btn);
    }
    root.appendChild(subChips);

    // Director / Tag / Sort filter bar
    const filterCard = document.createElement("div");
    filterCard.className = "surface-card st-filter-bar";

    const row1 = document.createElement("div");
    row1.className = "two-col";

    const dirSel = document.createElement("select");
    dirSel.className = "bare-select compact-select";
    dirSel.innerHTML = `<option value="">All directors</option>`;
    for (const d of directors) {
      const o = document.createElement("option");
      o.value = d;
      o.textContent = d;
      if (st.filmDirector === d) o.selected = true;
      dirSel.appendChild(o);
    }
    dirSel.addEventListener("change", () => {
      st.filmDirector = dirSel.value;
      render();
    });

    const tagSel = document.createElement("select");
    tagSel.className = "bare-select compact-select";
    tagSel.innerHTML = `<option value="">All tags</option>`;
    for (const [tKey, tLabel] of tags) {
      const o = document.createElement("option");
      o.value = tKey;
      o.textContent = `#${tLabel}`;
      if (st.filmTag === tKey) o.selected = true;
      tagSel.appendChild(o);
    }
    tagSel.addEventListener("change", () => {
      st.filmTag = tagSel.value;
      render();
    });

    row1.appendChild(dirSel);
    row1.appendChild(tagSel);
    filterCard.appendChild(row1);

    const sortRow = document.createElement("div");
    sortRow.className = "st-sort-row";
    const sortLbl = document.createElement("span");
    sortLbl.className = "field-label";
    sortLbl.textContent = "Sort by";
    const sortSel = document.createElement("select");
    sortSel.className = "bare-select compact-select";
    for (const [sk, sl] of [
      ["recent", "Recent activity"],
      ["rating", "Rating (high–low)"],
      ["title", "Title (A–Z)"],
      ["director", "Director (A–Z)"],
      ["duration", "Duration (high–low)"],
    ]) {
      const o = document.createElement("option");
      o.value = sk;
      o.textContent = sl;
      if (st.filmSort === sk) o.selected = true;
      sortSel.appendChild(o);
    }
    sortSel.addEventListener("change", () => {
      st.filmSort = sortSel.value;
      render();
    });
    sortRow.appendChild(sortLbl);
    sortRow.appendChild(sortSel);
    filterCard.appendChild(sortRow);

    root.appendChild(filterCard);

    // Filter materials
    const matchingMats = filmMats.filter((m) => {
      if (st.filmSub !== "all" && m.subcategory !== st.filmSub) return false;
      if (st.filmDirector && (m.creator || "").trim() !== st.filmDirector) return false;
      if (st.filmTag && !(Array.isArray(m.tags) && m.tags.some((t) => t.toLowerCase() === st.filmTag))) return false;
      return true;
    });
    const matchingMatIds = new Set(matchingMats.map((m) => m.id));
    const hasMetaFilter = Boolean(st.filmDirector || st.filmTag);

    // Filter entries to match active film filters
    const filteredEntries = allFilmEntries.filter((e) => {
      if (st.filmSub !== "all" && e.subcategory && e.subcategory !== st.filmSub) return false;
      if (hasMetaFilter) {
        return Boolean(e.material_id && matchingMatIds.has(e.material_id));
      }
      if (e.material_id && !matchingMatIds.has(e.material_id)) return false;
      return true;
    });

    root.appendChild(buildSummaryTiles(filteredEntries, "film"));
    root.appendChild(buildChartSection(filteredEntries, bounds, "film"));

    // Determine which film cards to display
    const periodMatIds = new Set(filteredEntries.map((e) => e.material_id).filter(Boolean));
    const visibleMats = matchingMats.filter((m) => {
      if (st.period === "all" || st.showAllMaterials || hasMetaFilter) return true;
      return periodMatIds.has(m.id);
    });

    // Sort visible materials
    const matStatsMap = new Map();
    for (const m of visibleMats) {
      const mLogs = filteredEntries.filter((e) => e.material_id === m.id);
      const lastDate = mLogs.length > 0 ? mLogs[0].entry_date : "";
      const prog = computeMaterialProgress(m, state);
      const avg = averageRating(mLogs.length > 0 ? mLogs : prog.logs);
      const dur = m.subcategory === "series" ? prog.totalMin : (Number(m.meta?.duration_min) || prog.totalMin || 0);
      matStatsMap.set(m.id, { lastDate, avg: avg ?? -1, dur });
    }

    visibleMats.sort((a, b) => {
      const sa = matStatsMap.get(a.id);
      const sb = matStatsMap.get(b.id);
      if (st.filmSort === "rating") return sb.avg - sa.avg || a.title.localeCompare(b.title);
      if (st.filmSort === "title") return a.title.localeCompare(b.title);
      if (st.filmSort === "director") return (a.creator || "zzz").localeCompare(b.creator || "zzz") || a.title.localeCompare(b.title);
      if (st.filmSort === "duration") return sb.dur - sa.dur || a.title.localeCompare(b.title);
      return sb.lastDate.localeCompare(sa.lastDate) || a.title.localeCompare(b.title);
    });

    // Cards section
    const listSec = document.createElement("div");
    listSec.className = "section-block";
    const listHead = document.createElement("div");
    listHead.className = "st-section-head";
    const listLbl = document.createElement("span");
    listLbl.className = "section-label";
    listLbl.style.margin = "0 0 0 4px";
    listLbl.textContent = `Titles (${visibleMats.length})`;
    listHead.appendChild(listLbl);

    if (st.period !== "all" && !hasMetaFilter && matchingMats.length > periodMatIds.size) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "text-pill";
      toggleBtn.textContent = st.showAllMaterials ? "Active in period" : `Show all (${matchingMats.length})`;
      toggleBtn.addEventListener("click", () => {
        st.showAllMaterials = !st.showAllMaterials;
        render();
      });
      listHead.appendChild(toggleBtn);
    }
    listSec.appendChild(listHead);

    if (visibleMats.length === 0) {
      const empty = document.createElement("div");
      empty.className = "surface-card st-empty-card";
      empty.textContent = matchingMats.length === 0
        ? "No film titles match these filters."
        : "No film activity in this period.";
      listSec.appendChild(empty);
    } else {
      const stack = document.createElement("div");
      stack.className = "lib-list";
      for (const m of visibleMats) {
        stack.appendChild(buildMaterialProgressCard(m, bounds));
      }
      listSec.appendChild(stack);
    }
    root.appendChild(listSec);

    // Quick clickable Directors & Tags breakdown
    if (directors.length > 0 && !st.filmDirector) {
      const dirCounts = new Map();
      for (const m of matchingMats) {
        if (!m.creator?.trim()) continue;
        const key = m.creator.trim();
        const cnt = filteredEntries.filter((e) => e.material_id === m.id).length;
        if (cnt > 0 || st.period === "all") {
          dirCounts.set(key, (dirCounts.get(key) || 0) + (st.period === "all" ? 1 : cnt));
        }
      }
      if (dirCounts.size > 0) {
        const sortedDirs = Array.from(dirCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);
        const dSec = document.createElement("div");
        dSec.className = "section-block";
        const dLbl = document.createElement("span");
        dLbl.className = "section-label";
        dLbl.textContent = st.period === "all" ? "Directors in Library" : "Directors in period";
        const dWrap = document.createElement("div");
        dWrap.className = "wrap-chips";
        for (const [dName, cnt] of sortedDirs) {
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "chip chip-sm";
          pill.textContent = `${dName} · ${cnt}`;
          pill.addEventListener("click", () => {
            st.filmDirector = dName;
            render();
          });
          dWrap.appendChild(pill);
        }
        dSec.appendChild(dLbl);
        dSec.appendChild(dWrap);
        root.appendChild(dSec);
      }
    }

    if (tags.length > 0 && !st.filmTag) {
      const tagCounts = new Map();
      for (const m of matchingMats) {
        const cnt = filteredEntries.filter((e) => e.material_id === m.id).length;
        for (const t of Array.isArray(m.tags) ? m.tags : []) {
          const key = t.toLowerCase();
          if (cnt > 0 || st.period === "all") {
            const cur = tagCounts.get(key) || { label: t, count: 0 };
            cur.count += st.period === "all" ? 1 : cnt;
            tagCounts.set(key, cur);
          }
        }
      }
      if (tagCounts.size > 0) {
        const sortedTags = Array.from(tagCounts.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 10);
        const tSec = document.createElement("div");
        tSec.className = "section-block";
        const tLbl = document.createElement("span");
        tLbl.className = "section-label";
        tLbl.textContent = "Tags";
        const tWrap = document.createElement("div");
        tWrap.className = "wrap-chips";
        for (const [tKey, info] of sortedTags) {
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "chip chip-sm";
          pill.textContent = `#${info.label} · ${info.count}`;
          pill.addEventListener("click", () => {
            st.filmTag = tKey;
            render();
          });
          tWrap.appendChild(pill);
        }
        tSec.appendChild(tLbl);
        tSec.appendChild(tWrap);
        root.appendChild(tSec);
      }
    }

    const manualEntries = hasMetaFilter ? [] : filteredEntries.filter((e) => !e.material_id);
    const manualSec = buildManualLogsSection(manualEntries);
    if (manualSec) root.appendChild(manualSec);
  }

  function renderMaterialCategoryView(catKey, bounds, entries) {
    root.appendChild(buildSummaryTiles(entries, catKey));
    root.appendChild(buildChartSection(entries, bounds, catKey));

    const mats = state.materials.filter((m) => m.category === catKey);
    const periodMatIds = new Set(entries.map((e) => e.material_id).filter(Boolean));
    const visibleMats = mats.filter((m) => {
      if (st.period === "all" || st.showAllMaterials) return true;
      return periodMatIds.has(m.id);
    });

    const sec = document.createElement("div");
    sec.className = "section-block";
    const head = document.createElement("div");
    head.className = "st-section-head";
    const lbl = document.createElement("span");
    lbl.className = "section-label";
    lbl.style.margin = "0 0 0 4px";
    lbl.textContent = catKey === "books" ? `Books & Audiobooks (${visibleMats.length})` : `Projects (${visibleMats.length})`;
    head.appendChild(lbl);

    if (st.period !== "all" && mats.length > periodMatIds.size) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "text-pill";
      toggleBtn.textContent = st.showAllMaterials ? "Active in period" : `Show all (${mats.length})`;
      toggleBtn.addEventListener("click", () => {
        st.showAllMaterials = !st.showAllMaterials;
        render();
      });
      head.appendChild(toggleBtn);
    }
    sec.appendChild(head);

    if (visibleMats.length === 0) {
      const empty = document.createElement("div");
      empty.className = "surface-card st-empty-card";
      empty.textContent = mats.length === 0
        ? `No ${catKey} in Library yet.`
        : `No ${catKey} logs in this period.`;
      sec.appendChild(empty);
    } else {
      const stack = document.createElement("div");
      stack.className = "lib-list";
      for (const m of visibleMats) {
        stack.appendChild(buildMaterialProgressCard(m, bounds));
      }
      sec.appendChild(stack);
    }
    root.appendChild(sec);

    const manualSec = buildManualLogsSection(entries.filter((e) => !e.material_id));
    if (manualSec) root.appendChild(manualSec);
  }

  function renderActivityCategoryView(catKey, bounds, entries) {
    root.appendChild(buildSummaryTiles(entries, catKey));
    root.appendChild(buildChartSection(entries, bounds, catKey));

    if (catKey === "gym") {
      const muscles = new Map();
      for (const e of entries) {
        for (const m of Array.isArray(e.details?.muscles) ? e.details.muscles : []) {
          muscles.set(m, (muscles.get(m) || 0) + 1);
        }
      }
      if (muscles.size > 0) {
        const rows = Array.from(muscles.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([name, cnt]) => ({
            name,
            value: cnt,
            display: `${cnt} ${cnt === 1 ? "session" : "sessions"}`,
          }));
        root.appendChild(buildBarBreakdown("Muscle groups", rows, CATEGORIES.gym.color));
      }
    } else if (catKey === "hiking") {
      const summits = entries
        .filter((e) => e.details?.summit)
        .map((e) => ({
          date: e.entry_date,
          name: e.details.summit,
          km: e.details?.distance_km,
          rating: getEntryRating(e),
        }));
      if (summits.length > 0) {
        const sSec = document.createElement("div");
        sSec.className = "section-block";
        const lbl = document.createElement("span");
        lbl.className = "section-label";
        lbl.textContent = `Summits (${summits.length})`;
        sSec.appendChild(lbl);
        const card = document.createElement("div");
        card.className = "diary-group";
        for (const sm of summits) {
          const r = document.createElement("div");
          r.className = "diary-row";
          const left = document.createElement("div");
          left.className = "diary-content";
          const nm = document.createElement("span");
          nm.className = "diary-title";
          nm.textContent = sm.name;
          const dt = document.createElement("span");
          dt.className = "diary-meta";
          dt.textContent = `${formatShortDate(sm.date)}${sm.km ? ` · ${sm.km} km` : ""}`;
          left.appendChild(nm);
          left.appendChild(dt);
          r.appendChild(left);
          if (sm.rating !== null) {
            const b = document.createElement("span");
            b.className = "rating-badge";
            b.textContent = `★ ${formatRating(sm.rating)}`;
            r.appendChild(b);
          }
          card.appendChild(r);
        }
        sSec.appendChild(card);
        root.appendChild(sSec);
      }
    } else if (catKey === "language") {
      const langs = new Map();
      for (const e of entries) {
        const name = (e.details?.language_name || "Unspecified").trim();
        langs.set(name, (langs.get(name) || 0) + (Number(e.details?.duration_min) || 0));
      }
      if (langs.size > 0) {
        const rows = Array.from(langs.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([name, min]) => ({
            name,
            value: min || 1,
            display: formatDuration(min) || "0 min",
          }));
        root.appendChild(buildBarBreakdown("By language", rows, CATEGORIES.language.color));
      }
    }

    const logSec = buildManualLogsSection(entries, `${getCategoryConfig(catKey).label} logs (${entries.length})`);
    if (logSec) root.appendChild(logSec);
  }

  function renderMultiOrAllView(bounds, entries) {
    root.appendChild(buildSummaryTiles(entries, null));
    root.appendChild(buildChartSection(entries, bounds, null));

    // Per-category summary list (tap to drill in)
    const byCat = new Map();
    for (const e of entries) {
      const k = normalizeCategoryKey(e.category);
      if (!byCat.has(k)) byCat.set(k, []);
      byCat.get(k).push(e);
    }

    const activeKeys = Object.keys(CATEGORIES).filter((k) => byCat.has(k));
    if (activeKeys.length > 0) {
      const sec = document.createElement("div");
      sec.className = "section-block";
      const lbl = document.createElement("span");
      lbl.className = "section-label";
      lbl.textContent = "Categories";
      sec.appendChild(lbl);

      const group = document.createElement("div");
      group.className = "diary-group";

      for (const k of activeKeys) {
        const cfg = getCategoryConfig(k);
        const list = byCat.get(k);
        const min = list.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
        const pages = list.reduce((s, e) => s + (Number(e.details?.pages) || 0), 0);
        const km = list.reduce((s, e) => s + (Number(e.details?.distance_km) || 0), 0);
        const avg = averageRating(list);

        const parts = [`${list.length} ${list.length === 1 ? "log" : "logs"}`];
        if (pages > 0) parts.push(`${Math.round(pages)} pages`);
        if (km > 0) parts.push(`${roundNum(km, 1)} km`);
        if (min > 0) parts.push(formatDuration(min));
        if (avg !== null) parts.push(`★ ${formatRating(avg)}`);

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "week-cat-row";
        btn.innerHTML = "";

        const left = document.createElement("div");
        left.className = "week-cat-left";
        const dot = document.createElement("span");
        dot.className = "week-cat-dot";
        dot.style.backgroundColor = cfg.color;
        const info = document.createElement("div");
        info.className = "week-cat-info";
        const nm = document.createElement("span");
        nm.className = "week-cat-name";
        nm.textContent = cfg.label;
        const meta = document.createElement("span");
        meta.className = "week-cat-meta";
        meta.textContent = parts.join(" · ");
        info.appendChild(nm);
        info.appendChild(meta);
        left.appendChild(dot);
        left.appendChild(info);

        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.classList.add("week-cat-chevron");
        const poly = document.createElementNS(ns, "polyline");
        poly.setAttribute("points", "9 18 15 12 9 6");
        svg.appendChild(poly);

        btn.appendChild(left);
        btn.appendChild(svg);
        btn.addEventListener("click", () => {
          st.selectedCats = new Set([k]);
          st.chartMetric = defaultChartMetricFor(k);
          st.showAllMaterials = false;
          render();
        });
        group.appendChild(btn);
      }

      sec.appendChild(group);
      root.appendChild(sec);
    }

    // Material progress highlights inside this period
    const activeMatIds = Array.from(new Set(entries.map((e) => e.material_id).filter(Boolean)));
    const activeMats = activeMatIds
      .map((id) => state.materials.find((m) => m.id === id))
      .filter((m) => m && (m.subcategory === "book" || m.subcategory === "audiobook" || m.subcategory === "series" || m.subcategory === "project"));

    if (activeMats.length > 0) {
      const mSec = document.createElement("div");
      mSec.className = "section-block";
      const lbl = document.createElement("span");
      lbl.className = "section-label";
      lbl.textContent = st.period === "all" ? "Material progress" : "Progress in this period";
      mSec.appendChild(lbl);
      const stack = document.createElement("div");
      stack.className = "lib-list";
      for (const m of activeMats) {
        stack.appendChild(buildMaterialProgressCard(m, bounds));
      }
      mSec.appendChild(stack);
      root.appendChild(mSec);
    }
  }

  function render() {
    if (!root || state.activeTab !== "stats") return;
    destroyChart();
    root.innerHTML = "";

    // Header
    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = "Stats";
    const seg = document.createElement("div");
    seg.className = "segmented";
    for (const [pKey, pLabel] of [["week", "Week"], ["month", "Month"], ["year", "Year"], ["all", "All"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn seg-btn-sm" + (st.period === pKey ? " active" : "");
      b.textContent = pLabel;
      b.addEventListener("click", () => {
        st.period = pKey;
        st.showAllMaterials = false;
        render();
      });
      seg.appendChild(b);
    }
    header.appendChild(h1);
    header.appendChild(seg);
    root.appendChild(header);

    // Period navigator (hidden for All time)
    const bounds = getPeriodBounds();
    if (st.period !== "all") {
      const nav = document.createElement("div");
      nav.className = "month-nav st-period-nav";

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "icon-btn";
      prevBtn.setAttribute("aria-label", "Previous period");
      prevBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>`;
      prevBtn.addEventListener("click", () => shiftPeriod(-1));

      const center = document.createElement("div");
      center.className = "st-period-center";
      const titleLine = document.createElement("div");
      titleLine.className = "month-center";
      const h2 = document.createElement("h2");
      h2.className = "month-title";
      h2.textContent = bounds.label;
      const tBtn = document.createElement("button");
      tBtn.type = "button";
      tBtn.className = "text-pill";
      tBtn.textContent = "Today";
      tBtn.addEventListener("click", jumpToToday);
      titleLine.appendChild(h2);
      titleLine.appendChild(tBtn);
      center.appendChild(titleLine);

      if (bounds.sub) {
        const sub = document.createElement("span");
        sub.className = "st-period-sub";
        sub.textContent = bounds.sub;
        center.appendChild(sub);
      }

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "icon-btn";
      nextBtn.setAttribute("aria-label", "Next period");
      nextBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>`;
      nextBtn.addEventListener("click", () => shiftPeriod(1));

      nav.appendChild(prevBtn);
      nav.appendChild(center);
      nav.appendChild(nextBtn);
      root.appendChild(nav);

      if (st.period === "week") {
        const jumpRow = document.createElement("div");
        jumpRow.className = "st-jump-row";
        const jLbl = document.createElement("label");
        jLbl.className = "field-label";
        jLbl.htmlFor = "st-week-jump";
        jLbl.textContent = "Jump to date";
        const jIn = document.createElement("input");
        jIn.id = "st-week-jump";
        jIn.type = "date";
        jIn.className = "bare-input compact-input";
        jIn.value = st.anchorDate;
        jIn.addEventListener("change", () => {
          if (!jIn.value) return;
          st.anchorDate = jIn.value;
          const [y, m] = jIn.value.split("-").map(Number);
          st.anchorYear = y;
          st.anchorMonth = m - 1;
          render();
        });
        jumpRow.appendChild(jLbl);
        jumpRow.appendChild(jIn);
        root.appendChild(jumpRow);
      }
    }

    // Category multi-select chips
    const catWrap = document.createElement("div");
    catWrap.className = "st-cats-wrap";
    const catChips = document.createElement("div");
    catChips.className = "wrap-chips";

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "chip" + (st.selectedCats.size === 0 ? " active" : "");
    allBtn.textContent = "All";
    allBtn.addEventListener("click", () => toggleCategory("all"));
    catChips.appendChild(allBtn);

    for (const [key, cfg] of Object.entries(CATEGORIES)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (st.selectedCats.has(key) ? " active" : "");
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.backgroundColor = cfg.color;
      const txt = document.createElement("span");
      txt.textContent = cfg.label;
      btn.appendChild(dot);
      btn.appendChild(txt);
      btn.addEventListener("click", () => toggleCategory(key));
      catChips.appendChild(btn);
    }

    catWrap.appendChild(catChips);
    const hint = document.createElement("span");
    hint.className = "st-multi-hint";
    hint.textContent = st.selectedCats.size > 1
      ? `Combined view (${st.selectedCats.size} categories)`
      : "Tap multiple categories to combine";
    catWrap.appendChild(hint);
    root.appendChild(catWrap);

    // Filter entries by period & selected categories
    const filteredEntries = state.entries.filter(
      (e) => inBounds(e.entry_date, bounds) && matchesSelectedCats(e)
    );

    const singleCat = getSingleSelectedCat();
    if (singleCat === "film") {
      renderFilmView(bounds, filteredEntries);
    } else if (singleCat === "books" || singleCat === "projects") {
      renderMaterialCategoryView(singleCat, bounds, filteredEntries);
    } else if (singleCat) {
      renderActivityCategoryView(singleCat, bounds, filteredEntries);
    } else {
      renderMultiOrAllView(bounds, filteredEntries);
    }
  }

  return { render };
}