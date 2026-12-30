import {
  CATEGORIES,
  normalizeCategoryKey,
  getCategoryConfig,
  getSubcategoryLabel,
} from "./config.js";
import {
  getTodayLocal,
  formatDateKey,
  formatShortDate,
  parseDateKey,
  getISOWeekInfo,
} from "./utils.js";

const CADENCE_META = {
  day: { label: "Daily", short: "day" },
  week: { label: "Weekly", short: "week" },
  month: { label: "Monthly", short: "month" },
  year: { label: "Yearly", short: "year" },
  once: { label: "One-off", short: "once" },
};

const METRIC_META = {
  sessions: { label: "Sessions", unit: "sessions", isFloat: false, defaultTarget: 2 },
  minutes: { label: "Minutes", unit: "min", isFloat: false, defaultTarget: 120 },
  pages: { label: "Pages read", unit: "pages", isFloat: false, defaultTarget: 100 },
  distance_km: { label: "Distance (km)", unit: "km", isFloat: true, defaultTarget: 10 },
  completed_materials: { label: "Completed titles", unit: "titles", isFloat: false, defaultTarget: 2 },
  max_weight_kg: { label: "Max weight (kg)", unit: "kg", isFloat: true, defaultTarget: 100 },
  checklist: { label: "Checklist (done / not done)", unit: "", isFloat: false, defaultTarget: 1 },
};

function getScopeKind(cats) {
  const list = Array.isArray(cats) ? cats : Array.from(cats || []);
  if (list.length !== 1) return "generic";
  if (list[0] === "film") return "film";
  if (list[0] === "books") return "books";
  if (list[0] === "projects") return "projects";
  return "generic";
}

function getMetricUnitForScope(metric, categories) {
  const kind = getScopeKind(categories);
  if (metric === "sessions") return kind === "film" ? "watches" : "sessions";
  if (metric === "completed_materials") {
    if (kind === "books") return "books";
    if (kind === "film") return "titles";
    if (kind === "projects") return "projects";
    return "titles";
  }
  return METRIC_META[metric]?.unit || "";
}

function shiftDateKeyDays(dateKey, days) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getNextMondayKey(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7; // Mon=1..Sun=7
  const add = dayNum === 1 ? 0 : 8 - dayNum;
  dt.setUTCDate(dt.getUTCDate() + add);
  return dt.toISOString().slice(0, 10);
}

function getFirstOfNextMonth(dateKey) {
  const [y, m] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

function getFirstOfNextYear(dateKey) {
  const [y] = dateKey.split("-").map(Number);
  return `${y + 1}-01-01`;
}

function roundVal(val, isFloat) {
  const n = Number(val) || 0;
  return isFloat ? Math.round(n * 10) / 10 : Math.round(n);
}

function formatNum(val, isFloat) {
  const r = roundVal(val, isFloat);
  return isFloat && !Number.isInteger(r) ? r.toFixed(1) : String(r);
}

function formatNiceDate(dateKey) {
  if (!dateKey) return "";
  return parseDateKey(dateKey).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function parseTagList(raw) {
  const seen = new Set();
  const out = [];
  for (const part of String(raw || "").split(",")) {
    const clean = part.trim().replace(/^#/, "");
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function formatQuotaRange(q) {
  const endText = q.ends_on ? formatNiceDate(q.ends_on) : "Indefinitely";
  return `${formatNiceDate(q.starts_on)} – ${endText}`;
}

function isQuotaActiveInWindow(q, winStart, winEnd) {
  if (winEnd && q.starts_on > winEnd) return false;
  if (winStart && q.ends_on && q.ends_on < winStart) return false;
  return true;
}

function formatGoalCopy(q, { actual, target, missing, extra, passed, status, matchedDate, isFloat }) {
  const a = formatNum(actual, isFloat);
  const t = formatNum(target, isFloat);
  const m = formatNum(missing, isFloat);
  const ex = formatNum(extra, isFloat);
  const kind = getScopeKind(q.categories);

  if (q.metric === "checklist") {
    return {
      summaryText: passed
        ? (matchedDate ? `Done · ${formatShortDate(matchedDate)}` : "Done")
        : (status === "missed" ? "Not completed" : status === "upcoming" ? "Upcoming" : "Pending"),
      deltaText: "",
      unit: "",
    };
  }

  if (q.metric === "sessions") {
    if (kind === "film") {
      return {
        summaryText: `${a} / ${t} ${target === 1 ? "watch" : "watches"}`,
        deltaText: passed ? (extra > 0 ? `+${ex} extra` : "Target hit") : `${m} to watch`,
        unit: "watches",
      };
    }
    return {
      summaryText: `${a} / ${t} ${target === 1 ? "session" : "sessions"}`,
      deltaText: passed
        ? (extra > 0 ? `+${ex} extra` : "Target hit")
        : `${m} ${missing === 1 ? "session" : "sessions"} short`,
      unit: "sessions",
    };
  }

  if (q.metric === "completed_materials") {
    if (kind === "books") {
      return {
        summaryText: `${a} / ${t} read`,
        deltaText: passed ? (extra > 0 ? `+${ex} extra` : "Target hit") : `${m} to read`,
        unit: "books",
      };
    }
    if (kind === "film") {
      return {
        summaryText: `${a} / ${t} watched`,
        deltaText: passed ? (extra > 0 ? `+${ex} extra` : "Target hit") : `${m} to watch`,
        unit: "titles",
      };
    }
    if (kind === "projects") {
      return {
        summaryText: `${a} / ${t} done`,
        deltaText: passed ? (extra > 0 ? `+${ex} extra` : "Target hit") : `${m} left`,
        unit: "projects",
      };
    }
    return {
      summaryText: `${a} / ${t} ${target === 1 ? "title" : "titles"}`,
      deltaText: passed ? (extra > 0 ? `+${ex} extra` : "Target hit") : `${m} left`,
      unit: "titles",
    };
  }

  if (q.metric === "pages") {
    return {
      summaryText: `${a} / ${t} ${target === 1 ? "page" : "pages"}`,
      deltaText: passed
        ? (extra > 0 ? `+${ex} ${extra === 1 ? "page" : "pages"} extra` : "Target hit")
        : `${m} ${missing === 1 ? "page" : "pages"} short`,
      unit: "pages",
    };
  }

  const baseUnit = METRIC_META[q.metric]?.unit || "";
  const unitSuffix = baseUnit ? ` ${baseUnit}` : "";
  return {
    summaryText: `${a} / ${t}${unitSuffix}`,
    deltaText: passed
      ? (extra > 0 ? `+${ex}${unitSuffix} extra` : "Target hit")
      : `${m}${unitSuffix} short`,
    unit: baseUnit,
  };
}

// Deduplicate versions within each group_id overlapping the window (pick latest starts_on)
function getEffectiveQuotasForWindow(quotas, winStart, winEnd, cadenceFilter = null) {
  const byGroup = new Map();
  for (const q of quotas) {
    if (cadenceFilter && q.cadence !== cadenceFilter) continue;
    if (!isQuotaActiveInWindow(q, winStart, winEnd)) continue;
    const prev = byGroup.get(q.group_id);
    if (
      !prev
      || q.starts_on > prev.starts_on
      || (q.starts_on === prev.starts_on && (q.created_at || "") > (prev.created_at || ""))
    ) {
      byGroup.set(q.group_id, q);
    }
  }
  return Array.from(byGroup.values()).sort((a, b) => a.title.localeCompare(b.title));
}

function matchesEntry(q, entry, materialsMap) {
  const normCat = normalizeCategoryKey(entry.category);

  if (Array.isArray(q.categories) && q.categories.length > 0) {
    if (!q.categories.includes(normCat)) return false;
  }

  if (Array.isArray(q.subcategories) && q.subcategories.length > 0) {
    const catSubs = Object.keys(getCategoryConfig(normCat).subcategories || {});
    if (catSubs.length > 1) {
      if (!entry.subcategory || !q.subcategories.includes(entry.subcategory)) return false;
    }
  }

  const mat = entry.material_id ? materialsMap.get(entry.material_id) || null : null;

  if (Array.isArray(q.required_tags) && q.required_tags.length > 0) {
    if (!mat || !Array.isArray(mat.tags)) return false;
    const matTags = mat.tags.map((t) => t.toLowerCase());
    if (!q.required_tags.every((req) => matTags.includes(req.toLowerCase()))) return false;
  }

  if (q.match_text && q.match_text.trim()) {
    const needle = q.match_text.trim().toLowerCase();
    const d = entry.details || {};
    const hay = [
      d.summit || "",
      d.topic || "",
      d.title || "",
      d.language_name || "",
      Array.isArray(d.muscles) ? d.muscles.join(" ") : "",
      entry.note || "",
      mat?.title || "",
      mat?.creator || "",
    ].join(" ").toLowerCase();
    if (!hay.includes(needle)) return false;
  }

  return true;
}

function matchesMaterial(q, mat) {
  if (Array.isArray(q.categories) && q.categories.length > 0) {
    if (!q.categories.includes(mat.category)) return false;
  }

  if (Array.isArray(q.subcategories) && q.subcategories.length > 0) {
    const catSubs = Object.keys(getCategoryConfig(mat.category).subcategories || {});
    if (catSubs.length > 1) {
      if (!q.subcategories.includes(mat.subcategory)) return false;
    }
  }

  if (Array.isArray(q.required_tags) && q.required_tags.length > 0) {
    const matTags = Array.isArray(mat.tags) ? mat.tags.map((t) => t.toLowerCase()) : [];
    if (!q.required_tags.every((req) => matTags.includes(req.toLowerCase()))) return false;
  }

  if (q.match_text && q.match_text.trim()) {
    const needle = q.match_text.trim().toLowerCase();
    const hay = `${mat.title || ""} ${mat.creator || ""}`.toLowerCase();
    if (!hay.includes(needle)) return false;
  }

  return true;
}

function getCurrentWindow(cadence, todayKey) {
  if (cadence === "day") {
    return {
      start: todayKey,
      end: todayKey,
      label: `Today (${formatShortDate(todayKey)})`,
    };
  }
  if (cadence === "week") {
    const info = getISOWeekInfo(todayKey);
    return {
      start: info.weekStart,
      end: info.weekEnd,
      label: `This week (W${info.isoWeek})`,
    };
  }
  if (cadence === "month") {
    const [y, m] = todayKey.split("-").map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    const dt = new Date(y, m - 1, 1);
    return {
      start: formatDateKey(y, m - 1, 1),
      end: formatDateKey(y, m - 1, lastDay),
      label: dt.toLocaleString("en-US", { month: "long", year: "numeric" }),
    };
  }
  if (cadence === "year") {
    const [y] = todayKey.split("-").map(Number);
    return { start: `${y}-01-01`, end: `${y}-12-31`, label: String(y) };
  }
  return { start: null, end: null, label: "Overall" };
}

function evaluateQuotaInWindow(q, winStart, winEnd, state, todayKey = getTodayLocal()) {
  const materialsMap = new Map(state.materials.map((m) => [m.id, m]));
  const effStart = q.cadence === "once" ? q.starts_on : winStart;
  const effEnd = q.cadence === "once" ? (q.ends_on || null) : winEnd;

  const metricInfo = METRIC_META[q.metric] || METRIC_META.sessions;
  const target = q.metric === "checklist" ? 1 : Number(q.target_value) || 1;
  let actual = 0;
  let matchedDate = null;

  if (q.metric === "completed_materials") {
    const done = state.materials.filter((mat) => {
      if (mat.status !== "completed" || !mat.completed_at) return false;
      if (effStart && mat.completed_at < effStart) return false;
      if (effEnd && mat.completed_at > effEnd) return false;
      return matchesMaterial(q, mat);
    });
    actual = done.length;
    if (done.length > 0) matchedDate = done[0].completed_at;
  } else {
    const matchingEntries = state.entries.filter((e) => {
      if (effStart && e.entry_date < effStart) return false;
      if (effEnd && e.entry_date > effEnd) return false;
      return matchesEntry(q, e, materialsMap);
    });

    if (q.metric === "sessions") {
      actual = matchingEntries.length;
    } else if (q.metric === "minutes") {
      actual = matchingEntries.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
    } else if (q.metric === "pages") {
      actual = matchingEntries.reduce((s, e) => s + (Number(e.details?.pages) || 0), 0);
    } else if (q.metric === "distance_km") {
      actual = matchingEntries.reduce((s, e) => s + (Number(e.details?.distance_km) || 0), 0);
    } else if (q.metric === "max_weight_kg") {
      const weights = matchingEntries
        .map((e) => Number(e.details?.top_weight_kg) || 0)
        .filter((w) => w > 0);
      actual = weights.length > 0 ? Math.max(...weights) : 0;
    } else if (q.metric === "checklist") {
      if (q.completed_on) {
        actual = 1;
        matchedDate = q.completed_on;
      } else if (q.match_text && q.match_text.trim() && matchingEntries.length > 0) {
        actual = 1;
        matchedDate = matchingEntries[matchingEntries.length - 1].entry_date;
      }
    }
  }

  actual = roundVal(actual, metricInfo.isFloat);
  const passed = actual >= target;
  const missing = passed ? 0 : roundVal(target - actual, metricInfo.isFloat);
  const extra = (passed && q.metric !== "checklist") ? roundVal(actual - target, metricInfo.isFloat) : 0;
  const pct = Math.min(100, Math.round((actual / target) * 100));

  let status = "in_progress";
  if (passed) {
    status = "passed";
  } else if (effStart && todayKey < effStart) {
    status = "upcoming";
  } else if (effEnd && todayKey > effEnd) {
    status = "missed";
  }

  const copy = formatGoalCopy(q, {
    actual,
    target,
    missing,
    extra,
    passed,
    status,
    matchedDate,
    isFloat: metricInfo.isFloat,
  });

  return {
    quota: q,
    actual,
    target,
    passed,
    missing,
    extra,
    pct,
    status,
    unit: copy.unit,
    summaryText: copy.summaryText,
    deltaText: copy.deltaText,
    matchedDate,
  };
}

function evaluateDailyQuotasForWeek(weekInfo, state, todayKey) {
  const dayKeys = [];
  for (let i = 0; i < 7; i++) {
    dayKeys.push(shiftDateKeyDays(weekInfo.weekStart, i));
  }

  const byGroup = new Map();
  for (const dKey of dayKeys) {
    const dayQuotas = getEffectiveQuotasForWindow(state.quotas, dKey, dKey, "day");
    for (const q of dayQuotas) {
      if (!byGroup.has(q.group_id)) {
        byGroup.set(q.group_id, { latestQuota: q, dayResults: [] });
      }
      const bucket = byGroup.get(q.group_id);
      if (
        q.starts_on > bucket.latestQuota.starts_on
        || (q.starts_on === bucket.latestQuota.starts_on && (q.created_at || "") > (bucket.latestQuota.created_at || ""))
      ) {
        bucket.latestQuota = q;
      }
      bucket.dayResults.push({
        dKey,
        ev: evaluateQuotaInWindow(q, dKey, dKey, state, todayKey),
      });
    }
  }

  const items = [];
  for (const { latestQuota, dayResults } of byGroup.values()) {
    const activeCount = dayResults.length;
    const passedDays = dayResults.filter((r) => r.ev.status === "passed").length;
    const missedDays = dayResults.filter((r) => r.ev.status === "missed").length;
    const openDays = dayResults.filter((r) => r.ev.status === "in_progress" || r.ev.status === "upcoming").length;

    let status = "in_progress";
    if (passedDays === activeCount) {
      status = "passed";
    } else if (
      weekInfo.weekStart > todayKey
      || (activeCount > 0 && dayResults.every((r) => r.ev.status === "upcoming"))
    ) {
      status = "upcoming";
    } else if (weekInfo.weekEnd < todayKey || (openDays === 0 && missedDays > 0)) {
      status = "missed";
    }

    const pct = activeCount > 0 ? Math.round((passedDays / activeCount) * 100) : 0;
    const deltaBits = [];
    if (status === "passed") {
      deltaBits.push("All days hit");
    } else if (status === "upcoming") {
      deltaBits.push(`${activeCount} ${activeCount === 1 ? "day" : "days"} planned`);
    } else {
      if (missedDays > 0) deltaBits.push(`${missedDays} missed`);
      if (openDays > 0) deltaBits.push(`${openDays} left`);
    }

    items.push({
      quota: latestQuota,
      actual: passedDays,
      target: activeCount,
      passed: status === "passed",
      missing: activeCount - passedDays,
      extra: 0,
      pct,
      status,
      unit: "days",
      summaryText: `Daily · ${passedDays} / ${activeCount} ${activeCount === 1 ? "day" : "days"}`,
      deltaText: deltaBits.join(" · "),
      matchedDate: null,
    });
  }

  return items.sort((a, b) => a.quota.title.localeCompare(b.quota.title));
}

// Exported for Calendar -> Weeks breakdown
export function evaluateQuotasForWeek(weekInfo, state) {
  const todayKey = getTodayLocal();
  const dailyItems = evaluateDailyQuotasForWeek(weekInfo, state, todayKey);
  const weeklyQuotas = getEffectiveQuotasForWindow(
    state.quotas,
    weekInfo.weekStart,
    weekInfo.weekEnd,
    "week"
  );
  const weeklyItems = [
    ...dailyItems,
    ...weeklyQuotas.map((q) =>
      evaluateQuotaInWindow(q, weekInfo.weekStart, weekInfo.weekEnd, state, todayKey)
    ),
  ];

  // One-off goals due in this week or completed during this week
  const milestoneItems = state.quotas
    .filter((q) => {
      if (q.cadence !== "once") return false;
      const dueHere = q.ends_on && q.ends_on >= weekInfo.weekStart && q.ends_on <= weekInfo.weekEnd;
      const doneHere = q.completed_on && q.completed_on >= weekInfo.weekStart && q.completed_on <= weekInfo.weekEnd;
      return dueHere || doneHere;
    })
    .map((q) => evaluateQuotaInWindow(q, q.starts_on, q.ends_on || null, state, todayKey));

  const passedCount = weeklyItems.filter((i) => i.status === "passed").length;
  const missedCount = weeklyItems.filter((i) => i.status === "missed").length;
  const inProgressCount = weeklyItems.filter((i) => i.status === "in_progress").length;
  const upcomingCount = weeklyItems.filter((i) => i.status === "upcoming").length;

  return {
    weeklyItems,
    milestoneItems,
    passedCount,
    missedCount,
    inProgressCount,
    upcomingCount,
  };
}

// Exported for compact pill on each week row inside Calendar -> Weeks
export function getQuotaWeekBadge(weekInfo, state) {
  const res = evaluateQuotasForWeek(weekInfo, state);
  if (res.weeklyItems.length === 0) return null;

  return {
    passed: res.passedCount,
    missed: res.missedCount,
    inProgress: res.inProgressCount,
    total: res.weeklyItems.length,
  };
}

function getScopeChips(q) {
  const chips = [];
  if (Array.isArray(q.categories) && q.categories.length > 0) {
    const labels = q.categories.map((k) => getCategoryConfig(k).label);
    chips.push({ text: labels.join(" + "), kind: "cat" });
  } else {
    chips.push({ text: "All categories", kind: "cat" });
  }
  if (Array.isArray(q.subcategories) && q.subcategories.length > 0) {
    const subLabels = q.subcategories.map((s) => {
      for (const cfg of Object.values(CATEGORIES)) {
        if (cfg.subcategories?.[s]) return cfg.subcategories[s].label;
      }
      return s.replaceAll("_", " ");
    });
    chips.push({ text: subLabels.join(", "), kind: "sub" });
  }
  if (Array.isArray(q.required_tags)) {
    for (const tag of q.required_tags) {
      chips.push({ text: `#${tag}`, kind: "tag" });
    }
  }
  if (q.match_text && q.match_text.trim()) {
    chips.push({ text: `"${q.match_text.trim()}"`, kind: "match" });
  }
  return chips;
}

function getRecentDayHistory(q, state, todayKey, maxDays = 7) {
  const items = [];
  for (let i = maxDays - 1; i >= 0; i--) {
    const dKey = shiftDateKeyDays(todayKey, -i);
    if (!isQuotaActiveInWindow(q, dKey, dKey)) continue;
    const ev = evaluateQuotaInWindow(q, dKey, dKey, state, todayKey);
    const weekday = parseDateKey(dKey).toLocaleDateString("en-US", { weekday: "short" });
    const label = `${weekday} ${Number(dKey.slice(8))}`;
    items.push({ dKey, label, ev });
  }
  return items;
}

function getRecentWeekHistory(q, state, todayKey, maxWeeks = 8) {
  const curInfo = getISOWeekInfo(todayKey);
  const items = [];
  for (let i = maxWeeks - 1; i >= 0; i--) {
    const dKey = shiftDateKeyDays(curInfo.weekStart, -7 * i);
    const info = getISOWeekInfo(dKey);
    if (!isQuotaActiveInWindow(q, info.weekStart, info.weekEnd)) continue;
    const ev = evaluateQuotaInWindow(q, info.weekStart, info.weekEnd, state, todayKey);
    items.push({ info, ev });
  }
  return items;
}

function createBackIcon() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="15 18 9 12 15 6"></polyline>
    </svg>`;
}

export function initGoals({ sb, state, onDataChanged, showToast }) {
  const root = document.getElementById("goals-root");

  const gState = {
    mode: "list", // "list" | "form" | "change_target"
    filter: "active", // "active" | "history" | "all"
    editingId: null,
    targetSourceId: null,
    form: null,
  };

  function openList() {
    gState.mode = "list";
    gState.editingId = null;
    gState.targetSourceId = null;
    gState.form = null;
    render();
  }

  function makeEmptyForm() {
    const today = getTodayLocal();
    return {
      title: "",
      cadence: "week",
      metric: "sessions",
      target_value: "2",
      categories: new Set(["gym", "running", "hiking"]),
      subcategories: new Set(),
      tags: "",
      match_text: "",
      starts_on: today,
      ends_on: "",
      indefinitely: true,
    };
  }

  function openCreateForm() {
    gState.mode = "form";
    gState.editingId = null;
    gState.form = makeEmptyForm();
    render();
    window.scrollTo({ top: 0 });
  }

  function openEditForm(q) {
    gState.mode = "form";
    gState.editingId = q.id;
    gState.form = {
      title: q.title,
      cadence: q.cadence,
      metric: q.metric,
      target_value: String(q.target_value),
      categories: new Set(Array.isArray(q.categories) ? q.categories : []),
      subcategories: new Set(Array.isArray(q.subcategories) ? q.subcategories : []),
      tags: Array.isArray(q.required_tags) ? q.required_tags.join(", ") : "",
      match_text: q.match_text || "",
      starts_on: q.starts_on,
      ends_on: q.ends_on || "",
      indefinitely: !q.ends_on,
    };
    render();
    window.scrollTo({ top: 0 });
  }

  function openChangeTargetForm(q) {
    gState.mode = "change_target";
    gState.targetSourceId = q.id;
    render();
    window.scrollTo({ top: 0 });
  }

  function getFilteredQuotas() {
    const today = getTodayLocal();
    if (gState.filter === "active") {
      const nonEnded = state.quotas.filter((q) => {
        const isEnded = Boolean(q.ends_on && q.ends_on < today) || Boolean(q.completed_on);
        return !isEnded;
      });
      const byGroup = new Map();
      for (const q of nonEnded) {
        if (!byGroup.has(q.group_id)) byGroup.set(q.group_id, []);
        byGroup.get(q.group_id).push(q);
      }
      const grouped = [];
      for (const group of byGroup.values()) {
        group.sort(
          (a, b) => a.starts_on.localeCompare(b.starts_on) || (a.created_at || "").localeCompare(b.created_at || "")
        );
        const started = group.filter((q) => q.starts_on <= today);
        if (started.length > 0) {
          const activeQ = started[started.length - 1];
          const futureVersions = group.filter((q) => q.starts_on > today);
          grouped.push({ quota: activeQ, futureVersions });
        } else {
          grouped.push({ quota: group[0], futureVersions: group.slice(1) });
        }
      }
      return grouped.sort(
        (a, b) => b.quota.starts_on.localeCompare(a.quota.starts_on) || a.quota.title.localeCompare(b.quota.title)
      );
    }

    const list = state.quotas.filter((q) => {
      const isEnded = Boolean(q.ends_on && q.ends_on < today) || Boolean(q.completed_on);
      if (gState.filter === "history") return isEnded;
      return true;
    });
    return list.map((quota) => ({ quota, futureVersions: [] }));
  }

  function renderQuotaCard(q, today, futureVersions = []) {
    const curWin = getCurrentWindow(q.cadence, today);
    const inCurWin = q.cadence === "once" || isQuotaActiveInWindow(q, curWin.start, curWin.end);
    const ev = q.cadence === "once"
      ? evaluateQuotaInWindow(q, q.starts_on, q.ends_on || null, state, today)
      : inCurWin
        ? evaluateQuotaInWindow(q, curWin.start, curWin.end, state, today)
        : evaluateQuotaInWindow(q, q.starts_on, q.ends_on || curWin.end, state, today);

    const card = document.createElement("article");
    card.className = "lib-card surface-card";

    const top = document.createElement("div");
    top.className = "lib-card-top";
    const titles = document.createElement("div");
    titles.className = "lib-card-titles";

    const kicker = document.createElement("div");
    kicker.className = "lib-card-kicker";
    kicker.textContent = `${CADENCE_META[q.cadence]?.label || q.cadence} · ${formatQuotaRange(q)}`;
    titles.appendChild(kicker);

    const h3 = document.createElement("h3");
    h3.className = "lib-card-title";
    h3.textContent = q.title;
    titles.appendChild(h3);
    top.appendChild(titles);

    const statusBadge = document.createElement("span");
    statusBadge.className = `quota-badge ${ev.status}`;
    statusBadge.textContent = ev.status === "passed"
      ? "Passed"
      : ev.status === "missed"
        ? "Missed"
        : ev.status === "upcoming"
          ? "Upcoming"
          : "Active";
    top.appendChild(statusBadge);
    card.appendChild(top);

    const chips = getScopeChips(q);
    if (chips.length > 0) {
      const tagRow = document.createElement("div");
      tagRow.className = "tag-row";
      for (const ch of chips) {
        const p = document.createElement("span");
        p.className = "tag-pill";
        p.textContent = ch.text;
        tagRow.appendChild(p);
      }
      card.appendChild(tagRow);
    }

    const progRow = document.createElement("div");
    progRow.className = "quota-prog-row";
    const progMain = document.createElement("span");
    progMain.className = "lib-progress-text";
    const winLabel = q.cadence === "once" ? "" : `${curWin.label}: `;
    progMain.textContent = inCurWin
      ? `${winLabel}${ev.summaryText}`
      : `Target: ${q.metric === "checklist" ? "Done" : `${q.target_value} ${getMetricUnitForScope(q.metric, q.categories)}`.trim()}`;
    progRow.appendChild(progMain);

    if (ev.deltaText && inCurWin) {
      const dEl = document.createElement("span");
      dEl.className = `quota-delta ${ev.status}`;
      dEl.textContent = ev.deltaText;
      progRow.appendChild(dEl);
    }
    card.appendChild(progRow);

    if (q.metric !== "checklist") {
      const track = document.createElement("div");
      track.className = "progress-track";
      const fill = document.createElement("div");
      fill.className = "progress-fill";
      fill.style.width = `${ev.pct}%`;
      fill.style.backgroundColor = ev.status === "passed"
        ? "var(--success)"
        : ev.status === "missed"
          ? "var(--danger)"
          : "var(--accent)";
      track.appendChild(fill);
      card.appendChild(track);
    }

    if (q.cadence === "day") {
      const history = getRecentDayHistory(q, state, today, 7);
      if (history.length > 0) {
        const strip = document.createElement("div");
        strip.className = "quota-week-strip";
        for (const h of history) {
          const dot = document.createElement("span");
          dot.className = `quota-week-cell ${h.ev.status}`;
          dot.textContent = h.label;
          dot.title = `${formatShortDate(h.dKey)}: ${h.ev.summaryText}`;
          strip.appendChild(dot);
        }
        card.appendChild(strip);
      }
    }

    if (q.cadence === "week") {
      const history = getRecentWeekHistory(q, state, today, 8);
      if (history.length > 0) {
        const strip = document.createElement("div");
        strip.className = "quota-week-strip";
        for (const h of history) {
          const dot = document.createElement("span");
          dot.className = `quota-week-cell ${h.ev.status}`;
          dot.textContent = `W${h.info.isoWeek}`;
          dot.title = `W${h.info.isoWeek}: ${h.ev.summaryText}`;
          strip.appendChild(dot);
        }
        card.appendChild(strip);
      }
    }

    if (futureVersions.length > 0) {
      for (const fv of futureVersions) {
        const box = document.createElement("div");
        box.className = "quota-scheduled-box";
        const fUnit = getMetricUnitForScope(fv.metric, fv.categories);
        const fText = document.createElement("span");
        fText.className = "quota-scheduled-text";
        fText.textContent = `Next: ${fv.target_value} ${fUnit} from ${formatNiceDate(fv.starts_on)}`;
        const fEdit = document.createElement("button");
        fEdit.type = "button";
        fEdit.className = "text-pill";
        fEdit.textContent = "Edit";
        fEdit.addEventListener("click", () => openEditForm(fv));
        box.appendChild(fText);
        box.appendChild(fEdit);
        card.appendChild(box);
      }
    }

    const versionsCount = state.quotas.filter((other) => other.group_id === q.group_id).length;
    if (versionsCount > 1) {
      const vHint = document.createElement("div");
      vHint.className = "field-hint";
      vHint.textContent = `Versioned goal (${versionsCount} versions kept for past stats)`;
      card.appendChild(vHint);
    }

    const actions = document.createElement("div");
    actions.className = "lib-card-actions";

    if (q.metric === "checklist") {
      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "mini-action-btn" + (q.completed_on ? "" : " primary");
      doneBtn.textContent = q.completed_on ? "Reopen" : "Mark done";
      doneBtn.addEventListener("click", async () => {
        const { error } = await sb
          .from("quotas")
          .update({ completed_on: q.completed_on ? null : getTodayLocal() })
          .eq("id", q.id);
        if (error) {
          showToast(error.message, "error");
          return;
        }
        await onDataChanged();
        showToast(q.completed_on ? "Goal reopened" : "Goal completed!", "success");
      });
      actions.appendChild(doneBtn);
    }

    const isEnded = Boolean(q.ends_on && q.ends_on < today);
    if (q.cadence !== "once" && !isEnded && q.metric !== "checklist") {
      const chBtn = document.createElement("button");
      chBtn.type = "button";
      chBtn.className = "mini-action-btn primary";
      chBtn.textContent = "Change target";
      chBtn.addEventListener("click", () => openChangeTargetForm(q));
      actions.appendChild(chBtn);
    }

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "mini-action-btn";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => openEditForm(q));
    actions.appendChild(editBtn);

    card.appendChild(actions);
    return card;
  }

  function renderList() {
    const today = getTodayLocal();
    root.innerHTML = "";

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = "Goals";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "pill-add-btn";
    addBtn.textContent = "+ Add";
    addBtn.addEventListener("click", openCreateForm);
    header.appendChild(h1);
    header.appendChild(addBtn);
    root.appendChild(header);

    const filterRow = document.createElement("div");
    filterRow.className = "wrap-chips lib-filter-row";
    for (const [k, label] of [["active", "Active"], ["history", "History"], ["all", "All"]]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip chip-sm" + (gState.filter === k ? " active" : "");
      btn.textContent = label;
      btn.addEventListener("click", () => {
        gState.filter = k;
        renderList();
      });
      filterRow.appendChild(btn);
    }
    root.appendChild(filterRow);

    const items = getFilteredQuotas();
    const listWrap = document.createElement("div");
    listWrap.className = "lib-list";

    if (items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "surface-card placeholder-card";
      const t = document.createElement("h2");
      t.className = "placeholder-title";
      t.textContent = state.quotas.length === 0 ? "No goals yet" : "No goals in this view";
      const p = document.createElement("p");
      p.className = "placeholder-desc";
      p.textContent = state.quotas.length === 0
        ? "Create combined targets (Sport = Gym + Running + Hiking), tag quotas (#top500letterboxd), checklists (Babia Góra) or strength goals (100 kg bench)."
        : "Switch filter above or add a new goal.";
      empty.appendChild(t);
      empty.appendChild(p);
      listWrap.appendChild(empty);
    } else {
      for (const entry of items) {
        listWrap.appendChild(renderQuotaCard(entry.quota, today, entry.futureVersions));
      }
    }

    root.appendChild(listWrap);
  }

  function renderForm() {
    const f = gState.form;
    const isEdit = Boolean(gState.editingId);
    root.innerHTML = "";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>Goals</span>`;
    backBtn.addEventListener("click", openList);
    root.appendChild(backBtn);

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = isEdit ? "Edit goal" : "New goal";
    header.appendChild(h1);
    root.appendChild(header);

    const form = document.createElement("form");
    form.className = "log-form";

    const mainCard = document.createElement("div");
    mainCard.className = "surface-card form-surface";

    const tWrap = document.createElement("div");
    tWrap.className = "field-stack";
    tWrap.innerHTML = `<label class="field-label" for="q-title">Goal name</label>`;
    const tIn = document.createElement("input");
    tIn.id = "q-title";
    tIn.type = "text";
    tIn.className = "bare-input";
    tIn.required = true;
    tIn.placeholder = "e.g. Sport 2x/week, Top 500, Bench 100 kg";
    tIn.value = f.title;
    tIn.addEventListener("input", () => { f.title = tIn.value; });
    tWrap.appendChild(tIn);
    mainCard.appendChild(tWrap);

    const cadWrap = document.createElement("div");
    cadWrap.className = "field-stack";
    const cadLbl = document.createElement("span");
    cadLbl.className = "field-label";
    cadLbl.textContent = "Period";
    const cadPills = document.createElement("div");
    cadPills.className = "wrap-chips";
    for (const [ck, cm] of Object.entries(CADENCE_META)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (f.cadence === ck ? " active" : "");
      b.textContent = cm.label;
      b.addEventListener("click", () => {
        f.cadence = ck;
        if (ck === "once" && f.indefinitely) {
          f.indefinitely = false;
        }
        if (ck !== "once" && f.metric === "checklist") {
          f.metric = "sessions";
          f.target_value = String(METRIC_META.sessions.defaultTarget);
        }
        renderForm();
      });
      cadPills.appendChild(b);
    }
    cadWrap.appendChild(cadLbl);
    cadWrap.appendChild(cadPills);
    mainCard.appendChild(cadWrap);

    const metRow = document.createElement("div");
    metRow.className = f.metric === "checklist" ? "field-stack" : "two-col";

    const mWrap = document.createElement("div");
    mWrap.className = "field-stack";
    mWrap.innerHTML = `<label class="field-label" for="q-metric">Metric</label>`;
    const mSel = document.createElement("select");
    mSel.id = "q-metric";
    mSel.className = "bare-select";
    for (const [mk, mm] of Object.entries(METRIC_META)) {
      const o = document.createElement("option");
      o.value = mk;
      if (mk === "checklist" && f.cadence !== "once") {
        o.textContent = "Checklist (One-off only)";
        o.disabled = true;
      } else {
        o.textContent = mm.label;
      }
      if (f.metric === mk) o.selected = true;
      mSel.appendChild(o);
    }
    mSel.addEventListener("change", () => {
      f.metric = mSel.value;
      if (!isEdit) {
        f.target_value = String(METRIC_META[f.metric].defaultTarget);
      }
      renderForm();
    });
    mWrap.appendChild(mSel);
    metRow.appendChild(mWrap);

    if (f.metric !== "checklist") {
      const tgtWrap = document.createElement("div");
      tgtWrap.className = "field-stack";
      tgtWrap.innerHTML = `<label class="field-label" for="q-target">Target (${getMetricUnitForScope(f.metric, f.categories)})</label>`;
      const tgtIn = document.createElement("input");
      tgtIn.id = "q-target";
      tgtIn.type = "number";
      tgtIn.className = "bare-input";
      tgtIn.required = true;
      tgtIn.min = METRIC_META[f.metric].isFloat ? "0.1" : "1";
      tgtIn.step = METRIC_META[f.metric].isFloat ? "0.1" : "1";
      tgtIn.value = f.target_value;
      tgtIn.addEventListener("input", () => { f.target_value = tgtIn.value; });
      tgtWrap.appendChild(tgtIn);
      metRow.appendChild(tgtWrap);
    }
    mainCard.appendChild(metRow);
    form.appendChild(mainCard);

    const scopeCard = document.createElement("div");
    scopeCard.className = "surface-card form-surface";

    const cWrap = document.createElement("div");
    cWrap.className = "field-stack";
    const cLbl = document.createElement("span");
    cLbl.className = "field-label";
    cLbl.textContent = "Categories (empty = all)";
    const cPills = document.createElement("div");
    cPills.className = "wrap-chips";
    for (const [k, cfg] of Object.entries(CATEGORIES)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (f.categories.has(k) ? " active" : "");
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.backgroundColor = cfg.color;
      const txt = document.createElement("span");
      txt.textContent = cfg.label;
      b.appendChild(dot);
      b.appendChild(txt);
      b.addEventListener("click", () => {
        if (f.categories.has(k)) {
          f.categories.delete(k);
          for (const sub of Object.keys(cfg.subcategories || {})) f.subcategories.delete(sub);
        } else {
          f.categories.add(k);
        }
        renderForm();
      });
      cPills.appendChild(b);
    }
    cWrap.appendChild(cLbl);
    cWrap.appendChild(cPills);
    scopeCard.appendChild(cWrap);

    const availSubs = [];
    for (const ck of f.categories) {
      const subs = CATEGORIES[ck]?.subcategories || {};
      const keys = Object.keys(subs);
      if (keys.length > 1) {
        for (const sk of keys) {
          availSubs.push({ key: sk, label: getSubcategoryLabel(ck, sk) });
        }
      }
    }
    if (availSubs.length > 0) {
      const sWrap = document.createElement("div");
      sWrap.className = "field-stack";
      const sLbl = document.createElement("span");
      sLbl.className = "field-label";
      sLbl.textContent = "Types filter (optional — empty = all)";
      const sPills = document.createElement("div");
      sPills.className = "wrap-chips";
      for (const sObj of availSubs) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip chip-sm" + (f.subcategories.has(sObj.key) ? " active" : "");
        b.textContent = sObj.label;
        b.addEventListener("click", () => {
          if (f.subcategories.has(sObj.key)) f.subcategories.delete(sObj.key);
          else f.subcategories.add(sObj.key);
          renderForm();
        });
        sPills.appendChild(b);
      }
      sWrap.appendChild(sLbl);
      sWrap.appendChild(sPills);
      scopeCard.appendChild(sWrap);
    }

    const tagWrap = document.createElement("div");
    tagWrap.className = "field-stack";
    tagWrap.innerHTML = `<label class="field-label" for="q-tags">Required tags (optional, comma-separated)</label>`;
    const tagIn = document.createElement("input");
    tagIn.id = "q-tags";
    tagIn.type = "text";
    tagIn.className = "bare-input";
    tagIn.placeholder = "e.g. top500letterboxd";
    tagIn.value = f.tags;
    tagIn.addEventListener("input", () => { f.tags = tagIn.value; });
    tagWrap.appendChild(tagIn);
    scopeCard.appendChild(tagWrap);

    const mtWrap = document.createElement("div");
    mtWrap.className = "field-stack";
    mtWrap.innerHTML = `<label class="field-label" for="q-match">Keyword match (optional)</label>`;
    const mtIn = document.createElement("input");
    mtIn.id = "q-match";
    mtIn.type = "text";
    mtIn.className = "bare-input";
    mtIn.placeholder = "e.g. Babia Góra, Bench";
    mtIn.value = f.match_text;
    mtIn.addEventListener("input", () => { f.match_text = mtIn.value; });
    mtWrap.appendChild(mtIn);
    scopeCard.appendChild(mtWrap);

    form.appendChild(scopeCard);

    const dateCard = document.createElement("div");
    dateCard.className = "surface-card form-surface";

    const dRow = document.createElement("div");
    dRow.className = "two-col";

    const sDateWrap = document.createElement("div");
    sDateWrap.className = "field-stack";
    sDateWrap.innerHTML = `<label class="field-label" for="q-start">Start date</label>`;
    const sDateIn = document.createElement("input");
    sDateIn.id = "q-start";
    sDateIn.type = "date";
    sDateIn.className = "bare-input";
    sDateIn.required = true;
    sDateIn.value = f.starts_on;
    sDateIn.addEventListener("change", () => { f.starts_on = sDateIn.value; });
    sDateWrap.appendChild(sDateIn);

    const eDateWrap = document.createElement("div");
    eDateWrap.className = "field-stack";
    eDateWrap.innerHTML = `<label class="field-label" for="q-end">End date</label>`;
    const eDateIn = document.createElement("input");
    eDateIn.id = "q-end";
    eDateIn.type = "date";
    eDateIn.className = "bare-input";
    eDateIn.disabled = f.indefinitely;
    eDateIn.value = f.indefinitely ? "" : f.ends_on;
    eDateIn.addEventListener("change", () => { f.ends_on = eDateIn.value; });
    eDateWrap.appendChild(eDateIn);

    dRow.appendChild(sDateWrap);
    dRow.appendChild(eDateWrap);
    dateCard.appendChild(dRow);

    const indefLabel = document.createElement("label");
    indefLabel.className = "toggle-check-row";
    indefLabel.htmlFor = "q-indef";
    const indefText = document.createElement("div");
    indefText.className = "toggle-check-label";
    indefText.innerHTML = `<span>Indefinitely</span><span class="toggle-check-sub">No end date — you can change target or end it anytime</span>`;
    const indefCb = document.createElement("input");
    indefCb.type = "checkbox";
    indefCb.id = "q-indef";
    indefCb.checked = f.indefinitely;
    indefCb.addEventListener("change", () => {
      f.indefinitely = indefCb.checked;
      eDateIn.disabled = f.indefinitely;
      if (f.indefinitely) {
        f.ends_on = "";
        eDateIn.value = "";
      }
    });
    indefLabel.appendChild(indefText);
    indefLabel.appendChild(indefCb);
    dateCard.appendChild(indefLabel);

    form.appendChild(dateCard);

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.textContent = isEdit ? "Save changes" : "Create goal";
    form.appendChild(saveBtn);

    if (isEdit) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger-soft";
      delBtn.textContent = "Delete this goal version";
      delBtn.addEventListener("click", async () => {
        if (!confirm(`Delete "${f.title}"?`)) return;
        const { error } = await sb.from("quotas").delete().eq("id", gState.editingId);
        if (error) {
          showToast(error.message, "error");
          return;
        }
        gState.mode = "list";
        gState.editingId = null;
        await onDataChanged();
        showToast("Goal deleted", "success");
      });
      form.appendChild(delBtn);
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = f.title.trim();
      if (!title) return;
      if (!f.starts_on) {
        showToast("Pick a start date", "error");
        return;
      }
      const endsOn = f.indefinitely ? null : (f.ends_on || null);
      if (endsOn && endsOn < f.starts_on) {
        showToast("End date must be on or after start date", "error");
        return;
      }
      if (f.metric === "checklist" && f.cadence !== "once") {
        showToast("Checklist is only available for One-off goals", "error");
        return;
      }

      const payload = {
        title,
        cadence: f.cadence,
        metric: f.metric,
        target_value: f.metric === "checklist" ? 1 : Number(f.target_value),
        categories: Array.from(f.categories),
        subcategories: Array.from(f.subcategories),
        required_tags: parseTagList(f.tags),
        match_text: f.match_text.trim() || null,
        starts_on: f.starts_on,
        ends_on: endsOn,
      };

      saveBtn.disabled = true;
      try {
        if (isEdit) {
          const { error } = await sb.from("quotas").update(payload).eq("id", gState.editingId);
          if (error) {
            showToast(error.message, "error");
            return;
          }
          showToast("Goal updated", "success");
        } else {
          const { error } = await sb.from("quotas").insert(payload);
          if (error) {
            showToast(error.message, "error");
            return;
          }
          showToast("Goal created", "success");
        }
        openList();
        await onDataChanged();
      } finally {
        saveBtn.disabled = false;
      }
    });

    root.appendChild(form);
  }

  function renderChangeTargetForm() {
    const oldQ = state.quotas.find((q) => q.id === gState.targetSourceId);
    if (!oldQ) {
      openList();
      return;
    }

    const today = getTodayLocal();
    const defaultStart = oldQ.cadence === "day"
      ? shiftDateKeyDays(today, 1)
      : oldQ.cadence === "week"
        ? getNextMondayKey(today)
        : oldQ.cadence === "month"
          ? getFirstOfNextMonth(today)
          : getFirstOfNextYear(today);

    const metricInfo = METRIC_META[oldQ.metric] || METRIC_META.sessions;
    const scopeUnit = getMetricUnitForScope(oldQ.metric, oldQ.categories);

    root.innerHTML = "";
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>Goals</span>`;
    backBtn.addEventListener("click", openList);
    root.appendChild(backBtn);

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = "Change target";
    header.appendChild(h1);
    root.appendChild(header);

    const infoCard = document.createElement("div");
    infoCard.className = "surface-card placeholder-card";
    const it = document.createElement("h2");
    it.className = "placeholder-title";
    it.textContent = oldQ.title;
    const ip = document.createElement("p");
    ip.className = "placeholder-desc";
    ip.textContent = `Current target: ${oldQ.target_value} ${scopeUnit} / ${CADENCE_META[oldQ.cadence]?.short || oldQ.cadence} (${formatQuotaRange(oldQ)}). Earlier periods keep their old target so past stats stay accurate.`;
    infoCard.appendChild(it);
    infoCard.appendChild(ip);
    root.appendChild(infoCard);

    const form = document.createElement("form");
    form.className = "log-form section-block";

    const card = document.createElement("div");
    card.className = "surface-card form-surface";

    const tgtWrap = document.createElement("div");
    tgtWrap.className = "field-stack";
    tgtWrap.innerHTML = `<label class="field-label" for="ct-val">New target (${scopeUnit})</label>`;
    const tgtIn = document.createElement("input");
    tgtIn.id = "ct-val";
    tgtIn.type = "number";
    tgtIn.className = "bare-input";
    tgtIn.required = true;
    tgtIn.min = metricInfo.isFloat ? "0.1" : "1";
    tgtIn.step = metricInfo.isFloat ? "0.1" : "1";
    tgtIn.value = String(oldQ.target_value);
    tgtWrap.appendChild(tgtIn);
    card.appendChild(tgtWrap);

    const effWrap = document.createElement("div");
    effWrap.className = "field-stack";
    effWrap.innerHTML = `<label class="field-label" for="ct-start">Effective from</label>`;
    const effIn = document.createElement("input");
    effIn.id = "ct-start";
    effIn.type = "date";
    effIn.className = "bare-input";
    effIn.required = true;
    effIn.value = defaultStart;
    effWrap.appendChild(effIn);
    const effHint = document.createElement("span");
    effHint.className = "field-hint";
    effHint.textContent = oldQ.cadence === "day"
      ? "Defaults to tomorrow so today finishes cleanly under the old target."
      : oldQ.cadence === "week"
        ? "Defaults to next Monday so the current week finishes cleanly under the old target."
        : "The old version closes the day before this date.";
    effWrap.appendChild(effHint);
    card.appendChild(effWrap);

    form.appendChild(card);

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.textContent = "Save new target version";
    form.appendChild(saveBtn);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const newVal = Number(tgtIn.value);
      const effStart = effIn.value;
      if (!effStart || !(newVal > 0)) return;

      saveBtn.disabled = true;
      try {
        if (effStart <= oldQ.starts_on) {
          const { error } = await sb.from("quotas").update({ target_value: newVal }).eq("id", oldQ.id);
          if (error) {
            showToast(error.message, "error");
            return;
          }
          showToast("Updated current target", "success");
        } else {
          const closeDate = shiftDateKeyDays(effStart, -1);
          const { error: closeErr } = await sb
            .from("quotas")
            .update({ ends_on: closeDate })
            .eq("id", oldQ.id);
          if (closeErr) {
            showToast(closeErr.message, "error");
            return;
          }

          const newEnd = oldQ.ends_on && oldQ.ends_on >= effStart ? oldQ.ends_on : null;
          const { error: insErr } = await sb.from("quotas").insert({
            group_id: oldQ.group_id,
            title: oldQ.title,
            cadence: oldQ.cadence,
            metric: oldQ.metric,
            target_value: newVal,
            categories: oldQ.categories || [],
            subcategories: oldQ.subcategories || [],
            required_tags: oldQ.required_tags || [],
            match_text: oldQ.match_text || null,
            starts_on: effStart,
            ends_on: newEnd,
          });
          if (insErr) {
            showToast(insErr.message, "error");
            return;
          }
          showToast(`New target starts ${formatNiceDate(effStart)}`, "success");
        }

        openList();
        await onDataChanged();
      } finally {
        saveBtn.disabled = false;
      }
    });

    root.appendChild(form);
  }

  function render() {
    if (!root) return;
    if (gState.mode === "form") renderForm();
    else if (gState.mode === "change_target") renderChangeTargetForm();
    else renderList();
  }

  return {
    render,
    refreshIfSafe() {
      if (gState.mode === "form" || gState.mode === "change_target") return;
      render();
    },
  };
}