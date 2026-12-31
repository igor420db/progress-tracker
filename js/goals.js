import {
  CATEGORIES,
  GYM_EXERCISES,
  normalizeCategoryKey,
  getEffectiveSubcategory,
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
  completed_materials: { label: "Completed titles", unit: "titles", isFloat: false, defaultTarget: 20 },
  max_weight_kg: { label: "Max weight (kg)", unit: "kg", isFloat: true, defaultTarget: 100 },
  checklist: { label: "Checklist (done / not done)", unit: "", isFloat: false, defaultTarget: 1 },
};

const CATEGORY_ALLOWED_METRICS = {
  gym: ["sessions", "minutes", "max_weight_kg", "checklist"],
  running: ["distance_km", "sessions", "minutes", "checklist"],
  hiking: ["sessions", "distance_km", "minutes", "checklist"],
  other_sports: ["sessions", "minutes", "distance_km", "checklist"],
  language: ["minutes", "sessions", "checklist"],
  books: ["completed_materials", "pages", "minutes", "sessions", "checklist"],
  film: ["completed_materials", "sessions", "minutes", "checklist"],
  projects: ["sessions", "minutes", "completed_materials", "checklist"],
  travel: ["sessions", "completed_materials", "minutes", "checklist"],
  achievement: ["sessions", "checklist"],
};

export function parseManualConfig(q) {
  if (!q?.match_text || typeof q.match_text !== "string") return null;
  if (!q.match_text.startsWith("{")) return null;
  try {
    const obj = JSON.parse(q.match_text);
    if (obj && obj.__manual === true) {
      return {
        __manual: true,
        unit: String(obj.unit || ""),
        start: Number(obj.start) || 0,
        logs: Array.isArray(obj.logs) ? obj.logs : [],
      };
    }
  } catch (_) {}
  return null;
}

function serializeManualConfig({ unit, start, logs }) {
  return JSON.stringify({
    __manual: true,
    unit: String(unit || "").trim(),
    start: Number(start) || 0,
    logs: Array.isArray(logs) ? logs : [],
  });
}

function getAllowedMetricsForCategories(catSet, cadence) {
  const cats = Array.isArray(catSet) ? catSet : Array.from(catSet || []);
  let keys;
  if (cats.length === 0) {
    keys = Object.keys(METRIC_META);
  } else {
    const ordered = [];
    const seen = new Set();
    for (const c of cats) {
      const allowed = CATEGORY_ALLOWED_METRICS[normalizeCategoryKey(c)] || ["sessions", "minutes", "checklist"];
      for (const mk of allowed) {
        if (!seen.has(mk)) {
          seen.add(mk);
          ordered.push(mk);
        }
      }
    }
    keys = ordered;
  }
  if (cadence !== "once") {
    keys = keys.filter((k) => k !== "checklist");
  }
  return keys.length > 0 ? keys : ["sessions"];
}

function getMetricLabelForScope(metric, categories) {
  const kind = getScopeKind(categories);
  if (metric === "completed_materials") {
    if (kind === "books") return "Books finished";
    if (kind === "film") return "Films / series watched";
    if (kind === "projects") return "Projects completed";
  }
  if (metric === "sessions" && kind === "film") return "Watches";
  return METRIC_META[metric]?.label || metric;
}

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
  const dayNum = dt.getUTCDay() || 7;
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

export function formatGoalDuration(startKey, endKey) {
  if (!startKey || !endKey) return "";
  const [y1, m1, d1] = startKey.split("-").map(Number);
  const [y2, m2, d2] = endKey.split("-").map(Number);
  const days = Math.max(0, Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000));
  if (days === 0) return "Same day";
  if (days === 1) return "1 day";
  if (days < 30) return `${days} days`;
  const months = Math.floor(days / 30);
  const remDays = days % 30;
  if (months < 12) {
    return remDays > 0 ? `${months} mo ${remDays} d` : `${months} ${months === 1 ? "month" : "months"}`;
  }
  const years = Math.floor(days / 365);
  const remMo = Math.floor((days % 365) / 30);
  return remMo > 0 ? `${years}y ${remMo}m` : `${years} ${years === 1 ? "year" : "years"}`;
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

function getGymMaxWeightFromEntry(entry, matchText) {
  const d = entry.details || {};
  const needle = (matchText || "").trim().toLowerCase();

  if (Array.isArray(d.exercises) && d.exercises.length > 0) {
    let best = 0;
    for (const ex of d.exercises) {
      if (needle) {
        const exName = (ex.name || "").toLowerCase();
        const exGrp = (ex.group || "").toLowerCase();
        if (exName !== needle && exGrp !== needle && !exName.includes(needle)) continue;
      }
      if (Array.isArray(ex.sets)) {
        for (const s of ex.sets) {
          if (s.is_max && Number(s.weight_kg) > best) {
            best = Number(s.weight_kg);
          }
        }
      } else if (ex.is_max && Number(ex.weight_kg) > best) {
        best = Number(ex.weight_kg);
      }
    }
    return best;
  }

  // Fallback for older Gym logs that only have top_weight_kg
  return Number(d.top_weight_kg) || 0;
}

function matchesEntry(q, entry, materialsMap) {
  const normCat = normalizeCategoryKey(entry.category);
  const normQuotaCats = Array.isArray(q.categories)
    ? q.categories.map((c) => normalizeCategoryKey(c))
    : [];

  if (normQuotaCats.length > 0) {
    if (!normQuotaCats.includes(normCat)) return false;
  }

  if (Array.isArray(q.subcategories) && q.subcategories.length > 0) {
    const catSubs = Object.keys(getCategoryConfig(normCat).subcategories || {});
    if (catSubs.length > 1) {
      const effSub = getEffectiveSubcategory(entry);
      if (!effSub || !q.subcategories.includes(effSub)) return false;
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
    const exText = Array.isArray(d.exercises)
      ? d.exercises.map((ex) => `${ex.name || ""} ${ex.group || ""}`).join(" ")
      : "";
    const hay = [
      d.summit || "",
      d.topic || "",
      d.title || "",
      d.language_name || "",
      d.sport_name || "",
      Array.isArray(d.muscles) ? d.muscles.join(" ") : "",
      exText,
      entry.note || "",
      mat?.title || "",
      mat?.creator || "",
    ].join(" ").toLowerCase();
    if (!hay.includes(needle)) return false;
  }

  return true;
}

function matchesMaterial(q, mat) {
  const normQuotaCats = Array.isArray(q.categories)
    ? q.categories.map((c) => normalizeCategoryKey(c))
    : [];

  if (normQuotaCats.length > 0) {
    if (!normQuotaCats.includes(normalizeCategoryKey(mat.category))) return false;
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
    return { start: todayKey, end: todayKey, label: `Today (${formatShortDate(todayKey)})` };
  }
  if (cadence === "week") {
    const info = getISOWeekInfo(todayKey);
    return { start: info.weekStart, end: info.weekEnd, label: `This week (W${info.isoWeek})` };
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

function evaluateManualGoal(q, manualCfg, todayKey) {
  const start = Number(manualCfg.start) || 0;
  const target = Number(q.target_value);
  const unit = manualCfg.unit || "";
  const unitSuffix = unit ? ` ${unit}` : "";
  const logs = [...(manualCfg.logs || [])].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const latest = logs.length > 0 ? logs[logs.length - 1] : null;
  const current = latest ? Number(latest.value) : start;

  const isDecreasing = target < start;
  const totalSpan = Math.abs(target - start);
  const gained = isDecreasing ? (start - current) : (current - start);
  const pct = totalSpan > 0
    ? Math.max(0, Math.min(100, Math.round((gained / totalSpan) * 100)))
    : (current === target ? 100 : 0);

  const reachedByValue = isDecreasing ? current <= target : current >= target;
  const passed = Boolean(q.completed_on) || reachedByValue;
  const matchedDate = q.completed_on || (reachedByValue && latest ? latest.date : null);

  let status = "in_progress";
  if (passed) status = "passed";
  else if (q.starts_on && todayKey < q.starts_on) status = "upcoming";
  else if (q.ends_on && todayKey > q.ends_on) status = "missed";

  const remaining = Math.max(0, Math.round(Math.abs(target - current) * 10) / 10);
  const curStr = formatNum(current, true);
  const tgtStr = formatNum(target, true);
  const remStr = formatNum(remaining, true);

  return {
    quota: q,
    isManual: true,
    manualCfg,
    actual: current,
    target,
    passed,
    missing: passed ? 0 : remaining,
    extra: 0,
    pct: passed ? 100 : pct,
    status,
    unit,
    summaryText: `Current: ${curStr}${unitSuffix} → Target: ${tgtStr}${unitSuffix}`,
    deltaText: passed
      ? (matchedDate ? `Reached · ${formatShortDate(matchedDate)}` : "Reached")
      : `${remStr}${unitSuffix} to go`,
    matchedDate,
  };
}

function evaluateQuotaInWindow(q, winStart, winEnd, state, todayKey = getTodayLocal()) {
  const manualCfg = parseManualConfig(q);
  if (manualCfg) {
    return evaluateManualGoal(q, manualCfg, todayKey);
  }

  const materialsMap = new Map(state.materials.map((m) => [m.id, m]));
  const effStart = q.cadence === "once" ? q.starts_on : winStart;
  const effEnd = q.cadence === "once" ? (q.ends_on || null) : winEnd;

  const metricInfo = METRIC_META[q.metric] || METRIC_META.sessions;
  const target = q.metric === "checklist" ? 1 : Number(q.target_value) || 1;
  let actual = 0;
  let matchedDate = null;

  if (q.metric === "completed_materials") {
    const done = state.materials
      .filter((mat) => {
        if (mat.status !== "completed" || !mat.completed_at) return false;
        if (effStart && mat.completed_at < effStart) return false;
        if (effEnd && mat.completed_at > effEnd) return false;
        return matchesMaterial(q, mat);
      })
      .sort((a, b) => (a.completed_at || "").localeCompare(b.completed_at || ""));
    actual = done.length;
    if (done.length >= target && target > 0) matchedDate = done[target - 1].completed_at;
    else if (done.length > 0) matchedDate = done[done.length - 1].completed_at;
  } else {
    const matchingEntries = state.entries
      .filter((e) => {
        if (effStart && e.entry_date < effStart) return false;
        if (effEnd && e.entry_date > effEnd) return false;
        return matchesEntry(q, e, materialsMap);
      })
      .sort((a, b) => (a.entry_date || "").localeCompare(b.entry_date || ""));

    if (q.metric === "sessions") {
      actual = matchingEntries.length;
      if (actual >= target && target > 0) matchedDate = matchingEntries[target - 1].entry_date;
    } else if (q.metric === "minutes") {
      let running = 0;
      for (const e of matchingEntries) {
        running += Number(e.details?.duration_min) || 0;
        if (!matchedDate && running >= target) matchedDate = e.entry_date;
      }
      actual = running;
    } else if (q.metric === "pages") {
      let running = 0;
      for (const e of matchingEntries) {
        running += Number(e.details?.pages) || 0;
        if (!matchedDate && running >= target) matchedDate = e.entry_date;
      }
      actual = running;
    } else if (q.metric === "distance_km") {
      let running = 0;
      for (const e of matchingEntries) {
        running += Number(e.details?.distance_km) || 0;
        if (!matchedDate && running >= target) matchedDate = e.entry_date;
      }
      actual = running;
    } else if (q.metric === "max_weight_kg") {
      let best = 0;
      for (const e of matchingEntries) {
        const w = getGymMaxWeightFromEntry(e, q.match_text);
        if (w > best) best = w;
        if (!matchedDate && w >= target) matchedDate = e.entry_date;
      }
      actual = best;
    } else if (q.metric === "checklist") {
      if (q.completed_on) {
        actual = 1;
        matchedDate = q.completed_on;
      } else if (q.match_text && q.match_text.trim() && matchingEntries.length > 0) {
        actual = 1;
        matchedDate = matchingEntries[0].entry_date;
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
    isManual: false,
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

// Exported for Stats -> Achievements -> Reached Goals
export function getReachedGoals(state) {
  const todayKey = getTodayLocal();
  const reached = [];

  for (const q of (state.quotas || [])) {
    const manualCfg = parseManualConfig(q);
    if (manualCfg) {
      const ev = evaluateManualGoal(q, manualCfg, todayKey);
      if (ev.passed) {
        const reachedDate = q.completed_on || ev.matchedDate || todayKey;
        const unitSuffix = manualCfg.unit ? ` ${manualCfg.unit}` : "";
        reached.push({
          quota: q,
          title: q.title,
          startsOn: q.starts_on,
          reachedDate,
          durationText: formatGoalDuration(q.starts_on, reachedDate),
          detailText: `${formatNum(manualCfg.start, true)}${unitSuffix} → ${formatNum(ev.actual, true)}${unitSuffix}`,
          badgeText: `${formatNum(q.target_value, true)}${unitSuffix}`,
          color: "#30d158",
        });
      }
      continue;
    }

    if (q.cadence === "once" || q.completed_on) {
      const ev = evaluateQuotaInWindow(q, q.starts_on, q.ends_on || null, state, todayKey);
      if (ev.passed || q.completed_on) {
        const reachedDate = q.completed_on || ev.matchedDate || q.ends_on || q.starts_on;
        const firstCat = Array.isArray(q.categories) && q.categories.length > 0
          ? getCategoryConfig(q.categories[0])
          : null;
        reached.push({
          quota: q,
          title: q.title,
          startsOn: q.starts_on,
          reachedDate,
          durationText: formatGoalDuration(q.starts_on, reachedDate),
          detailText: q.match_text ? `${ev.summaryText} · ${q.match_text}` : ev.summaryText,
          badgeText: q.metric === "checklist"
            ? "Done"
            : `${formatNum(q.target_value, METRIC_META[q.metric]?.isFloat)} ${getMetricUnitForScope(q.metric, q.categories)}`.trim(),
          color: firstCat?.color || "#30d158",
        });
      }
    }
  }

  return reached.sort((a, b) => (b.reachedDate || "").localeCompare(a.reachedDate || ""));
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
  if (parseManualConfig(q)) {
    return [{ text: "Personal · Manual updates", kind: "cat" }];
  }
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
    chips.push({ text: q.metric === "max_weight_kg" ? q.match_text.trim() : `"${q.match_text.trim()}"`, kind: "match" });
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
    updatingManualId: null,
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
      isManual: false,
      title: "",
      cadence: "week",
      metric: "sessions",
      target_value: "2",
      manual_start: "",
      manual_unit: "kg",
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
    const manualCfg = parseManualConfig(q);
    gState.mode = "form";
    gState.editingId = q.id;
    gState.form = {
      isManual: Boolean(manualCfg),
      title: q.title,
      cadence: q.cadence,
      metric: q.metric,
      target_value: String(q.target_value),
      manual_start: manualCfg ? String(manualCfg.start) : "",
      manual_unit: manualCfg ? manualCfg.unit : "kg",
      manual_logs: manualCfg ? manualCfg.logs : [],
      categories: new Set(Array.isArray(q.categories) ? q.categories.map(normalizeCategoryKey) : []),
      subcategories: new Set(Array.isArray(q.subcategories) ? q.subcategories : []),
      tags: Array.isArray(q.required_tags) ? q.required_tags.join(", ") : "",
      match_text: manualCfg ? "" : (q.match_text || ""),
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
    const manualCfg = parseManualConfig(q);
    const curWin = getCurrentWindow(q.cadence, today);
    const inCurWin = q.cadence === "once" || isQuotaActiveInWindow(q, curWin.start, curWin.end);
    const ev = (manualCfg || q.cadence === "once")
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
    kicker.textContent = manualCfg
      ? `Personal · ${formatQuotaRange(q)}`
      : `${CADENCE_META[q.cadence]?.label || q.cadence} · ${formatQuotaRange(q)}`;
    titles.appendChild(kicker);

    const h3 = document.createElement("h3");
    h3.className = "lib-card-title";
    h3.textContent = q.title;
    titles.appendChild(h3);
    top.appendChild(titles);

    const statusBadge = document.createElement("span");
    statusBadge.className = `quota-badge ${ev.status}`;
    statusBadge.textContent = ev.status === "passed"
      ? (manualCfg ? "Reached" : "Passed")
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
    const winLabel = (manualCfg || q.cadence === "once") ? "" : `${curWin.label}: `;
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

    if (manualCfg || q.metric !== "checklist") {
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

    // Manual progress logs & inline update form
    if (manualCfg) {
      const sortedLogs = [...manualCfg.logs].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
      if (sortedLogs.length > 0) {
        const logStrip = document.createElement("div");
        logStrip.className = "goal-manual-logs";
        for (const lg of sortedLogs.slice(0, 4)) {
          const item = document.createElement("span");
          item.className = "goal-manual-pill";
          const unitSuf = manualCfg.unit ? ` ${manualCfg.unit}` : "";
          item.textContent = `${formatShortDate(lg.date)}: ${formatNum(lg.value, true)}${unitSuf}`;
          logStrip.appendChild(item);
        }
        card.appendChild(logStrip);
      }

      if (gState.updatingManualId === q.id) {
        const upForm = document.createElement("form");
        upForm.className = "goal-manual-form";

        const row = document.createElement("div");
        row.className = "two-col";
        const dIn = document.createElement("input");
        dIn.type = "date";
        dIn.className = "bare-input compact-input";
        dIn.required = true;
        dIn.value = today;

        const vIn = document.createElement("input");
        vIn.type = "number";
        vIn.className = "bare-input compact-input";
        vIn.step = "0.1";
        vIn.required = true;
        vIn.placeholder = manualCfg.unit ? `Value (${manualCfg.unit})` : "New value";
        vIn.value = String(ev.actual);

        row.appendChild(dIn);
        row.appendChild(vIn);
        upForm.appendChild(row);

        const btnRow = document.createElement("div");
        btnRow.className = "lib-card-actions";
        const svBtn = document.createElement("button");
        svBtn.type = "submit";
        svBtn.className = "mini-action-btn primary";
        svBtn.textContent = "Save update";
        const cnBtn = document.createElement("button");
        cnBtn.type = "button";
        cnBtn.className = "mini-action-btn";
        cnBtn.textContent = "Cancel";
        cnBtn.addEventListener("click", () => {
          gState.updatingManualId = null;
          renderList();
        });
        btnRow.appendChild(svBtn);
        btnRow.appendChild(cnBtn);
        upForm.appendChild(btnRow);

        upForm.addEventListener("submit", async (e) => {
          e.preventDefault();
          const newDate = dIn.value;
          const newVal = Number(vIn.value);
          if (!newDate || Number.isNaN(newVal)) return;

          const nextLogs = [...manualCfg.logs, { date: newDate, value: newVal }];
          const isDecreasing = Number(q.target_value) < Number(manualCfg.start);
          const reached = isDecreasing
            ? newVal <= Number(q.target_value)
            : newVal >= Number(q.target_value);

          svBtn.disabled = true;
          try {
            const updatePayload = {
              match_text: serializeManualConfig({
                unit: manualCfg.unit,
                start: manualCfg.start,
                logs: nextLogs,
              }),
            };
            if (reached && !q.completed_on) {
              updatePayload.completed_on = newDate;
            }
            const { error } = await sb.from("quotas").update(updatePayload).eq("id", q.id);
            if (error) {
              showToast(error.message, "error");
              return;
            }
            gState.updatingManualId = null;
            await onDataChanged();
            showToast(reached ? "Goal reached! Added to Achievements" : "Progress updated", "success");
          } finally {
            svBtn.disabled = false;
          }
        });

        card.appendChild(upForm);
      }
    }

    if (!manualCfg && q.cadence === "day") {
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

    if (!manualCfg && q.cadence === "week") {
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

    const actions = document.createElement("div");
    actions.className = "lib-card-actions";

    if (manualCfg) {
      if (!q.completed_on) {
        const logUpBtn = document.createElement("button");
        logUpBtn.type = "button";
        logUpBtn.className = "mini-action-btn primary";
        logUpBtn.textContent = gState.updatingManualId === q.id ? "Close" : "+ Log update";
        logUpBtn.addEventListener("click", () => {
          gState.updatingManualId = gState.updatingManualId === q.id ? null : q.id;
          renderList();
        });
        actions.appendChild(logUpBtn);
      } else {
        const reopenBtn = document.createElement("button");
        reopenBtn.type = "button";
        reopenBtn.className = "mini-action-btn";
        reopenBtn.textContent = "Reopen";
        reopenBtn.addEventListener("click", async () => {
          const { error } = await sb.from("quotas").update({ completed_on: null }).eq("id", q.id);
          if (error) { showToast(error.message, "error"); return; }
          await onDataChanged();
          showToast("Goal reopened", "success");
        });
        actions.appendChild(reopenBtn);
      }
    } else if (q.metric === "checklist") {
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
    if (!manualCfg && q.cadence !== "once" && !isEnded && q.metric !== "checklist") {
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
        ? "Create auto-tracked goals (20 books, 100 kg Flat Barbell Press, 2× sport/week) or personal goals with manual updates (80 kg weight)."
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

    // Goal type switcher (Auto from logs vs Personal manual updates)
    if (!isEdit) {
      const typeSeg = document.createElement("div");
      typeSeg.className = "segmented st-mode-seg";
      for (const [isMan, label] of [[false, "Auto (from logs)"], [true, "Personal (manual)"]]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn" + (f.isManual === isMan ? " active" : "");
        b.textContent = label;
        b.addEventListener("click", () => {
          f.isManual = isMan;
          if (isMan) {
            f.cadence = "once";
            f.target_value = f.target_value || "80";
          }
          renderForm();
        });
        typeSeg.appendChild(b);
      }
      root.appendChild(typeSeg);
    }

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
    tIn.placeholder = f.isManual
      ? "e.g. Reach 80 kg body weight"
      : "e.g. Read 20 books, Bench 100 kg, Sport 2×/week";
    tIn.value = f.title;
    tIn.addEventListener("input", () => { f.title = tIn.value; });
    tWrap.appendChild(tIn);
    mainCard.appendChild(tWrap);

    if (f.isManual) {
      const numRow = document.createElement("div");
      numRow.className = "two-col";

      const stWrap = document.createElement("div");
      stWrap.className = "field-stack";
      stWrap.innerHTML = `<label class="field-label" for="q-man-start">Starting value</label>`;
      const stIn = document.createElement("input");
      stIn.id = "q-man-start";
      stIn.type = "number";
      stIn.step = "0.1";
      stIn.className = "bare-input";
      stIn.required = true;
      stIn.placeholder = "e.g. 88";
      stIn.value = f.manual_start;
      stIn.addEventListener("input", () => { f.manual_start = stIn.value; });
      stWrap.appendChild(stIn);

      const tgWrap = document.createElement("div");
      tgWrap.className = "field-stack";
      tgWrap.innerHTML = `<label class="field-label" for="q-man-target">Target value</label>`;
      const tgIn = document.createElement("input");
      tgIn.id = "q-man-target";
      tgIn.type = "number";
      tgIn.step = "0.1";
      tgIn.className = "bare-input";
      tgIn.required = true;
      tgIn.placeholder = "e.g. 80";
      tgIn.value = f.target_value;
      tgIn.addEventListener("input", () => { f.target_value = tgIn.value; });
      tgWrap.appendChild(tgIn);

      numRow.appendChild(stWrap);
      numRow.appendChild(tgWrap);
      mainCard.appendChild(numRow);

      const uWrap = document.createElement("div");
      uWrap.className = "field-stack";
      uWrap.innerHTML = `<label class="field-label" for="q-man-unit">Unit (optional)</label>`;
      const uIn = document.createElement("input");
      uIn.id = "q-man-unit";
      uIn.type = "text";
      uIn.className = "bare-input";
      uIn.placeholder = "e.g. kg, %, PLN";
      uIn.value = f.manual_unit;
      uIn.addEventListener("input", () => { f.manual_unit = uIn.value; });
      uWrap.appendChild(uIn);
      mainCard.appendChild(uWrap);

      const mHint = document.createElement("p");
      mHint.className = "field-hint";
      mHint.textContent = "Log periodic updates directly on the goal card. Works for both increasing and decreasing targets.";
      mainCard.appendChild(mHint);

      form.appendChild(mainCard);
    } else {
      // Categories FIRST so metric list filters cleanly to matching categories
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
          const allowed = getAllowedMetricsForCategories(f.categories, f.cadence);
          if (!allowed.includes(f.metric)) {
            f.metric = allowed[0];
            if (!isEdit) f.target_value = String(METRIC_META[f.metric].defaultTarget);
          }
          renderForm();
        });
        cPills.appendChild(b);
      }
      cWrap.appendChild(cLbl);
      cWrap.appendChild(cPills);
      mainCard.appendChild(cWrap);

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
          const allowed = getAllowedMetricsForCategories(f.categories, f.cadence);
          if (!allowed.includes(f.metric)) {
            f.metric = allowed[0];
            if (!isEdit) f.target_value = String(METRIC_META[f.metric].defaultTarget);
          }
          renderForm();
        });
        cadPills.appendChild(b);
      }
      cadWrap.appendChild(cadLbl);
      cadWrap.appendChild(cadPills);
      mainCard.appendChild(cadWrap);

      const allowedMetrics = getAllowedMetricsForCategories(f.categories, f.cadence);
      if (!allowedMetrics.includes(f.metric)) {
        f.metric = allowedMetrics[0];
      }

      const metRow = document.createElement("div");
      metRow.className = f.metric === "checklist" ? "field-stack" : "two-col";

      const mWrap = document.createElement("div");
      mWrap.className = "field-stack";
      mWrap.innerHTML = `<label class="field-label" for="q-metric">Metric</label>`;
      const mSel = document.createElement("select");
      mSel.id = "q-metric";
      mSel.className = "bare-select";
      for (const mk of allowedMetrics) {
        const o = document.createElement("option");
        o.value = mk;
        o.textContent = getMetricLabelForScope(mk, f.categories);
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

      // Filters card (subcategories, gym exercise picker, tags, keyword)
      const scopeCard = document.createElement("div");
      scopeCard.className = "surface-card form-surface";

      // Gym specific exercise selector when tracking max_weight_kg
      if (f.metric === "max_weight_kg" && (f.categories.size === 0 || f.categories.has("gym"))) {
        const exWrap = document.createElement("div");
        exWrap.className = "field-stack";
        exWrap.innerHTML = `<label class="field-label" for="q-gym-ex">Target exercise (reads "Max" sets from Gym logs)</label>`;
        const exSel = document.createElement("select");
        exSel.id = "q-gym-ex";
        exSel.className = "bare-select";

        const anyOpt = document.createElement("option");
        anyOpt.value = "";
        anyOpt.textContent = "— Any exercise / overall top weight —";
        exSel.appendChild(anyOpt);

        for (const [grp, names] of Object.entries(GYM_EXERCISES)) {
          const og = document.createElement("optgroup");
          og.label = grp;
          for (const n of names) {
            const o = document.createElement("option");
            o.value = n;
            o.textContent = n;
            if (f.match_text === n) o.selected = true;
            og.appendChild(o);
          }
          exSel.appendChild(og);
        }
        exSel.addEventListener("change", () => {
          f.match_text = exSel.value;
        });
        exWrap.appendChild(exSel);
        scopeCard.appendChild(exWrap);
      }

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

      if (f.metric !== "max_weight_kg") {
        const mtWrap = document.createElement("div");
        mtWrap.className = "field-stack";
        mtWrap.innerHTML = `<label class="field-label" for="q-match">Keyword match (optional)</label>`;
        const mtIn = document.createElement("input");
        mtIn.id = "q-match";
        mtIn.type = "text";
        mtIn.className = "bare-input";
        mtIn.placeholder = "e.g. Babia Góra, Russian";
        mtIn.value = f.match_text;
        mtIn.addEventListener("input", () => { f.match_text = mtIn.value; });
        mtWrap.appendChild(mtIn);
        scopeCard.appendChild(mtWrap);
      }

      form.appendChild(scopeCard);
    }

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
    indefText.innerHTML = `<span>Indefinitely</span><span class="toggle-check-sub">No end date — you can end it anytime</span>`;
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
      delBtn.textContent = "Delete this goal";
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

      let payload;
      if (f.isManual) {
        const startNum = Number(f.manual_start);
        const targetNum = Number(f.target_value);
        if (Number.isNaN(startNum) || Number.isNaN(targetNum)) {
          showToast("Enter valid starting and target values", "error");
          return;
        }
        const existingLogs = isEdit && Array.isArray(f.manual_logs) && f.manual_logs.length > 0
          ? f.manual_logs
          : [{ date: f.starts_on, value: startNum }];
        payload = {
          title,
          cadence: "once",
          metric: "checklist",
          target_value: targetNum,
          categories: [],
          subcategories: [],
          required_tags: [],
          match_text: serializeManualConfig({
            unit: f.manual_unit,
            start: startNum,
            logs: existingLogs,
          }),
          starts_on: f.starts_on,
          ends_on: endsOn,
        };
      } else {
        if (f.metric === "checklist" && f.cadence !== "once") {
          showToast("Checklist is only available for One-off goals", "error");
          return;
        }
        payload = {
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
      }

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