import {
  CATEGORIES,
  normalizeCategoryKey,
  getEffectiveSubcategory,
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
import {
  TRIP_EXPENSE_KEYS,
  computeTripStats,
  formatDuration,
  formatPLN,
  getMuseumEntryPrice,
  getTripDays,
} from "./library.js";
import { getReachedGoals } from "./goals.js";

const HABIT_CAT_KEYS = Object.keys(CATEGORIES).filter((k) => k !== "achievement");
const LIST_PAGE_STEP = 30;
const WORST_RATING_MAX = 4;

// --- Pure date & formatting helpers ---
function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function shiftMonthAnchor(dateKey, deltaMonths) {
  const [y, m] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return dt.toISOString().slice(0, 10);
}

function shiftYearAnchor(dateKey, deltaYears) {
  const y = Number(dateKey.slice(0, 4)) + deltaYears;
  return `${y}-01-01`;
}

function daysInMonthUTC(year, monthIndex) {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function formatNiceDate(dateKey) {
  if (!dateKey) return "";
  return parseDateKey(dateKey).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatBucketTooltipTitle(bucketKey, mode) {
  if (!bucketKey) return "";
  if (mode === "week" || mode === "month") {
    return parseDateKey(bucketKey).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }
  if (mode === "year" || mode === "all_months") {
    const [y, m] = bucketKey.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  }
  return bucketKey;
}

function inBounds(dateKey, bounds) {
  if (!dateKey) return false;
  if (bounds.start && dateKey < bounds.start) return false;
  if (bounds.end && dateKey > bounds.end) return false;
  return true;
}

function tripOverlapsBounds(trip, bounds) {
  if (!trip?.start_date || !trip?.end_date) return false;
  if (bounds.end && trip.start_date > bounds.end) return false;
  if (bounds.start && trip.end_date < bounds.start) return false;
  return true;
}

function clipTripRange(trip, bounds) {
  if (!trip?.start_date || !trip?.end_date) return null;
  const from = bounds.start && trip.start_date < bounds.start ? bounds.start : trip.start_date;
  const to = bounds.end && trip.end_date > bounds.end ? bounds.end : trip.end_date;
  if (to < from) return null;
  return { from, to };
}

function countSpanDays(fromKey, toKey) {
  const [y1, m1, d1] = fromKey.split("-").map(Number);
  const [y2, m2, d2] = toKey.split("-").map(Number);
  return Math.max(0, Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000) + 1);
}

function getPeriodBounds(mode, anchor, allHabitEntries, allTrips) {
  if (mode === "week") {
    const info = getISOWeekInfo(anchor);
    return {
      mode,
      start: info.weekStart,
      end: info.weekEnd,
      label: `Week ${info.isoWeek} · ${info.isoYear}`,
      sub: `${formatShortDate(info.weekStart)} – ${formatShortDate(info.weekEnd)}`,
    };
  }
  if (mode === "month") {
    const [y, m] = anchor.split("-").map(Number);
    const totalDays = daysInMonthUTC(y, m - 1);
    const start = formatDateKey(y, m - 1, 1);
    const end = formatDateKey(y, m - 1, totalDays);
    const label = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    return { mode, start, end, label, sub: `${totalDays} days` };
  }
  if (mode === "year") {
    const y = Number(anchor.slice(0, 4));
    return {
      mode,
      start: `${y}-01-01`,
      end: `${y}-12-31`,
      label: String(y),
      sub: "Jan 1 – Dec 31",
    };
  }

  const dates = [];
  for (const e of allHabitEntries) if (e.entry_date) dates.push(e.entry_date);
  for (const t of allTrips) {
    if (t.start_date) dates.push(t.start_date);
    if (t.end_date) dates.push(t.end_date);
  }
  dates.sort();
  return {
    mode: "all",
    start: null,
    end: null,
    label: "All time",
    sub: dates.length > 0
      ? `${formatShortDate(dates[0])} – ${formatShortDate(dates[dates.length - 1])}`
      : "No logs yet",
  };
}

function getGymEntryTopWeight(entry) {
  const d = entry.details || {};
  let best = 0;
  let bestName = "";

  if (Array.isArray(d.exercises) && d.exercises.length > 0) {
    for (const ex of d.exercises) {
      if (Array.isArray(ex.sets)) {
        for (const s of ex.sets) {
          const w = Number(s.weight_kg) || 0;
          if (w > best) {
            best = w;
            bestName = ex.name || "";
          }
        }
      } else {
        const w = Number(ex.weight_kg) || 0;
        if (w > best) {
          best = w;
          bestName = ex.name || "";
        }
      }
    }
  }

  const legacy = Number(d.top_weight_kg) || 0;
  if (legacy > best) {
    best = legacy;
    bestName = "";
  }
  return { weight: best, exerciseName: bestName };
}

function getNumericRating(entry) {
  if (normalizeCategoryKey(entry.category) === "achievement") return null;
  const raw = entry.rating ?? entry.details?.rating;
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (Number.isNaN(n) || n < 1 || n > 10) return null;
  return n;
}

function computeRatingStats(entries) {
  const counts = new Array(10).fill(0);
  const values = [];

  for (const e of entries) {
    const r = getNumericRating(e);
    if (r === null) continue;
    values.push(r);
    const bucket = Math.min(10, Math.max(1, Math.round(r)));
    counts[bucket - 1] += 1;
  }

  if (values.length === 0) {
    return { count: 0, mean: null, median: null, modeText: "—", counts };
  }

  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((s, v) => s + v, 0);
  const mean = sum / values.length;
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;

  const maxCount = Math.max(...counts);
  const modes = [];
  for (let i = 0; i < 10; i++) {
    if (counts[i] === maxCount) modes.push(i + 1);
  }
  const modeText = modes.length <= 3 ? modes.join(", ") : "—";

  return { count: values.length, mean, median, modeText, counts };
}

function formatPace(totalMin, totalKm) {
  if (!(totalMin > 0) || !(totalKm > 0)) return "—";
  const secPerKm = Math.round((totalMin / totalKm) * 60);
  const min = Math.floor(secPerKm / 60);
  const sec = secPerKm % 60;
  return `${min}:${String(sec).padStart(2, "0")}/km`;
}

function formatNumCompact(n) {
  const num = Number(n) || 0;
  return Number.isInteger(num) ? String(num) : num.toFixed(1).replace(/\.0$/, "");
}

function getDisplayNameMapAdd(map, rawName) {
  const clean = String(rawName || "").trim();
  if (!clean) return null;
  const key = clean.toLowerCase();
  if (!map.has(key)) {
    map.set(key, { name: clean, trips: 0, museums: 0, hikes: 0, count: 0 });
  }
  return map.get(key);
}

function collectTravelPlaces(trips, entries, materialsMap, { avoidTripDuplicateHikes = true } = {}) {
  const countriesMap = new Map();
  const citiesMap = new Map();
  const tripCountriesById = new Map();

  for (const trip of trips) {
    const tripCountryKeys = new Set();
    for (const c of (Array.isArray(trip.countries) ? trip.countries : [])) {
      const rec = getDisplayNameMapAdd(countriesMap, c);
      if (rec && !tripCountryKeys.has(rec.name.toLowerCase())) {
        tripCountryKeys.add(rec.name.toLowerCase());
        rec.trips += 1;
        rec.count += 1;
      }
    }
    tripCountriesById.set(trip.id, tripCountryKeys);

    const tripCityKeys = new Set();
    for (const ci of (Array.isArray(trip.cities) ? trip.cities : [])) {
      const rec = getDisplayNameMapAdd(citiesMap, ci);
      if (rec && !tripCityKeys.has(rec.name.toLowerCase())) {
        tripCityKeys.add(rec.name.toLowerCase());
        rec.trips += 1;
        rec.count += 1;
      }
    }
  }

  for (const e of entries) {
    const cat = normalizeCategoryKey(e.category);
    const mat = e.material_id ? materialsMap.get(e.material_id) : null;
    if (cat === "travel" && e.subcategory === "museum") {
      const country = e.details?.country || mat?.meta?.country || "";
      const city = e.details?.city || mat?.meta?.city || "";
      const linked = Boolean(e.trip_id && tripCountriesById.has(e.trip_id));

      if (country) {
        const rec = getDisplayNameMapAdd(countriesMap, country);
        if (rec) {
          rec.museums += 1;
          if (!linked || !tripCountriesById.get(e.trip_id).has(rec.name.toLowerCase())) {
            rec.count += 1;
          }
        }
      }
      if (city) {
        const rec = getDisplayNameMapAdd(citiesMap, city);
        if (rec) {
          rec.museums += 1;
          if (!linked) rec.count += 1;
        }
      }
    } else if (cat === "hiking") {
      const country = e.details?.country || "";
      const linked = Boolean(e.trip_id && tripCountriesById.has(e.trip_id));
      if (country) {
        const rec = getDisplayNameMapAdd(countriesMap, country);
        if (rec) {
          rec.hikes += 1;
          if (!avoidTripDuplicateHikes || !linked || !tripCountriesById.get(e.trip_id).has(rec.name.toLowerCase())) {
            rec.count += 1;
          }
        }
      }
    }
  }

  const countries = Array.from(countriesMap.values()).sort(
    (a, b) => b.count - a.count || b.trips - a.trips || a.name.localeCompare(b.name)
  );
  const cities = Array.from(citiesMap.values()).sort(
    (a, b) => b.count - a.count || b.trips - a.trips || a.name.localeCompare(b.name)
  );

  return { countries, cities };
}

function getUniqueTripDays(trips, bounds) {
  const daysSet = new Set();
  for (const trip of trips) {
    const clipped = clipTripRange(trip, bounds);
    if (!clipped) continue;
    const span = countSpanDays(clipped.from, clipped.to);
    if (span > 730) continue;
    for (let i = 0; i < span; i++) {
      daysSet.add(shiftDateKey(clipped.from, i));
    }
  }
  return daysSet;
}

function groupEntriesByTitle(entries, category, materialsMap) {
  const map = new Map();

  for (const e of entries) {
    const d = e.details || {};
    const mat = e.material_id ? materialsMap.get(e.material_id) : null;
    let key;
    let title;

    if (mat) {
      key = `mat:${mat.id}`;
      title = mat.title;
    } else {
      const rawTitle = (d.title || "").trim();
      key = rawTitle ? `man:${rawTitle.toLowerCase()}` : `entry:${e.id}`;
      title = rawTitle || getCategoryConfig(category).label;
    }

    if (!map.has(key)) {
      map.set(key, { key, category, title, mat, logs: [] });
    }
    map.get(key).logs.push(e);
  }

  const groups = [];
  for (const g of map.values()) {
    g.logs.sort(
      (a, b) => (b.entry_date || "").localeCompare(a.entry_date || "")
        || (b.created_at || "").localeCompare(a.created_at || "")
    );
    const latestLog = g.logs[0];

    let latestRating = null;
    for (const lg of g.logs) {
      const r = getNumericRating(lg);
      if (r !== null) {
        latestRating = r;
        break;
      }
    }

    const totalMin = g.logs.reduce((s, lg) => s + (Number(lg.details?.duration_min) || 0), 0);
    const totalPages = g.logs.reduce((s, lg) => s + (Number(lg.details?.pages) || 0), 0);
    const bookLengthPages = Number(g.mat?.meta?.total_pages) || totalPages;
    const totalPrice = category === "travel"
      ? Math.round(g.logs.reduce((s, lg) => s + getMuseumEntryPrice(lg, materialsMap), 0) * 100) / 100
      : 0;

    const singleDuration = g.mat?.meta?.duration_min
      ? Number(g.mat.meta.duration_min)
      : Math.max(0, ...g.logs.map((lg) => Number(lg.details?.duration_min) || 0));

    const sources = Array.from(new Set(
      g.logs.map((lg) => {
        const m = lg.material_id ? materialsMap.get(lg.material_id) : null;
        return category === "books" ? (m?.meta?.source || lg.source) : lg.source;
      }).filter(Boolean)
    ));

    const subcats = Array.from(new Set(g.logs.map((lg) => lg.subcategory).filter(Boolean)));
    const isSeries = subcats.includes("series");
    const durationSortVal = isSeries ? totalMin : singleDuration;

    groups.push({
      ...g,
      latestDate: latestLog.entry_date || "",
      latestCreatedAt: latestLog.created_at || "",
      latestRating,
      count: g.logs.length,
      totalMin,
      singleDuration,
      durationSortVal,
      totalPages,
      bookLengthPages,
      totalPrice,
      finished: g.mat?.status === "completed" || g.logs.some((lg) => lg.details?.finished_book === true),
      releaseYear: Number(g.mat?.meta?.release_year) || null,
      sources,
      tags: Array.isArray(g.mat?.tags) ? g.mat.tags : [],
      subcats,
      isSeries,
      creator: g.mat?.creator || "",
      city: g.mat?.meta?.city || latestLog.details?.city || "",
      country: g.mat?.meta?.country || latestLog.details?.country || "",
    });
  }

  return groups;
}

// --- Records & Highlights builder ---
function pickExtreme(items, getVal, direction = "max") {
  const valid = [];
  for (const it of items) {
    const v = getVal(it);
    if (typeof v === "number" && !Number.isNaN(v) && v > 0) {
      valid.push({ item: it, val: v });
    }
  }
  if (valid.length === 0) return null;

  const target = direction === "max"
    ? Math.max(...valid.map((x) => x.val))
    : Math.min(...valid.map((x) => x.val));
  const tied = valid.filter((x) => Math.abs(x.val - target) < 1e-9).map((x) => x.item);
  return { value: target, items: tied };
}

function buildRatingPair({ items, getRating, getTitle, getSub, getDate, keyPrefix, bestLabel, worstLabel }) {
  const out = [];
  const rated = items.filter((it) => {
    const r = getRating(it);
    return r !== null && r !== undefined;
  });
  if (rated.length === 0) return out;

  const maxPick = pickExtreme(rated, getRating, "max");
  const minPick = pickExtreme(rated, getRating, "min");

  if (maxPick && (maxPick.value >= 5 || (minPick && maxPick.value > minPick.value))) {
    const sorted = [...maxPick.items].sort((a, b) => (getDate(b) || "").localeCompare(getDate(a) || ""));
    out.push({
      key: `${keyPrefix}:best`,
      label: bestLabel,
      valueText: `★ ${formatRating(maxPick.value)}`,
      kind: "rating",
      items: sorted.map((it) => ({
        title: getTitle(it),
        sub: getSub ? getSub(it) : "",
        date: getDate(it),
      })),
    });
  }

  if (minPick && minPick.value <= WORST_RATING_MAX) {
    const sorted = [...minPick.items].sort((a, b) => (getDate(b) || "").localeCompare(getDate(a) || ""));
    out.push({
      key: `${keyPrefix}:worst`,
      label: worstLabel,
      valueText: `★ ${formatRating(minPick.value)}`,
      kind: "worst",
      items: sorted.map((it) => ({
        title: getTitle(it),
        sub: getSub ? getSub(it) : "",
        date: getDate(it),
      })),
    });
  }

  return out;
}

function buildCategoryRecords(habitEntries, trips, materialsMap, allHabitEntriesForTrips) {
  const groups = [];
  const byCat = new Map();
  for (const e of habitEntries) {
    const ck = normalizeCategoryKey(e.category);
    if (!byCat.has(ck)) byCat.set(ck, []);
    byCat.get(ck).push(e);
  }

  const pushGroup = (cat, items) => {
    if (items.length > 0) {
      groups.push({ cat, label: CATEGORIES[cat].label, color: CATEGORIES[cat].color, items });
    }
  };

  // --- Film ---
  const filmEntries = byCat.get("film") || [];
  if (filmEntries.length > 0) {
    const items = [];
    const filmGroups = groupEntriesByTitle(filmEntries, "film", materialsMap);
    const movies = filmGroups.filter((g) => g.subcats.includes("movie"));
    const shorts = filmGroups.filter((g) => g.subcats.includes("short_film"));
    const nonSeries = filmGroups.filter((g) => !g.isSeries);
    const series = filmGroups.filter((g) => g.isSeries);

    const longestMovie = pickExtreme(movies, (g) => g.singleDuration, "max");
    if (longestMovie) {
      items.push({
        key: "film:longest_movie",
        label: "Longest movie",
        valueText: formatDuration(longestMovie.value),
        kind: "default",
        items: longestMovie.items
          .sort((a, b) => b.latestDate.localeCompare(a.latestDate))
          .map((g) => ({ title: g.title, sub: g.creator, date: g.latestDate })),
      });
    }

    const longestShort = pickExtreme(shorts, (g) => g.singleDuration, "max");
    if (longestShort) {
      items.push({
        key: "film:longest_short",
        label: "Longest short film",
        valueText: formatDuration(longestShort.value),
        kind: "default",
        items: longestShort.items
          .sort((a, b) => b.latestDate.localeCompare(a.latestDate))
          .map((g) => ({ title: g.title, sub: g.creator, date: g.latestDate })),
      });
    }

    items.push(...buildRatingPair({
      items: nonSeries,
      getRating: (g) => g.latestRating,
      getTitle: (g) => g.title,
      getSub: (g) => g.creator,
      getDate: (g) => g.latestDate,
      keyPrefix: "film:non_series",
      bestLabel: "Best film",
      worstLabel: "Worst film",
    }));

    const rewatched = nonSeries.filter((g) => g.count > 1);
    const mostWatched = pickExtreme(rewatched, (g) => g.count, "max");
    if (mostWatched) {
      items.push({
        key: "film:most_watched",
        label: "Most watched film",
        valueText: `${mostWatched.value}×`,
        kind: "default",
        items: mostWatched.items
          .sort((a, b) => b.latestDate.localeCompare(a.latestDate))
          .map((g) => ({ title: g.title, sub: "", date: g.latestDate })),
      });
    }

    items.push(...buildRatingPair({
      items: series,
      getRating: (g) => g.latestRating,
      getTitle: (g) => g.title,
      getSub: (g) => g.creator,
      getDate: (g) => g.latestDate,
      keyPrefix: "film:series",
      bestLabel: "Best series",
      worstLabel: "Worst series",
    }));

    pushGroup("film", items);
  }

  // --- Books ---
  const bookEntries = byCat.get("books") || [];
  if (bookEntries.length > 0) {
    const items = [];
    const bookGroups = groupEntriesByTitle(bookEntries, "books", materialsMap);
    const regularBooks = bookGroups.filter((g) => g.subcats.includes("book"));

    const longestBook = pickExtreme(regularBooks, (g) => g.bookLengthPages, "max");
    if (longestBook) {
      items.push({
        key: "books:longest",
        label: "Longest book",
        valueText: `${Math.round(longestBook.value)} pages`,
        kind: "default",
        items: longestBook.items
          .sort((a, b) => b.latestDate.localeCompare(a.latestDate))
          .map((g) => ({ title: g.title, sub: g.creator, date: g.latestDate })),
      });
    }

    items.push(...buildRatingPair({
      items: bookGroups,
      getRating: (g) => g.latestRating,
      getTitle: (g) => g.title,
      getSub: (g) => g.creator,
      getDate: (g) => g.latestDate,
      keyPrefix: "books:rating",
      bestLabel: "Best book",
      worstLabel: "Worst book",
    }));

    pushGroup("books", items);
  }

  // --- Gym ---
  const gymEntries = byCat.get("gym") || [];
  if (gymEntries.length > 0) {
    const items = [];
    const maxWeight = pickExtreme(gymEntries, (e) => getGymEntryTopWeight(e).weight, "max");
    if (maxWeight) {
      items.push({
        key: "gym:heaviest",
        label: "Heaviest lift",
        valueText: `${formatNumCompact(maxWeight.value)} kg`,
        kind: "default",
        items: maxWeight.items
          .sort((a, b) => b.entry_date.localeCompare(a.entry_date))
          .map((e) => {
            const d = e.details || {};
            const info = getGymEntryTopWeight(e);
            const title = info.exerciseName
              || (Array.isArray(d.muscles) && d.muscles.length > 0 ? d.muscles.join(", ") : "Gym workout");
            return {
              title,
              sub: d.duration_min ? formatDuration(d.duration_min) : "",
              date: e.entry_date,
            };
          }),
      });
    }
    pushGroup("gym", items);
  }

  // --- Running ---
  const runEntries = byCat.get("running") || [];
  if (runEntries.length > 0) {
    const items = [];
    const longestRun = pickExtreme(runEntries, (e) => Number(e.details?.distance_km), "max");
    if (longestRun) {
      const sorted = longestRun.items.sort((a, b) => b.entry_date.localeCompare(a.entry_date));
      const distinctDurs = new Set(sorted.map((e) => Number(e.details?.duration_min) || 0));
      const sharedDur = distinctDurs.size === 1 ? Array.from(distinctDurs)[0] : 0;
      const valueText = sharedDur > 0
        ? `${formatNumCompact(longestRun.value)} km · ${formatDuration(sharedDur)}`
        : `${formatNumCompact(longestRun.value)} km`;

      items.push({
        key: "running:longest",
        label: "Longest run",
        valueText,
        kind: "default",
        items: sorted.map((e) => {
          const d = e.details || {};
          const dur = Number(d.duration_min) || 0;
          const dist = Number(d.distance_km) || 0;
          const pace = dur > 0 && dist > 0 ? formatPace(dur, dist) : "";
          const title = sharedDur > 0 ? "Run" : dur > 0 ? `${formatDuration(dur)} run` : "Run";
          return {
            title,
            sub: pace && pace !== "—" ? `Pace ${pace}` : "",
            date: e.entry_date,
          };
        }),
      });
    }
    pushGroup("running", items);
  }

  // --- Hiking ---
  const hikeEntries = byCat.get("hiking") || [];
  if (hikeEntries.length > 0) {
    const items = [];
    const longestDist = pickExtreme(hikeEntries, (e) => Number(e.details?.distance_km), "max");
    if (longestDist) {
      const sorted = longestDist.items.sort((a, b) => b.entry_date.localeCompare(a.entry_date));
      const distinctDurs = new Set(sorted.map((e) => Number(e.details?.duration_min) || 0));
      const sharedDur = distinctDurs.size === 1 ? Array.from(distinctDurs)[0] : 0;
      const valueText = sharedDur > 0
        ? `${formatNumCompact(longestDist.value)} km · ${formatDuration(sharedDur)}`
        : `${formatNumCompact(longestDist.value)} km`;

      items.push({
        key: "hiking:longest_km",
        label: "Longest hike",
        valueText,
        kind: "default",
        items: sorted.map((e) => {
          const d = e.details || {};
          const dur = Number(d.duration_min) || 0;
          const subBits = [];
          if (d.country) subBits.push(d.country);
          if (sharedDur === 0 && dur > 0) subBits.push(formatDuration(dur));
          return {
            title: (d.summit || "").trim() || "Hike",
            sub: subBits.join(" · "),
            date: e.entry_date,
          };
        }),
      });
    }
    pushGroup("hiking", items);
  }

  // --- Other Sports ---
  const otherEntries = byCat.get("other_sports") || [];
  if (otherEntries.length > 0) {
    const items = [];
    const swims = otherEntries.filter((e) => getEffectiveSubcategory(e) === "swimming");
    const longestSwim = pickExtreme(swims, (e) => Number(e.details?.distance_m), "max");
    if (longestSwim) {
      items.push({
        key: "other_sports:longest_swim",
        label: "Longest swim",
        valueText: `${Math.round(longestSwim.value)} m`,
        kind: "default",
        items: longestSwim.items
          .sort((a, b) => b.entry_date.localeCompare(a.entry_date))
          .map((e) => ({
            title: e.details?.stroke || "Swimming",
            sub: e.details?.duration_min ? formatDuration(e.details.duration_min) : "",
            date: e.entry_date,
          })),
      });
    }
    const longestOtherKm = pickExtreme(otherEntries, (e) => Number(e.details?.distance_km), "max");
    if (longestOtherKm) {
      items.push({
        key: "other_sports:longest_km",
        label: "Longest distance",
        valueText: `${formatNumCompact(longestOtherKm.value)} km`,
        kind: "default",
        items: longestOtherKm.items
          .sort((a, b) => b.entry_date.localeCompare(a.entry_date))
          .map((e) => ({
            title: e.details?.sport_name || getSubcategoryLabel("other_sports", getEffectiveSubcategory(e)),
            sub: e.details?.duration_min ? formatDuration(e.details.duration_min) : "",
            date: e.entry_date,
          })),
      });
    }
    pushGroup("other_sports", items);
  }

  // --- Projects ---
  const projEntries = byCat.get("projects") || [];
  if (projEntries.length > 0) {
    const items = [];
    const byProject = new Map();
    for (const e of projEntries) {
      if (!e.material_id) continue;
      if (!byProject.has(e.material_id)) {
        const mat = materialsMap.get(e.material_id);
        byProject.set(e.material_id, {
          title: mat?.title || "Project",
          sub: mat?.meta?.environment || "",
          totalMin: 0,
          sessions: 0,
          latestDate: e.entry_date,
        });
      }
      const rec = byProject.get(e.material_id);
      rec.totalMin += Number(e.details?.duration_min) || 0;
      rec.sessions += 1;
      if (e.entry_date > rec.latestDate) rec.latestDate = e.entry_date;
    }
    const mostTimeProj = pickExtreme(Array.from(byProject.values()), (p) => p.totalMin, "max");
    if (mostTimeProj) {
      items.push({
        key: "projects:most_time",
        label: "Most time invested",
        valueText: formatDuration(mostTimeProj.value),
        kind: "default",
        items: mostTimeProj.items
          .sort((a, b) => b.latestDate.localeCompare(a.latestDate))
          .map((p) => ({
            title: p.title,
            sub: [p.sub, `${p.sessions} ${p.sessions === 1 ? "session" : "sessions"}`].filter(Boolean).join(" · "),
            date: p.latestDate,
          })),
      });
    }
    pushGroup("projects", items);
  }

  // --- Travel ---
  const travelEntries = byCat.get("travel") || [];
  const museumEntries = travelEntries.filter((e) => e.subcategory === "museum");
  if (trips.length > 0 || museumEntries.length > 0) {
    const items = [];
    const materialsArr = Array.from(materialsMap.values());
    const tripRows = trips.map((t) => ({
      trip: t,
      stats: computeTripStats(t, { materials: materialsArr, entries: allHabitEntriesForTrips }),
      days: getTripDays(t),
    }));

    const longestTrip = pickExtreme(tripRows, (r) => r.days, "max");
    if (longestTrip) {
      items.push({
        key: "travel:longest_trip",
        label: "Longest trip",
        valueText: `${longestTrip.value} ${longestTrip.value === 1 ? "day" : "days"}`,
        kind: "default",
        items: longestTrip.items
          .sort((a, b) => b.trip.start_date.localeCompare(a.trip.start_date))
          .map((r) => ({
            title: r.trip.title,
            sub: (r.stats.countries || []).join(", "),
            date: r.trip.start_date,
          })),
      });
    }

    const pricedTrips = tripRows.filter((r) => r.stats.totalPLN > 0);
    const priciestTrip = pickExtreme(pricedTrips, (r) => r.stats.totalPLN, "max");
    if (priciestTrip) {
      items.push({
        key: "travel:most_expensive_trip",
        label: "Most expensive trip",
        valueText: formatPLN(priciestTrip.value),
        kind: "default",
        items: priciestTrip.items
          .sort((a, b) => b.trip.start_date.localeCompare(a.trip.start_date))
          .map((r) => ({
            title: r.trip.title,
            sub: `${r.days}d · ${formatPLN(r.stats.perDayPLN)}/day`,
            date: r.trip.start_date,
          })),
      });
    }

    if (museumEntries.length > 0) {
      const mGroups = groupEntriesByTitle(museumEntries, "travel", materialsMap);
      items.push(...buildRatingPair({
        items: mGroups,
        getRating: (g) => g.latestRating,
        getTitle: (g) => g.title,
        getSub: (g) => [g.city, g.country].filter(Boolean).join(", "),
        getDate: (g) => g.latestDate,
        keyPrefix: "travel:museum_rating",
        bestLabel: "Best museum",
        worstLabel: "Worst museum",
      }));
    }

    pushGroup("travel", items);
  }

  return groups;
}

function createBackIcon() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="15 18 9 12 15 6"></polyline>
    </svg>`;
}

function createNextIcon() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="9 18 15 12 9 6"></polyline>
    </svg>`;
}

function createChevronIcon() {
  return `
    <svg class="week-cat-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="9 18 15 12 9 6"></polyline>
    </svg>`;
}

function buildBreakdownCard(rows, maxVal, color, formatVal) {
  const card = document.createElement("div");
  card.className = "surface-card st-breakdown-card";
  for (const r of rows) {
    const row = document.createElement("div");
    row.className = "st-break-row";

    const head = document.createElement("div");
    head.className = "st-break-head";
    const name = document.createElement("span");
    name.className = "st-break-name";
    name.textContent = r.label;
    const val = document.createElement("span");
    val.className = "st-break-val";
    val.textContent = formatVal(r);
    head.appendChild(name);
    head.appendChild(val);

    const track = document.createElement("div");
    track.className = "progress-track";
    const fill = document.createElement("div");
    fill.className = "progress-fill";
    const pct = maxVal > 0 ? Math.min(100, Math.round((r.metric / maxVal) * 100)) : 0;
    fill.style.width = `${pct}%`;
    fill.style.backgroundColor = r.color || color || "var(--accent)";
    track.appendChild(fill);

    row.appendChild(head);
    row.appendChild(track);
    card.appendChild(row);
  }
  return card;
}

function buildStatTile(value, caption) {
  const tile = document.createElement("div");
  tile.className = "surface-card stat-tile";
  const n = document.createElement("span");
  n.className = "stat-num";
  n.textContent = value;
  const c = document.createElement("span");
  c.className = "stat-caption";
  c.textContent = caption;
  tile.appendChild(n);
  tile.appendChild(c);
  return tile;
}

function buildSectionLabel(text) {
  const lbl = document.createElement("span");
  lbl.className = "section-label";
  lbl.textContent = text;
  return lbl;
}

function buildListEntryCard({ title, subtitle, color, onClick }) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "st-entry-card";

  const left = document.createElement("div");
  left.className = "st-entry-left";
  const dot = document.createElement("span");
  dot.className = "week-cat-dot";
  dot.style.backgroundColor = color;
  const info = document.createElement("div");
  info.className = "st-entry-info";
  const t = document.createElement("span");
  t.className = "st-entry-title";
  t.textContent = title;
  const s = document.createElement("span");
  s.className = "st-entry-sub";
  s.textContent = subtitle;
  info.appendChild(t);
  info.appendChild(s);
  left.appendChild(dot);
  left.appendChild(info);

  btn.appendChild(left);
  btn.insertAdjacentHTML("beforeend", createChevronIcon());
  btn.addEventListener("click", onClick);
  return btn;
}

export function initStats({ state }) {
  const root = document.getElementById("stats-root");

  const stState = {
    view: "analytics", // "analytics" | "achievements" | "title_list"
    achTab: "records", // "records" | "bigger" | "reached"
    periodMode: "month", // "week" | "month" | "year" | "all"
    anchorDate: getTodayLocal(),
    selectedCats: [],
    subcategory: "all",
    travelView: "overview",
    envFilter: "all",
    projectFilter: "all",
    timelineMetric: "logs",
    ratingScope: "all",
    achYearFilter: "all",
    achCatFilter: "all",
    expandedRecordKeys: new Set(),
    listCategory: "film",
    listUseAllTime: false,
    listSubcategory: "all",
    listSourceFilter: "all",
    listTagFilter: "all",
    listSortBy: "date_desc",
    listSearch: "",
    listLimit: LIST_PAGE_STEP,
    expandedActivityKeys: new Set(),
  };

  let timelineChart = null;
  let ratingsChart = null;

  function destroyCharts() {
    if (timelineChart) {
      timelineChart.destroy();
      timelineChart = null;
    }
    if (ratingsChart) {
      ratingsChart.destroy();
      ratingsChart = null;
    }
  }

  function getSingleSelectedCat() {
    return stState.selectedCats.length === 1 ? stState.selectedCats[0] : null;
  }

  function resetCategorySubFilters() {
    stState.subcategory = "all";
    stState.travelView = "overview";
    stState.envFilter = "all";
    stState.projectFilter = "all";
    stState.timelineMetric = "logs";
    stState.ratingScope = "all";
  }

  function openTitleList(category, initialSubcategory = "all") {
    stState.view = "title_list";
    stState.listCategory = category;
    stState.listSubcategory = initialSubcategory;
    stState.listUseAllTime = stState.periodMode === "all";
    stState.listSourceFilter = "all";
    stState.listTagFilter = "all";
    stState.listSortBy = "date_desc";
    stState.listSearch = "";
    stState.listLimit = LIST_PAGE_STEP;
    stState.expandedActivityKeys.clear();
    render();
    window.scrollTo({ top: 0 });
  }

  function isCurrentPeriod() {
    const today = getTodayLocal();
    if (stState.periodMode === "all") return true;
    if (stState.periodMode === "week") {
      return getISOWeekInfo(stState.anchorDate).key === getISOWeekInfo(today).key;
    }
    if (stState.periodMode === "month") {
      return stState.anchorDate.slice(0, 7) === today.slice(0, 7);
    }
    return stState.anchorDate.slice(0, 4) === today.slice(0, 4);
  }

  function buildTimelineBuckets(bounds, entries, trips, metric) {
    const buckets = [];
    const materialsMap = new Map((state.materials || []).map((m) => [m.id, m]));

    const getEntryValue = (e) => {
      if (metric === "minutes") return Number(e.details?.duration_min) || 0;
      if (metric === "pages") return Number(e.details?.pages) || 0;
      if (metric === "km") return Number(e.details?.distance_km) || 0;
      if (metric === "pln") {
        if (normalizeCategoryKey(e.category) === "travel" && e.subcategory === "museum") {
          return getMuseumEntryPrice(e, materialsMap);
        }
        return 0;
      }
      return 1;
    };

    const byKey = new Map();
    let mode = bounds.mode;

    if (mode === "all") {
      const dates = [];
      for (const e of entries) if (e.entry_date) dates.push(e.entry_date);
      for (const t of trips) {
        if (t.start_date) dates.push(t.start_date);
        if (t.end_date) dates.push(t.end_date);
      }
      if (dates.length === 0) return { labels: [], keys: [], values: [], bucketMode: "all_months" };
      dates.sort();
      const first = dates[0];
      const last = dates[dates.length - 1];
      const y1 = Number(first.slice(0, 4));
      const m1 = Number(first.slice(5, 7)) - 1;
      const y2 = Number(last.slice(0, 4));
      const m2 = Number(last.slice(5, 7)) - 1;
      const totalMonths = (y2 - y1) * 12 + (m2 - m1) + 1;

      if (totalMonths > 24) {
        mode = "all_years";
        for (let y = y1; y <= y2; y++) {
          const b = { key: String(y), label: String(y), value: 0 };
          buckets.push(b);
          byKey.set(b.key, b);
        }
      } else {
        mode = "all_months";
        for (let i = 0; i < totalMonths; i++) {
          const dt = new Date(Date.UTC(y1, m1 + i, 1));
          const key = dt.toISOString().slice(0, 7);
          const lbl = dt.toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
          const b = { key, label: lbl, value: 0 };
          buckets.push(b);
          byKey.set(key, b);
        }
      }
    } else if (mode === "week") {
      const dayLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
      for (let i = 0; i < 7; i++) {
        const key = shiftDateKey(bounds.start, i);
        const b = { key, label: dayLabels[i], value: 0 };
        buckets.push(b);
        byKey.set(key, b);
      }
    } else if (mode === "month") {
      const [y, m] = bounds.start.split("-").map(Number);
      const count = daysInMonthUTC(y, m - 1);
      for (let d = 1; d <= count; d++) {
        const key = formatDateKey(y, m - 1, d);
        const b = { key, label: String(d), value: 0 };
        buckets.push(b);
        byKey.set(key, b);
      }
    } else if (mode === "year") {
      const y = Number(bounds.start.slice(0, 4));
      for (let m = 0; m < 12; m++) {
        const key = `${y}-${String(m + 1).padStart(2, "0")}`;
        const lbl = new Date(Date.UTC(y, m, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
        const b = { key, label: lbl, value: 0 };
        buckets.push(b);
        byKey.set(key, b);
      }
    }

    const resolveBucketKey = (dateKey) => {
      if (mode === "week" || mode === "month") return dateKey;
      if (mode === "year" || mode === "all_months") return dateKey.slice(0, 7);
      return dateKey.slice(0, 4);
    };

    if (metric === "trip_days") {
      const uniqueDays = getUniqueTripDays(trips, bounds);
      for (const dk of uniqueDays) {
        const b = byKey.get(resolveBucketKey(dk));
        if (b) b.value += 1;
      }
    } else {
      for (const e of entries) {
        const b = byKey.get(resolveBucketKey(e.entry_date));
        if (b) b.value += getEntryValue(e);
      }
      if (metric === "pln") {
        for (const trip of trips) {
          if (!trip.start_date || !inBounds(trip.start_date, bounds)) continue;
          const b = byKey.get(resolveBucketKey(trip.start_date));
          if (!b) continue;
          b.value += computeTripStats(trip, state).manualTotal;
        }
      }
    }

    return {
      labels: buckets.map((b) => b.label),
      keys: buckets.map((b) => b.key),
      values: buckets.map((b) => Math.round(b.value * 100) / 100),
      bucketMode: mode,
    };
  }

  function renderTimelineChartCard(parent, { buckets, metricLabel, color, isInteger }) {
    const card = document.createElement("div");
    card.className = "surface-card";

    if (typeof window.Chart !== "function") {
      const fb = document.createElement("div");
      fb.className = "st-chart-fallback";
      fb.textContent = "Chart library unavailable offline.";
      card.appendChild(fb);
      parent.appendChild(card);
      return;
    }

    const hasData = buckets.values.some((v) => v > 0);
    if (!hasData) {
      const empty = document.createElement("div");
      empty.className = "st-empty-card";
      empty.textContent = "No activity recorded in this period.";
      card.appendChild(empty);
      parent.appendChild(card);
      return;
    }

    const wrap = document.createElement("div");
    wrap.className = "st-chart-wrap";
    const canvas = document.createElement("canvas");
    wrap.appendChild(canvas);
    card.appendChild(wrap);
    parent.appendChild(card);

    timelineChart = new window.Chart(canvas.getContext("2d"), {
      type: "bar",
      data: {
        labels: buckets.labels,
        datasets: [
          {
            label: metricLabel,
            data: buckets.values,
            backgroundColor: color,
            borderRadius: 5,
            borderSkipped: false,
            maxBarThickness: 28,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#2c2c2e",
            titleColor: "#f5f5f7",
            bodyColor: "#f5f5f7",
            borderColor: "rgba(255,255,255,0.1)",
            borderWidth: 1,
            displayColors: false,
            callbacks: {
              title: (ctxs) => {
                const idx = ctxs[0].dataIndex;
                return formatBucketTooltipTitle(buckets.keys[idx], buckets.bucketMode);
              },
              label: (ctx) => {
                const v = ctx.parsed.y;
                if (metricLabel === "Minutes") return formatDuration(v) || "0 min";
                if (metricLabel === "km") return `${formatNumCompact(v)} km`;
                if (metricLabel === "PLN") return formatPLN(v);
                if (metricLabel === "Trip days") return `${formatNumCompact(v)} ${v === 1 ? "trip day" : "trip days"}`;
                if (metricLabel === "Pages") return `${formatNumCompact(v)} ${v === 1 ? "page" : "pages"}`;
                if (metricLabel === "Logs") return `${formatNumCompact(v)} ${v === 1 ? "log" : "logs"}`;
                return `${formatNumCompact(v)} ${metricLabel.toLowerCase()}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: "#8e8e93",
              font: { size: 10 },
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: 12,
            },
          },
          y: {
            beginAtZero: true,
            grid: { color: "rgba(255,255,255,0.06)" },
            ticks: {
              color: "#8e8e93",
              font: { size: 10 },
              precision: isInteger ? 0 : undefined,
            },
          },
        },
      },
    });
  }

  function renderRatingsSection(parent, { entries, scopeTitle, color, showScopeChips, scopeOptions, currentScope, isBooksOnly }) {
    const sec = document.createElement("div");
    sec.className = "section-block";

    const head = document.createElement("div");
    head.className = "st-section-head";
    head.appendChild(buildSectionLabel(scopeTitle ? `Ratings (1–10) · ${scopeTitle}` : "Ratings (1–10)"));
    sec.appendChild(head);

    if (showScopeChips && scopeOptions.length > 1) {
      const chipsRow = document.createElement("div");
      chipsRow.className = "wrap-chips st-sub-row";
      for (const opt of scopeOptions) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip chip-sm" + (currentScope === opt.key ? " active" : "");
        b.textContent = opt.label;
        b.addEventListener("click", () => {
          stState.ratingScope = opt.key;
          render();
        });
        chipsRow.appendChild(b);
      }
      sec.appendChild(chipsRow);
    }

    const rStats = computeRatingStats(entries);
    const card = document.createElement("div");
    card.className = "surface-card";

    if (rStats.count === 0) {
      const empty = document.createElement("div");
      empty.className = "st-empty-card";
      empty.textContent = isBooksOnly
        ? "No rated finished books in this period."
        : "No ratings logged in this period.";
      card.appendChild(empty);
      sec.appendChild(card);
      parent.appendChild(sec);
      return;
    }

    const summary = document.createElement("div");
    summary.className = "st-rating-summary";
    const items = [
      { v: String(rStats.count), l: "Rated" },
      { v: rStats.mean.toFixed(2), l: "Mean" },
      { v: formatNumCompact(Math.round(rStats.median * 10) / 10), l: "Median" },
      { v: rStats.modeText, l: "Mode" },
    ];
    for (const it of items) {
      const box = document.createElement("div");
      box.className = "st-rating-stat";
      const val = document.createElement("span");
      val.className = "st-rating-stat-val";
      val.textContent = it.v;
      const lbl = document.createElement("span");
      lbl.className = "st-rating-stat-lbl";
      lbl.textContent = it.l;
      box.appendChild(val);
      box.appendChild(lbl);
      summary.appendChild(box);
    }
    card.appendChild(summary);

    if (typeof window.Chart !== "function") {
      const fb = document.createElement("div");
      fb.className = "st-chart-fallback";
      fb.textContent = "Chart library unavailable offline.";
      card.appendChild(fb);
    } else {
      const wrap = document.createElement("div");
      wrap.className = "st-chart-wrap";
      const canvas = document.createElement("canvas");
      wrap.appendChild(canvas);
      card.appendChild(wrap);

      ratingsChart = new window.Chart(canvas.getContext("2d"), {
        type: "bar",
        data: {
          labels: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
          datasets: [
            {
              label: "Count",
              data: rStats.counts,
              backgroundColor: color || "rgba(255, 214, 10, 0.85)",
              borderRadius: 5,
              borderSkipped: false,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: "#2c2c2e",
              titleColor: "#f5f5f7",
              bodyColor: "#f5f5f7",
              borderColor: "rgba(255,255,255,0.1)",
              borderWidth: 1,
              displayColors: false,
              callbacks: {
                title: (ctxs) => `Rating ${ctxs[0].label} / 10`,
                label: (ctx) => {
                  const c = ctx.parsed.y;
                  const pct = Math.round((c / rStats.count) * 100);
                  return `${c} ${c === 1 ? "log" : "logs"} (${pct}%)`;
                },
              },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: "#f5f5f7", font: { size: 11, weight: "600" } },
            },
            y: {
              beginAtZero: true,
              grid: { color: "rgba(255,255,255,0.06)" },
              ticks: { color: "#8e8e93", font: { size: 10 }, precision: 0 },
            },
          },
        },
      });
    }

    if (isBooksOnly) {
      const note = document.createElement("p");
      note.className = "st-rating-note";
      note.textContent = "Books unlock ratings only when marked as finished.";
      card.appendChild(note);
    }

    sec.appendChild(card);
    parent.appendChild(sec);
  }

  function renderTravelDetails(parent, { periodTrips, periodTravelEntries, periodHikes, bounds, materialsMap }) {
    const allMuseumVisits = periodTravelEntries.filter((e) => e.subcategory === "museum");

    const expByKey = {};
    for (const k of TRIP_EXPENSE_KEYS) expByKey[k.key] = 0;
    let museumsInTripsPLN = 0;
    let standaloneMuseumsPLN = 0;
    let skippedManualTrips = 0;

    const overlappingTripIds = new Set(periodTrips.map((t) => t.id));
    for (const trip of periodTrips) {
      const tStats = computeTripStats(trip, state);
      const countManual = bounds.mode === "all" || inBounds(trip.start_date, bounds);
      if (countManual) {
        const exp = trip.expenses || {};
        for (const item of TRIP_EXPENSE_KEYS) {
          expByKey[item.key] += Number(exp[item.key]) || 0;
        }
      } else if (tStats.manualTotal > 0) {
        skippedManualTrips += 1;
      }
    }

    for (const mEntry of allMuseumVisits) {
      const price = getMuseumEntryPrice(mEntry, materialsMap);
      if (mEntry.trip_id && overlappingTripIds.has(mEntry.trip_id)) {
        museumsInTripsPLN += price;
      } else {
        standaloneMuseumsPLN += price;
      }
    }

    const manualSum = Object.values(expByKey).reduce((s, v) => s + v, 0);
    const totalPLN = Math.round((manualSum + museumsInTripsPLN + standaloneMuseumsPLN) * 100) / 100;
    const uniqueTripDaysCount = getUniqueTripDays(periodTrips, bounds).size;

    const expRows = [];
    for (const item of TRIP_EXPENSE_KEYS) {
      if (expByKey[item.key] > 0) {
        expRows.push({ label: item.label, value: expByKey[item.key], isAuto: false });
      }
    }
    if (museumsInTripsPLN > 0) {
      expRows.push({ label: "Museums in trips (auto)", value: museumsInTripsPLN, isAuto: true });
    }
    if (standaloneMuseumsPLN > 0) {
      expRows.push({ label: "Standalone museums", value: standaloneMuseumsPLN, isAuto: true });
    }

    if (stState.travelView === "overview") {
      if (expRows.length > 0) {
        const expSec = document.createElement("div");
        expSec.className = "section-block";
        expSec.appendChild(buildSectionLabel("Travel expenses (PLN)"));
        const expCard = document.createElement("div");
        expCard.className = "surface-card form-surface";
        const list = document.createElement("div");
        list.className = "trip-expense-list";

        for (const r of expRows) {
          const row = document.createElement("div");
          row.className = "trip-expense-row";
          const l = document.createElement("span");
          l.className = "trip-expense-label" + (r.isAuto ? " auto" : "");
          l.textContent = r.label;
          const v = document.createElement("span");
          v.className = "trip-expense-val";
          v.textContent = formatPLN(r.value);
          row.appendChild(l);
          row.appendChild(v);
          list.appendChild(row);
        }

        const tot = document.createElement("div");
        tot.className = "trip-expense-row trip-expense-total";
        tot.innerHTML = `<span>Total</span><span>${formatPLN(totalPLN)}</span>`;
        list.appendChild(tot);

        if (uniqueTripDaysCount > 0 && manualSum + museumsInTripsPLN > 0) {
          const avgDay = (manualSum + museumsInTripsPLN) / uniqueTripDaysCount;
          const avgRow = document.createElement("div");
          avgRow.className = "trip-expense-row";
          avgRow.innerHTML = `<span class="field-hint">Trip avg / day (${uniqueTripDaysCount}d)</span><span class="stage-log-meta">${formatPLN(avgDay)} / day</span>`;
          list.appendChild(avgRow);
        }

        expCard.appendChild(list);
        expSec.appendChild(expCard);
        if (skippedManualTrips > 0) {
          const note = document.createElement("p");
          note.className = "st-travel-note";
          note.textContent = "Transport/hotel costs for trips starting in an earlier period are counted in their start period.";
          expSec.appendChild(note);
        }
        parent.appendChild(expSec);
      }

      const places = collectTravelPlaces(periodTrips, [...periodTravelEntries, ...periodHikes], materialsMap);

      if (places.countries.length > 0) {
        const cSec = document.createElement("div");
        cSec.className = "section-block";
        cSec.appendChild(buildSectionLabel(`Countries · ${places.countries.length} unique`));
        const card = document.createElement("div");
        card.className = "surface-card st-breakdown-card";
        const maxCount = Math.max(...places.countries.map((c) => c.count));

        for (const c of places.countries) {
          const row = document.createElement("div");
          row.className = "st-break-row";
          const head = document.createElement("div");
          head.className = "st-country-row";
          const nm = document.createElement("span");
          nm.className = "st-country-name";
          nm.textContent = c.name;

          const bits = [];
          if (c.trips > 0) bits.push(`${c.trips} ${c.trips === 1 ? "trip" : "trips"}`);
          if (c.museums > 0) bits.push(`${c.museums} ${c.museums === 1 ? "museum" : "museums"}`);
          if (c.hikes > 0) bits.push(`${c.hikes} ${c.hikes === 1 ? "hike" : "hikes"}`);

          const meta = document.createElement("span");
          meta.className = "st-country-meta";
          meta.textContent = bits.join(" · ");
          head.appendChild(nm);
          head.appendChild(meta);

          const track = document.createElement("div");
          track.className = "progress-track";
          const fill = document.createElement("div");
          fill.className = "progress-fill";
          fill.style.width = `${Math.round((c.count / maxCount) * 100)}%`;
          fill.style.backgroundColor = CATEGORIES.travel.color;
          track.appendChild(fill);

          row.appendChild(head);
          row.appendChild(track);
          card.appendChild(row);
        }
        cSec.appendChild(card);
        parent.appendChild(cSec);
      }

      if (places.cities.length > 0) {
        const ciSec = document.createElement("div");
        ciSec.className = "section-block";
        ciSec.appendChild(buildSectionLabel(`Cities · ${places.cities.length} unique`));
        const card = document.createElement("div");
        card.className = "surface-card form-surface";
        const tagRow = document.createElement("div");
        tagRow.className = "tag-row";
        for (const ci of places.cities) {
          const pill = document.createElement("span");
          pill.className = "tag-pill";
          pill.textContent = ci.count > 1 ? `${ci.name} (${ci.count}×)` : ci.name;
          tagRow.appendChild(pill);
        }
        card.appendChild(tagRow);
        ciSec.appendChild(card);
        parent.appendChild(ciSec);
      }

      const trMap = new Map();
      for (const trip of periodTrips) {
        for (const m of (Array.isArray(trip.transport_modes) ? trip.transport_modes : [])) {
          const clean = String(m || "").trim();
          if (!clean) continue;
          const k = clean.toLowerCase();
          if (!trMap.has(k)) trMap.set(k, { label: clean, metric: 0 });
          trMap.get(k).metric += 1;
        }
      }
      if (trMap.size > 0) {
        const rows = Array.from(trMap.values()).sort((a, b) => b.metric - a.metric);
        const trSec = document.createElement("div");
        trSec.className = "section-block";
        trSec.appendChild(buildSectionLabel("Transport modes"));
        trSec.appendChild(
          buildBreakdownCard(rows, rows[0].metric, CATEGORIES.travel.color, (r) => `${r.metric} ${r.metric === 1 ? "trip" : "trips"}`)
        );
        parent.appendChild(trSec);
      }
    }

    if (stState.travelView === "trips") {
      const tSec = document.createElement("div");
      tSec.className = "section-block";
      tSec.appendChild(buildSectionLabel(`Trips (${periodTrips.length})`));

      if (periodTrips.length === 0) {
        const empty = document.createElement("div");
        empty.className = "surface-card st-empty-card";
        empty.textContent = "No trips in this period.";
        tSec.appendChild(empty);
      } else {
        const list = document.createElement("div");
        list.className = "lib-list";
        for (const trip of periodTrips) {
          const tStats = computeTripStats(trip, state);
          const card = document.createElement("div");
          card.className = "surface-card lib-card";

          const top = document.createElement("div");
          top.className = "lib-card-top";
          const titles = document.createElement("div");
          titles.className = "lib-card-titles";
          const kicker = document.createElement("div");
          kicker.className = "lib-card-kicker";
          kicker.textContent = `${formatShortDate(trip.start_date)} – ${formatShortDate(trip.end_date)}`;
          const h3 = document.createElement("h3");
          h3.className = "lib-card-title";
          h3.textContent = trip.title;
          titles.appendChild(kicker);
          titles.appendChild(h3);
          if (tStats.countries.length > 0) {
            const co = document.createElement("div");
            co.className = "lib-card-creator";
            co.textContent = tStats.countries.join(", ");
            titles.appendChild(co);
          }
          top.appendChild(titles);

          const badges = document.createElement("div");
          badges.className = "st-card-badges";
          const dBadge = document.createElement("span");
          dBadge.className = "trip-badge";
          dBadge.textContent = `${tStats.days}d`;
          badges.appendChild(dBadge);
          if (tStats.totalPLN > 0) {
            const pBadge = document.createElement("span");
            pBadge.className = "st-delta-pill";
            pBadge.textContent = formatPLN(tStats.totalPLN);
            badges.appendChild(pBadge);
          }
          top.appendChild(badges);
          card.appendChild(top);

          const bits = [];
          if (tStats.cities.length > 0) bits.push(`${tStats.cities.length} ${tStats.cities.length === 1 ? "city" : "cities"}`);
          if (tStats.linkedMuseums.length > 0) bits.push(`${tStats.linkedMuseums.length} ${tStats.linkedMuseums.length === 1 ? "museum" : "museums"}`);
          if (tStats.linkedHikes.length > 0) bits.push(`${tStats.linkedHikes.length} ${tStats.linkedHikes.length === 1 ? "hike" : "hikes"}`);
          if (tStats.totalPLN > 0) bits.push(`${formatPLN(tStats.perDayPLN)}/day`);
          if (bits.length > 0) {
            const prog = document.createElement("div");
            prog.className = "lib-progress-text";
            prog.textContent = bits.join(" · ");
            card.appendChild(prog);
          }
          list.appendChild(card);
        }
        tSec.appendChild(list);
      }
      parent.appendChild(tSec);
    }

    if (stState.travelView === "museums") {
      const mSec = document.createElement("div");
      mSec.className = "section-block";
      const freeCount = allMuseumVisits.filter((e) => getMuseumEntryPrice(e, materialsMap) === 0).length;
      const paidCount = allMuseumVisits.length - freeCount;
      const mTotal = allMuseumVisits.reduce((s, e) => s + getMuseumEntryPrice(e, materialsMap), 0);
      const uniqueCount = groupEntriesByTitle(allMuseumVisits, "travel", materialsMap).length;
      mSec.appendChild(buildListEntryCard({
        title: "Visited museums",
        subtitle: allMuseumVisits.length > 0
          ? `${uniqueCount} unique · ${allMuseumVisits.length} ${allMuseumVisits.length === 1 ? "visit" : "visits"} · ${freeCount} free · ${paidCount} paid · ${formatPLN(mTotal)}`
          : "No museum visits in this period · Tap to open all",
        color: CATEGORIES.travel.color,
        onClick: () => openTitleList("travel", "museum"),
      }));
      parent.appendChild(mSec);
    }
  }

  function renderModeSwitch(parent) {
    const seg = document.createElement("div");
    seg.className = "segmented st-mode-seg";
    for (const [mKey, mLabel] of [["analytics", "Analytics"], ["achievements", "Achievements"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn" + (stState.view === mKey ? " active" : "");
      b.textContent = mLabel;
      b.addEventListener("click", () => {
        stState.view = mKey;
        render();
      });
      seg.appendChild(b);
    }
    parent.appendChild(seg);
  }

  function renderTitleListView(materialsMap, seasonsMap, episodesMap) {
    const cat = stState.listCategory;
    const catCfg = getCategoryConfig(cat);
    const allHabitEntries = (state.entries || []).filter(
      (e) => normalizeCategoryKey(e.category) !== "achievement"
    );
    const allTrips = state.trips || [];

    const effectiveMode = stState.listUseAllTime ? "all" : stState.periodMode;
    const bounds = getPeriodBounds(effectiveMode, stState.anchorDate, allHabitEntries, allTrips);

    const viewTitle = cat === "film"
      ? "Watched films"
      : cat === "books"
        ? "Read & logged books"
        : "Visited museums";

    const topBar = document.createElement("div");
    topBar.className = "st-list-topbar";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>Back to Stats</span>`;
    backBtn.addEventListener("click", () => {
      stState.view = "analytics";
      render();
      window.scrollTo({ top: 0 });
    });
    topBar.appendChild(backBtn);

    if (stState.periodMode !== "all") {
      const periodSeg = document.createElement("div");
      periodSeg.className = "segmented";
      for (const [useAll, lbl] of [[false, getPeriodBounds(stState.periodMode, stState.anchorDate, allHabitEntries, allTrips).label.split(" · ")[0]], [true, "All time"]]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn seg-btn-sm" + (stState.listUseAllTime === useAll ? " active" : "");
        b.textContent = lbl;
        b.addEventListener("click", () => {
          stState.listUseAllTime = useAll;
          stState.listLimit = LIST_PAGE_STEP;
          render();
        });
        periodSeg.appendChild(b);
      }
      topBar.appendChild(periodSeg);
    }
    root.appendChild(topBar);

    const listEntriesBase = allHabitEntries.filter(
      (e) => normalizeCategoryKey(e.category) === cat && inBounds(e.entry_date, bounds)
    );

    const head = document.createElement("div");
    head.className = "st-list-header";
    const h1 = document.createElement("h1");
    h1.className = "st-list-title";
    h1.textContent = viewTitle;
    const countSpan = document.createElement("span");
    countSpan.className = "st-list-count";
    head.appendChild(h1);
    head.appendChild(countSpan);
    root.appendChild(head);

    if (cat === "film" || cat === "books") {
      const subKeys = Object.keys(CATEGORIES[cat].subcategories);
      const subRow = document.createElement("div");
      subRow.className = "wrap-chips st-sub-row";
      for (const sk of ["all", ...subKeys]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip chip-sm" + (stState.listSubcategory === sk ? " active" : "");
        b.textContent = sk === "all" ? "All types" : getSubcategoryLabel(cat, sk);
        b.addEventListener("click", () => {
          stState.listSubcategory = sk;
          stState.listLimit = LIST_PAGE_STEP;
          render();
        });
        subRow.appendChild(b);
      }
      root.appendChild(subRow);
    }

    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "bare-input st-list-search";
    searchInput.placeholder = cat === "travel"
      ? "Search museum, city, country or tag..."
      : "Search title, creator, year or tag...";
    searchInput.value = stState.listSearch;
    root.appendChild(searchInput);

    const sourcesSet = new Set();
    const tagsSet = new Set();
    const preSubEntries = stState.listSubcategory === "all"
      ? listEntriesBase
      : listEntriesBase.filter((e) => e.subcategory === stState.listSubcategory);

    for (const e of preSubEntries) {
      const mat = e.material_id ? materialsMap.get(e.material_id) : null;
      const src = cat === "books" ? (mat?.meta?.source || e.source) : e.source;
      if (src) sourcesSet.add(src);
      if (mat && Array.isArray(mat.tags)) mat.tags.forEach((t) => tagsSet.add(t));
    }

    const filterBar = document.createElement("div");
    filterBar.className = "surface-card st-filter-bar";

    if (sourcesSet.size > 0 || tagsSet.size > 0) {
      const row = document.createElement("div");
      row.className = "two-col";

      if (sourcesSet.size > 0) {
        const sSel = document.createElement("select");
        sSel.className = "bare-select compact-select";
        sSel.innerHTML = `<option value="all">All sources</option>`;
        for (const src of Array.from(sourcesSet).sort()) {
          const o = document.createElement("option");
          o.value = src;
          o.textContent = src;
          if (stState.listSourceFilter === src) o.selected = true;
          sSel.appendChild(o);
        }
        sSel.addEventListener("change", () => {
          stState.listSourceFilter = sSel.value;
          stState.listLimit = LIST_PAGE_STEP;
          renderListResults();
        });
        row.appendChild(sSel);
      }

      if (tagsSet.size > 0) {
        const tSel = document.createElement("select");
        tSel.className = "bare-select compact-select";
        tSel.innerHTML = `<option value="all">All tags</option>`;
        for (const tag of Array.from(tagsSet).sort()) {
          const o = document.createElement("option");
          o.value = tag;
          o.textContent = `#${tag}`;
          if (stState.listTagFilter === tag) o.selected = true;
          tSel.appendChild(o);
        }
        tSel.addEventListener("change", () => {
          stState.listTagFilter = tSel.value;
          stState.listLimit = LIST_PAGE_STEP;
          renderListResults();
        });
        row.appendChild(tSel);
      }

      filterBar.appendChild(row);
    }

    const sortRow = document.createElement("div");
    sortRow.className = "st-sort-row";
    sortRow.innerHTML = `<label class="field-label" for="st-list-sort">Sort by</label>`;
    const sortSel = document.createElement("select");
    sortSel.id = "st-list-sort";
    sortSel.className = "bare-select compact-select";
    const sortOptions = cat === "film"
      ? [
          ["date_desc", "Newest watched"],
          ["date_asc", "Oldest watched"],
          ["rating_desc", "Highest rated"],
          ["rating_asc", "Lowest rated"],
          ["watches_desc", "Most watched"],
          ["value_desc", "Longest"],
          ["year_desc", "Release year ↓"],
          ["year_asc", "Release year ↑"],
          ["title_asc", "Title A–Z"],
        ]
      : cat === "books"
        ? [
            ["date_desc", "Newest logged"],
            ["date_asc", "Oldest logged"],
            ["rating_desc", "Highest rated"],
            ["rating_asc", "Lowest rated"],
            ["value_desc", "Most pages"],
            ["year_desc", "Release year ↓"],
            ["year_asc", "Release year ↑"],
            ["title_asc", "Title A–Z"],
          ]
        : [
            ["date_desc", "Newest visit"],
            ["date_asc", "Oldest visit"],
            ["rating_desc", "Highest rated"],
            ["rating_asc", "Lowest rated"],
            ["watches_desc", "Most visited"],
            ["value_desc", "Highest cost"],
            ["title_asc", "Name A–Z"],
          ];

    if (!sortOptions.some(([k]) => k === stState.listSortBy)) stState.listSortBy = "date_desc";
    for (const [k, l] of sortOptions) {
      const o = document.createElement("option");
      o.value = k;
      o.textContent = l;
      if (stState.listSortBy === k) o.selected = true;
      sortSel.appendChild(o);
    }
    sortSel.addEventListener("change", () => {
      stState.listSortBy = sortSel.value;
      stState.listLimit = LIST_PAGE_STEP;
      renderListResults();
    });
    sortRow.appendChild(sortSel);
    filterBar.appendChild(sortRow);
    root.appendChild(filterBar);

    const resultsContainer = document.createElement("div");
    root.appendChild(resultsContainer);

    function renderListResults() {
      resultsContainer.innerHTML = "";
      const query = stState.listSearch.trim().toLowerCase();

      let groups = groupEntriesByTitle(preSubEntries, cat, materialsMap);

      if (stState.listSourceFilter !== "all") {
        groups = groups.filter((g) => g.sources.includes(stState.listSourceFilter));
      }
      if (stState.listTagFilter !== "all") {
        groups = groups.filter((g) => g.tags.includes(stState.listTagFilter));
      }
      if (query) {
        groups = groups.filter((g) => {
          const hay = [
            g.title,
            g.creator,
            g.city,
            g.country,
            g.releaseYear ? String(g.releaseYear) : "",
            ...g.tags,
            ...g.sources,
          ].join(" ").toLowerCase();
          return hay.includes(query);
        });
      }

      groups.sort((a, b) => {
        if (stState.listSortBy === "rating_desc") {
          return (b.latestRating ?? -1) - (a.latestRating ?? -1) || b.latestDate.localeCompare(a.latestDate);
        }
        if (stState.listSortBy === "rating_asc") {
          return (a.latestRating ?? 99) - (b.latestRating ?? 99) || b.latestDate.localeCompare(a.latestDate);
        }
        if (stState.listSortBy === "date_asc") {
          return a.latestDate.localeCompare(b.latestDate) || a.latestCreatedAt.localeCompare(b.latestCreatedAt);
        }
        if (stState.listSortBy === "watches_desc") {
          return b.count - a.count || b.latestDate.localeCompare(a.latestDate);
        }
        if (stState.listSortBy === "value_desc") {
          if (cat === "books") return b.totalPages - a.totalPages;
          if (cat === "travel") return b.totalPrice - a.totalPrice;
          return b.durationSortVal - a.durationSortVal;
        }
        if (stState.listSortBy === "year_desc") return (b.releaseYear || 0) - (a.releaseYear || 0);
        if (stState.listSortBy === "year_asc") return (a.releaseYear || 9999) - (b.releaseYear || 9999);
        if (stState.listSortBy === "title_asc") return a.title.localeCompare(b.title);
        return b.latestDate.localeCompare(a.latestDate) || b.latestCreatedAt.localeCompare(a.latestCreatedAt);
      });

      const totalLogs = groups.reduce((s, g) => s + g.count, 0);
      countSpan.textContent = groups.length === totalLogs
        ? `${groups.length} ${groups.length === 1 ? "title" : "titles"}`
        : `${groups.length} titles · ${totalLogs} logs`;

      if (groups.length === 0) {
        const empty = document.createElement("div");
        empty.className = "surface-card st-empty-card";
        empty.textContent = "No matching titles found.";
        resultsContainer.appendChild(empty);
        return;
      }

      const groupCard = document.createElement("div");
      groupCard.className = "diary-group";

      const visible = groups.slice(0, stState.listLimit);
      for (const g of visible) {
        const itemEl = document.createElement("div");
        itemEl.className = "st-title-item";

        const headRow = document.createElement("div");
        headRow.className = "st-title-head";

        const left = document.createElement("div");
        left.className = "diary-left";
        const bar = document.createElement("div");
        bar.className = "diary-accent-bar";
        bar.style.backgroundColor = catCfg.color;
        const content = document.createElement("div");
        content.className = "diary-content";

        const dTag = document.createElement("div");
        dTag.className = "diary-date-tag";
        const dateLabel = effectiveMode === "all" || effectiveMode === "year"
          ? formatNiceDate(g.latestDate)
          : formatShortDate(g.latestDate);
        dTag.textContent = g.count > 1 ? `Last: ${dateLabel}` : dateLabel;

        const titleEl = document.createElement("div");
        titleEl.className = "diary-title";
        titleEl.textContent = g.title;

        const metaBits = [];
        if (cat === "travel") {
          if (g.city) metaBits.push(g.city);
          if (g.country) metaBits.push(g.country);
          metaBits.push(g.totalPrice > 0 ? formatPLN(g.totalPrice) : "Free");
          if (g.totalMin > 0) metaBits.push(formatDuration(g.totalMin));
        } else {
          if (g.subcats.length > 0) {
            metaBits.push(g.subcats.map((sk) => getSubcategoryLabel(cat, sk)).join(", "));
          }
          if (g.releaseYear && !g.title.includes(String(g.releaseYear))) {
            metaBits.push(String(g.releaseYear));
          }
          if (cat === "books") {
            if (g.totalPages > 0) metaBits.push(`${Math.round(g.totalPages)} pages`);
            if (g.totalMin > 0) metaBits.push(formatDuration(g.totalMin));
            if (g.finished) metaBits.push("Finished");
          } else if (g.isSeries) {
            metaBits.push(`${g.count} ${g.count === 1 ? "log" : "logs"}`);
            if (g.totalMin > 0) metaBits.push(formatDuration(g.totalMin));
          } else if (g.singleDuration > 0) {
            metaBits.push(formatDuration(g.singleDuration));
          }
          if (g.sources.length > 0) {
            metaBits.push(g.sources.slice(0, 2).join(", "));
          }
        }

        const metaEl = document.createElement("div");
        metaEl.className = "diary-meta";
        metaEl.textContent = metaBits.join(" · ");

        content.appendChild(dTag);
        content.appendChild(titleEl);
        if (metaBits.length > 0) content.appendChild(metaEl);
        left.appendChild(bar);
        left.appendChild(content);
        headRow.appendChild(left);

        const right = document.createElement("div");
        right.className = "st-title-right";

        const rFmt = formatRating(g.latestRating);
        if (rFmt) {
          const badge = document.createElement("span");
          badge.className = "rating-badge";
          badge.textContent = `★ ${rFmt}`;
          right.appendChild(badge);
        }

        if (g.count > 1) {
          const isOpen = stState.expandedActivityKeys.has(g.key);
          const actBtn = document.createElement("button");
          actBtn.type = "button";
          actBtn.className = "st-activity-btn" + (isOpen ? " open" : "");
          actBtn.textContent = isOpen ? "Hide" : `Activity (${g.count})`;
          actBtn.addEventListener("click", () => {
            if (stState.expandedActivityKeys.has(g.key)) {
              stState.expandedActivityKeys.delete(g.key);
            } else {
              stState.expandedActivityKeys.add(g.key);
            }
            renderListResults();
          });
          right.appendChild(actBtn);
        }

        headRow.appendChild(right);
        itemEl.appendChild(headRow);

        if (g.count > 1 && stState.expandedActivityKeys.has(g.key)) {
          const actBox = document.createElement("div");
          actBox.className = "st-activity-list";

          for (const lg of g.logs) {
            const ld = lg.details || {};
            const aRow = document.createElement("div");
            aRow.className = "st-activity-row";

            const aTop = document.createElement("div");
            aTop.className = "st-activity-top";
            const aDate = document.createElement("span");
            aDate.className = "st-activity-date";
            aDate.textContent = formatNiceDate(lg.entry_date);
            aTop.appendChild(aDate);

            const lrFmt = formatRating(getNumericRating(lg));
            if (lrFmt) {
              const b = document.createElement("span");
              b.className = "rating-badge";
              b.textContent = `★ ${lrFmt}`;
              aTop.appendChild(b);
            }
            aRow.appendChild(aTop);

            const aBits = [];
            if (lg.season_id && seasonsMap.has(lg.season_id)) {
              const s = seasonsMap.get(lg.season_id);
              if (lg.episode_id && episodesMap.has(lg.episode_id)) {
                const ep = episodesMap.get(lg.episode_id);
                aBits.push(`S${s.season_number}E${ep.episode_number}`);
              } else {
                aBits.push(`Season ${s.season_number}`);
              }
            }
            if (cat === "travel") {
              const price = getMuseumEntryPrice(lg, materialsMap);
              aBits.push(price > 0 ? formatPLN(price) : "Free");
              if (ld.duration_min) aBits.push(formatDuration(ld.duration_min));
            } else {
              if (ld.pages) aBits.push(`${ld.pages} pages`);
              const isFixedRuntimeFilm = cat === "film" && lg.subcategory !== "series";
              if (ld.duration_min && !isFixedRuntimeFilm) {
                aBits.push(formatDuration(ld.duration_min));
              }
              const lgMat = lg.material_id ? materialsMap.get(lg.material_id) : null;
              const lgSrc = cat === "books" ? (lgMat?.meta?.source || lg.source) : lg.source;
              if (lgSrc) aBits.push(lgSrc);
              if (ld.finished_book === true) aBits.push("Finished");
            }

            if (aBits.length > 0) {
              const aMeta = document.createElement("span");
              aMeta.className = "st-activity-meta";
              aMeta.textContent = aBits.join(" · ");
              aRow.appendChild(aMeta);
            }
            if (lg.note && lg.note.trim()) {
              const aNote = document.createElement("span");
              aNote.className = "st-activity-note";
              aNote.textContent = lg.note;
              aRow.appendChild(aNote);
            }

            actBox.appendChild(aRow);
          }

          itemEl.appendChild(actBox);
        }

        groupCard.appendChild(itemEl);
      }

      resultsContainer.appendChild(groupCard);

      if (groups.length > stState.listLimit) {
        const remaining = groups.length - stState.listLimit;
        const step = Math.min(LIST_PAGE_STEP, remaining);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "st-show-more-btn";
        btn.textContent = `Show ${step} more (${remaining} left)`;
        btn.addEventListener("click", () => {
          stState.listLimit += LIST_PAGE_STEP;
          renderListResults();
        });
        resultsContainer.appendChild(btn);
      }
    }

    searchInput.addEventListener("input", () => {
      stState.listSearch = searchInput.value;
      stState.listLimit = LIST_PAGE_STEP;
      renderListResults();
    });

    renderListResults();
  }

  function renderAchievementsView(materialsMap) {
    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = "Stats";
    header.appendChild(h1);
    root.appendChild(header);

    renderModeSwitch(root);

    // 3 tabs inside Achievements: Records & Highlights | Bigger Achievements | Reached Goals
    const subSeg = document.createElement("div");
    subSeg.className = "segmented st-ach-seg";
    for (const [tKey, tLabel] of [
      ["records", "Records"],
      ["bigger", "Bigger"],
      ["reached", "Reached Goals"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn seg-btn-sm" + (stState.achTab === tKey ? " active" : "");
      b.textContent = tLabel;
      b.addEventListener("click", () => {
        stState.achTab = tKey;
        render();
      });
      subSeg.appendChild(b);
    }
    root.appendChild(subSeg);

    const allEntries = state.entries || [];
    const allHabitEntries = allEntries.filter(
      (e) => normalizeCategoryKey(e.category) !== "achievement"
    );
    const allTrips = state.trips || [];
    const allReached = getReachedGoals(state);

    const yearsSet = new Set();
    for (const e of allEntries) if (e.entry_date) yearsSet.add(e.entry_date.slice(0, 4));
    for (const t of allTrips) {
      if (t.start_date) yearsSet.add(t.start_date.slice(0, 4));
      if (t.end_date) yearsSet.add(t.end_date.slice(0, 4));
    }
    for (const rg of allReached) {
      if (rg.reachedDate) yearsSet.add(rg.reachedDate.slice(0, 4));
    }
    const years = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));
    if (stState.achYearFilter !== "all" && !years.includes(stState.achYearFilter)) {
      stState.achYearFilter = "all";
    }

    const periodLbl = document.createElement("span");
    periodLbl.className = "section-label st-filter-lbl";
    periodLbl.textContent = "Period";
    root.appendChild(periodLbl);

    const yRow = document.createElement("div");
    yRow.className = "wrap-chips st-ach-year-row";
    for (const y of ["all", ...years]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip chip-sm" + (stState.achYearFilter === y ? " active" : "");
      b.textContent = y === "all" ? "All time" : y;
      b.addEventListener("click", () => {
        stState.achYearFilter = y;
        render();
      });
      yRow.appendChild(b);
    }
    root.appendChild(yRow);

    const bounds = stState.achYearFilter === "all"
      ? { start: null, end: null }
      : { start: `${stState.achYearFilter}-01-01`, end: `${stState.achYearFilter}-12-31` };

    if (stState.achTab === "records") {
      const periodHabitEntries = allHabitEntries.filter((e) => inBounds(e.entry_date, bounds));
      const periodTrips = allTrips.filter((t) => tripOverlapsBounds(t, bounds));

      const recordGroups = buildCategoryRecords(
        periodHabitEntries,
        periodTrips,
        materialsMap,
        allHabitEntries
      );
      if (stState.achCatFilter !== "all" && !recordGroups.some((g) => g.cat === stState.achCatFilter)) {
        stState.achCatFilter = "all";
      }

      const recSec = document.createElement("div");
      recSec.className = "section-block";
      recSec.appendChild(buildSectionLabel(
        stState.achYearFilter === "all"
          ? "Records & Highlights"
          : `Records & Highlights · ${stState.achYearFilter}`
      ));

      if (recordGroups.length > 1) {
        const catRow = document.createElement("div");
        catRow.className = "wrap-chips st-ach-year-row";
        const allCatBtn = document.createElement("button");
        allCatBtn.type = "button";
        allCatBtn.className = "chip chip-sm" + (stState.achCatFilter === "all" ? " active" : "");
        allCatBtn.textContent = "All";
        allCatBtn.addEventListener("click", () => {
          stState.achCatFilter = "all";
          render();
        });
        catRow.appendChild(allCatBtn);

        for (const g of recordGroups) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "chip chip-sm" + (stState.achCatFilter === g.cat ? " active" : "");
          const dot = document.createElement("span");
          dot.className = "chip-dot";
          dot.style.backgroundColor = g.color;
          const txt = document.createElement("span");
          txt.textContent = g.label;
          b.appendChild(dot);
          b.appendChild(txt);
          b.addEventListener("click", () => {
            stState.achCatFilter = g.cat;
            render();
          });
          catRow.appendChild(b);
        }
        recSec.appendChild(catRow);
      }

      const visibleGroups = stState.achCatFilter === "all"
        ? recordGroups
        : recordGroups.filter((g) => g.cat === stState.achCatFilter);

      if (visibleGroups.length === 0) {
        const empty = document.createElement("div");
        empty.className = "surface-card st-empty-card";
        empty.textContent = "No records for this period yet. Keep logging activities to fill this out.";
        recSec.appendChild(empty);
      } else {
        for (const g of visibleGroups) {
          const gWrap = document.createElement("div");
          gWrap.className = "st-rec-group";

          const gHead = document.createElement("div");
          gHead.className = "st-rec-group-head";
          const gDot = document.createElement("span");
          gDot.className = "chip-dot";
          gDot.style.backgroundColor = g.color;
          const gTitle = document.createElement("span");
          gTitle.className = "st-rec-group-title";
          gTitle.textContent = g.label;
          gHead.appendChild(gDot);
          gHead.appendChild(gTitle);
          gWrap.appendChild(gHead);

          const card = document.createElement("div");
          card.className = "diary-group";

          for (const rec of g.items) {
            const itemEl = document.createElement("div");
            itemEl.className = "st-rec-item";

            const row = document.createElement("div");
            row.className = "st-rec-row";

            const left = document.createElement("div");
            left.className = "diary-left";
            const bar = document.createElement("div");
            bar.className = "diary-accent-bar";
            bar.style.backgroundColor = rec.kind === "worst" ? "var(--danger)" : g.color;
            const content = document.createElement("div");
            content.className = "diary-content";

            const kicker = document.createElement("div");
            kicker.className = "st-rec-kicker" + (rec.kind === "worst" ? " worst" : "");
            kicker.textContent = rec.label;
            content.appendChild(kicker);

            const primary = rec.items[0];
            const title = document.createElement("div");
            title.className = "diary-title";
            title.textContent = primary.title;
            content.appendChild(title);

            const metaBits = [primary.sub, primary.date ? formatNiceDate(primary.date) : ""].filter(Boolean);
            if (metaBits.length > 0) {
              const meta = document.createElement("div");
              meta.className = "diary-meta";
              meta.textContent = metaBits.join(" · ");
              content.appendChild(meta);
            }

            left.appendChild(bar);
            left.appendChild(content);
            row.appendChild(left);

            const right = document.createElement("div");
            right.className = "st-rec-right";
            const badge = document.createElement("span");
            badge.className = "st-rec-badge" + (rec.kind === "rating" ? " rating" : rec.kind === "worst" ? " worst" : "");
            badge.textContent = rec.valueText;
            right.appendChild(badge);

            const extraCount = rec.items.length - 1;
            if (extraCount > 0) {
              const isOpen = stState.expandedRecordKeys.has(rec.key);
              const moreBtn = document.createElement("button");
              moreBtn.type = "button";
              moreBtn.className = "st-activity-btn" + (isOpen ? " open" : "");
              moreBtn.textContent = isOpen ? "Hide" : `+${extraCount} more`;
              moreBtn.addEventListener("click", () => {
                if (stState.expandedRecordKeys.has(rec.key)) {
                  stState.expandedRecordKeys.delete(rec.key);
                } else {
                  stState.expandedRecordKeys.add(rec.key);
                }
                render();
              });
              right.appendChild(moreBtn);
            }

            row.appendChild(right);
            itemEl.appendChild(row);

            if (extraCount > 0 && stState.expandedRecordKeys.has(rec.key)) {
              const tiesBox = document.createElement("div");
              tiesBox.className = "st-rec-ties-list";
              for (const tiedIt of rec.items.slice(1)) {
                const tRow = document.createElement("div");
                tRow.className = "st-rec-tie-row";
                const tTitle = document.createElement("span");
                tTitle.className = "st-rec-tie-title";
                tTitle.textContent = tiedIt.sub ? `${tiedIt.title} · ${tiedIt.sub}` : tiedIt.title;
                const tDate = document.createElement("span");
                tDate.className = "st-rec-tie-date";
                tDate.textContent = tiedIt.date ? formatNiceDate(tiedIt.date) : "";
                tRow.appendChild(tTitle);
                tRow.appendChild(tDate);
                tiesBox.appendChild(tRow);
              }
              itemEl.appendChild(tiesBox);
            }

            card.appendChild(itemEl);
          }

          gWrap.appendChild(card);
          recSec.appendChild(gWrap);
        }
      }
      root.appendChild(recSec);
      return;
    }

    if (stState.achTab === "bigger") {
      const visibleAch = allEntries
        .filter((e) => normalizeCategoryKey(e.category) === "achievement" && inBounds(e.entry_date, bounds))
        .sort((a, b) => b.entry_date.localeCompare(a.entry_date));

      const achSec = document.createElement("div");
      achSec.className = "section-block";

      const head = document.createElement("div");
      head.className = "st-section-head";
      head.appendChild(buildSectionLabel(`Bigger Achievements (${visibleAch.length})`));
      const note = document.createElement("span");
      note.className = "st-ach-note";
      note.textContent = "Separate from habit stats";
      head.appendChild(note);
      achSec.appendChild(head);

      if (visibleAch.length === 0) {
        const empty = document.createElement("div");
        empty.className = "surface-card st-empty-card";
        empty.textContent = stState.achYearFilter === "all"
          ? "No Bigger Achievements logged yet. Use + → Bigger Achievements."
          : `No Bigger Achievements in ${stState.achYearFilter}.`;
        achSec.appendChild(empty);
      } else {
        const group = document.createElement("div");
        group.className = "diary-group";
        for (const e of visibleAch) {
          const d = e.details || {};
          const row = document.createElement("div");
          row.className = "diary-row achievement-row";
          const left = document.createElement("div");
          left.className = "diary-left";
          const bar = document.createElement("div");
          bar.className = "diary-accent-bar";
          bar.style.backgroundColor = CATEGORIES.achievement.color;
          const content = document.createElement("div");
          content.className = "diary-content";

          const kicker = document.createElement("div");
          kicker.className = "diary-achievement-kicker";
          kicker.textContent = formatNiceDate(e.entry_date);
          const title = document.createElement("div");
          title.className = "diary-title";
          title.textContent = d.title || "Achievement";
          content.appendChild(kicker);
          content.appendChild(title);

          const metaBits = [d.location, d.tag].filter(Boolean);
          if (metaBits.length > 0) {
            const meta = document.createElement("div");
            meta.className = "diary-meta";
            meta.textContent = metaBits.join(" · ");
            content.appendChild(meta);
          }
          if (e.note && e.note.trim()) {
            const n = document.createElement("div");
            n.className = "diary-note";
            n.textContent = e.note;
            content.appendChild(n);
          }
          left.appendChild(bar);
          left.appendChild(content);
          row.appendChild(left);
          group.appendChild(row);
        }
        achSec.appendChild(group);
      }
      root.appendChild(achSec);
      return;
    }

    // Reached Goals tab
    const visibleReached = allReached.filter((rg) => inBounds(rg.reachedDate, bounds));
    const rgSec = document.createElement("div");
    rgSec.className = "section-block";
    rgSec.appendChild(buildSectionLabel(`Reached Goals (${visibleReached.length})`));

    if (visibleReached.length === 0) {
      const empty = document.createElement("div");
      empty.className = "surface-card st-empty-card";
      empty.textContent = stState.achYearFilter === "all"
        ? "No reached goals yet. Completed personal goals, checklists and one-off milestones will appear here."
        : `No goals reached in ${stState.achYearFilter}.`;
      rgSec.appendChild(empty);
    } else {
      const group = document.createElement("div");
      group.className = "diary-group";
      for (const rg of visibleReached) {
        const row = document.createElement("div");
        row.className = "diary-row";
        const left = document.createElement("div");
        left.className = "diary-left";
        const bar = document.createElement("div");
        bar.className = "diary-accent-bar";
        bar.style.backgroundColor = rg.color;
        const content = document.createElement("div");
        content.className = "diary-content";

        const kicker = document.createElement("div");
        kicker.className = "diary-date-tag";
        kicker.style.color = "var(--success)";
        kicker.textContent = `Reached ${formatNiceDate(rg.reachedDate)}`;
        content.appendChild(kicker);

        const title = document.createElement("div");
        title.className = "diary-title";
        title.textContent = rg.title;
        content.appendChild(title);

        const metaBits = [];
        if (rg.detailText) metaBits.push(rg.detailText);
        if (rg.startsOn) metaBits.push(`Started ${formatNiceDate(rg.startsOn)}`);
        if (metaBits.length > 0) {
          const meta = document.createElement("div");
          meta.className = "diary-meta";
          meta.textContent = metaBits.join(" · ");
          content.appendChild(meta);
        }

        left.appendChild(bar);
        left.appendChild(content);

        const right = document.createElement("div");
        right.className = "st-rec-right";
        const bdg = document.createElement("span");
        bdg.className = "quota-badge passed";
        bdg.textContent = rg.badgeText;
        right.appendChild(bdg);
        if (rg.durationText) {
          const durEl = document.createElement("span");
          durEl.className = "st-rec-tie-date";
          durEl.textContent = rg.durationText;
          right.appendChild(durEl);
        }

        row.appendChild(left);
        row.appendChild(right);
        group.appendChild(row);
      }
      rgSec.appendChild(group);
    }

    root.appendChild(rgSec);
  }

  function render() {
    if (!root) return;
    destroyCharts();
    root.innerHTML = "";

    const materialsMap = new Map((state.materials || []).map((m) => [m.id, m]));
    const seasonsMap = new Map((state.seasons || []).map((s) => [s.id, s]));
    const episodesMap = new Map((state.episodes || []).map((ep) => [ep.id, ep]));
    const stagesMap = new Map((state.projectStages || []).map((s) => [s.id, s]));

    if (stState.view === "achievements") {
      renderAchievementsView(materialsMap);
      return;
    }

    if (stState.view === "title_list") {
      renderTitleListView(materialsMap, seasonsMap, episodesMap);
      return;
    }

    const allHabitEntries = (state.entries || []).filter(
      (e) => normalizeCategoryKey(e.category) !== "achievement"
    );
    const allTrips = state.trips || [];

    const bounds = getPeriodBounds(stState.periodMode, stState.anchorDate, allHabitEntries, allTrips);

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = "Stats";
    header.appendChild(h1);
    root.appendChild(header);

    renderModeSwitch(root);

    const seg = document.createElement("div");
    seg.className = "segmented st-period-seg";
    for (const [mKey, mLabel] of [["week", "Week"], ["month", "Month"], ["year", "Year"], ["all", "All"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn seg-btn-sm" + (stState.periodMode === mKey ? " active" : "");
      b.textContent = mLabel;
      b.addEventListener("click", () => {
        stState.periodMode = mKey;
        render();
      });
      seg.appendChild(b);
    }
    root.appendChild(seg);

    if (stState.periodMode !== "all") {
      const nav = document.createElement("div");
      nav.className = "month-nav st-period-nav";

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "icon-btn";
      prevBtn.setAttribute("aria-label", "Previous period");
      prevBtn.innerHTML = createBackIcon();
      prevBtn.addEventListener("click", () => {
        if (stState.periodMode === "week") stState.anchorDate = shiftDateKey(stState.anchorDate, -7);
        else if (stState.periodMode === "month") stState.anchorDate = shiftMonthAnchor(stState.anchorDate, -1);
        else stState.anchorDate = shiftYearAnchor(stState.anchorDate, -1);
        render();
      });

      const center = document.createElement("div");
      center.className = "st-period-center";
      const titleRow = document.createElement("div");
      titleRow.className = "month-center";
      const titleEl = document.createElement("h2");
      titleEl.className = "month-title";
      titleEl.textContent = bounds.label;
      titleRow.appendChild(titleEl);
      if (!isCurrentPeriod()) {
        const curBtn = document.createElement("button");
        curBtn.type = "button";
        curBtn.className = "text-pill";
        curBtn.textContent = "Current";
        curBtn.addEventListener("click", () => {
          stState.anchorDate = getTodayLocal();
          render();
        });
        titleRow.appendChild(curBtn);
      }
      const subEl = document.createElement("span");
      subEl.className = "st-period-sub";
      subEl.textContent = bounds.sub;
      center.appendChild(titleRow);
      center.appendChild(subEl);

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "icon-btn";
      nextBtn.setAttribute("aria-label", "Next period");
      nextBtn.innerHTML = createNextIcon();
      nextBtn.addEventListener("click", () => {
        if (stState.periodMode === "week") stState.anchorDate = shiftDateKey(stState.anchorDate, 7);
        else if (stState.periodMode === "month") stState.anchorDate = shiftMonthAnchor(stState.anchorDate, 1);
        else stState.anchorDate = shiftYearAnchor(stState.anchorDate, 1);
        render();
      });

      nav.appendChild(prevBtn);
      nav.appendChild(center);
      nav.appendChild(nextBtn);
      root.appendChild(nav);

      const jump = document.createElement("div");
      jump.className = "st-jump-row";
      const jLbl = document.createElement("span");
      jLbl.className = "field-label";
      jLbl.textContent = stState.periodMode === "year" ? "Jump to year" : stState.periodMode === "month" ? "Jump to month" : "Jump to date";

      const jIn = document.createElement("input");
      jIn.className = "bare-input compact-input";
      if (stState.periodMode === "year") {
        jIn.type = "number";
        jIn.min = "2000";
        jIn.max = "2100";
        jIn.value = stState.anchorDate.slice(0, 4);
        jIn.style.width = "88px";
        jIn.addEventListener("change", () => {
          const y = Number(jIn.value);
          if (y >= 2000 && y <= 2100) {
            stState.anchorDate = `${y}-01-01`;
            render();
          }
        });
      } else if (stState.periodMode === "month") {
        jIn.type = "month";
        jIn.value = stState.anchorDate.slice(0, 7);
        jIn.addEventListener("change", () => {
          if (jIn.value) {
            stState.anchorDate = `${jIn.value}-01`;
            render();
          }
        });
      } else {
        jIn.type = "date";
        jIn.value = stState.anchorDate;
        jIn.addEventListener("change", () => {
          if (jIn.value) {
            stState.anchorDate = jIn.value;
            render();
          }
        });
      }
      jump.appendChild(jLbl);
      jump.appendChild(jIn);
      root.appendChild(jump);
    }

    const catsWrap = document.createElement("div");
    catsWrap.className = "st-cats-wrap";
    const catsRow = document.createElement("div");
    catsRow.className = "wrap-chips";

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "chip" + (stState.selectedCats.length === 0 ? " active" : "");
    allBtn.textContent = "All";
    allBtn.addEventListener("click", () => {
      stState.selectedCats = [];
      resetCategorySubFilters();
      render();
    });
    catsRow.appendChild(allBtn);

    for (const key of HABIT_CAT_KEYS) {
      const cfg = CATEGORIES[key];
      const active = stState.selectedCats.includes(key);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (active ? " active" : "");
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.backgroundColor = cfg.color;
      const txt = document.createElement("span");
      txt.textContent = cfg.label;
      btn.appendChild(dot);
      btn.appendChild(txt);
      btn.addEventListener("click", () => {
        if (stState.selectedCats.includes(key)) {
          stState.selectedCats = stState.selectedCats.filter((k) => k !== key);
        } else {
          stState.selectedCats = [...stState.selectedCats, key];
        }
        resetCategorySubFilters();
        render();
      });
      catsRow.appendChild(btn);
    }

    catsWrap.appendChild(catsRow);
    const multiHint = document.createElement("span");
    multiHint.className = "st-multi-hint";
    multiHint.textContent = "Tap multiple categories to compare";
    catsWrap.appendChild(multiHint);
    root.appendChild(catsWrap);

    const singleCat = getSingleSelectedCat();
    const isAllSelected = stState.selectedCats.length === 0;
    const activeCatSet = isAllSelected ? new Set(HABIT_CAT_KEYS) : new Set(stState.selectedCats);

    const periodEntriesAllCats = allHabitEntries.filter((e) => inBounds(e.entry_date, bounds));
    const periodTripsAll = allTrips.filter((t) => tripOverlapsBounds(t, bounds));
    const includeTravel = activeCatSet.has("travel");

    let filteredEntries = periodEntriesAllCats.filter((e) => activeCatSet.has(normalizeCategoryKey(e.category)));
    const filteredTrips = includeTravel ? periodTripsAll : [];

    if (singleCat === "books" || singleCat === "film" || singleCat === "other_sports") {
      const subKeys = Object.keys(CATEGORIES[singleCat].subcategories);
      const subRow = document.createElement("div");
      subRow.className = "wrap-chips st-sub-row";
      for (const sk of ["all", ...subKeys]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip chip-sm" + (stState.subcategory === sk ? " active" : "");
        b.textContent = sk === "all"
          ? (singleCat === "other_sports" ? "All sports" : "All types")
          : getSubcategoryLabel(singleCat, sk);
        b.addEventListener("click", () => {
          stState.subcategory = sk;
          render();
        });
        subRow.appendChild(b);
      }
      root.appendChild(subRow);

      if (stState.subcategory !== "all") {
        filteredEntries = filteredEntries.filter((e) => getEffectiveSubcategory(e) === stState.subcategory);
      }
    } else if (singleCat === "projects") {
      const envsSet = new Set();
      const projMap = new Map();
      for (const e of filteredEntries) {
        const mat = e.material_id ? materialsMap.get(e.material_id) : null;
        if (mat?.meta?.environment) envsSet.add(mat.meta.environment);
        if (mat) projMap.set(mat.id, mat.title);
      }
      if (envsSet.size > 0 || projMap.size > 0) {
        const bar = document.createElement("div");
        bar.className = "surface-card st-filter-bar";
        const row = document.createElement("div");
        row.className = "two-col";

        const eSel = document.createElement("select");
        eSel.className = "bare-select compact-select";
        eSel.innerHTML = `<option value="all">All environments</option>`;
        for (const env of Array.from(envsSet).sort()) {
          const o = document.createElement("option");
          o.value = env;
          o.textContent = env;
          if (stState.envFilter === env) o.selected = true;
          eSel.appendChild(o);
        }
        eSel.addEventListener("change", () => {
          stState.envFilter = eSel.value;
          render();
        });
        row.appendChild(eSel);

        const pSel = document.createElement("select");
        pSel.className = "bare-select compact-select";
        pSel.innerHTML = `<option value="all">All projects</option>`;
        for (const [id, title] of Array.from(projMap.entries()).sort((a, b) => a[1].localeCompare(b[1]))) {
          const o = document.createElement("option");
          o.value = id;
          o.textContent = title;
          if (stState.projectFilter === id) o.selected = true;
          pSel.appendChild(o);
        }
        pSel.addEventListener("change", () => {
          stState.projectFilter = pSel.value;
          render();
        });
        row.appendChild(pSel);

        bar.appendChild(row);
        root.appendChild(bar);
      }

      if (stState.envFilter !== "all") {
        filteredEntries = filteredEntries.filter((e) => {
          const mat = e.material_id ? materialsMap.get(e.material_id) : null;
          return mat?.meta?.environment === stState.envFilter;
        });
      }
      if (stState.projectFilter !== "all") {
        filteredEntries = filteredEntries.filter((e) => e.material_id === stState.projectFilter);
      }
    } else if (singleCat === "travel") {
      const subRow = document.createElement("div");
      subRow.className = "wrap-chips st-sub-row";
      for (const [vk, vl] of [["overview", "Overview"], ["trips", "Trips"], ["museums", "Museums"]]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip chip-sm" + (stState.travelView === vk ? " active" : "");
        b.textContent = vl;
        b.addEventListener("click", () => {
          stState.travelView = vk;
          render();
        });
        subRow.appendChild(b);
      }
      root.appendChild(subRow);
    }

    // --- KPI Tiles ---
    const totalMin = filteredEntries.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
    const activeDates = new Set(filteredEntries.map((e) => e.entry_date));
    if (includeTravel) {
      for (const dk of getUniqueTripDays(filteredTrips, bounds)) activeDates.add(dk);
    }
    const rOverall = computeRatingStats(filteredEntries);

    const kpiGrid = document.createElement("div");
    kpiGrid.className = "stats-grid stats-grid-4";

    if (singleCat === "gym") {
      const weights = filteredEntries
        .map((e) => getGymEntryTopWeight(e).weight)
        .filter((w) => w > 0);
      kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Sessions"));
      kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Total time"));
      kpiGrid.appendChild(buildStatTile(weights.length > 0 ? `${formatNumCompact(Math.max(...weights))} kg` : "—", "Top weight"));
      kpiGrid.appendChild(buildStatTile(rOverall.mean !== null ? `★ ${rOverall.mean.toFixed(1)}` : "—", "Avg rating"));
    } else if (singleCat === "running") {
      const totalKm = filteredEntries.reduce((s, e) => s + (Number(e.details?.distance_km) || 0), 0);
      const paceEntries = filteredEntries.filter((e) => (Number(e.details?.distance_km) || 0) > 0 && (Number(e.details?.duration_min) || 0) > 0);
      const pKm = paceEntries.reduce((s, e) => s + Number(e.details.distance_km), 0);
      const pMin = paceEntries.reduce((s, e) => s + Number(e.details.duration_min), 0);
      kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Runs"));
      kpiGrid.appendChild(buildStatTile(totalKm > 0 ? `${totalKm.toFixed(1)} km` : "0 km", "Distance"));
      kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Total time"));
      kpiGrid.appendChild(buildStatTile(formatPace(pMin, pKm), "Avg pace"));
    } else if (singleCat === "hiking") {
      const totalKm = filteredEntries.reduce((s, e) => s + (Number(e.details?.distance_km) || 0), 0);
      const summits = new Set(
        filteredEntries.map((e) => (e.details?.summit || "").trim().toLowerCase()).filter(Boolean)
      );
      const hCountries = new Set(
        filteredEntries.map((e) => (e.details?.country || "").trim().toLowerCase()).filter(Boolean)
      );
      kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Hikes"));
      kpiGrid.appendChild(buildStatTile(String(summits.size), "Summits"));
      kpiGrid.appendChild(buildStatTile(totalKm > 0 ? `${totalKm.toFixed(1)} km` : "—", "Distance"));
      kpiGrid.appendChild(buildStatTile(String(hCountries.size), hCountries.size === 1 ? "Country" : "Countries"));
    } else if (singleCat === "other_sports") {
      if (stState.subcategory === "swimming") {
        const totalM = filteredEntries.reduce((s, e) => s + (Number(e.details?.distance_m) || 0), 0);
        const totalLaps = filteredEntries.reduce((s, e) => s + (Number(e.details?.laps) || 0), 0);
        kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Sessions"));
        kpiGrid.appendChild(buildStatTile(totalM > 0 ? `${Math.round(totalM)} m` : "—", "Distance"));
        kpiGrid.appendChild(buildStatTile(totalLaps > 0 ? String(Math.round(totalLaps)) : "—", "Laps"));
        kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Total time"));
      } else if (stState.subcategory === "climbing") {
        const totalRoutes = filteredEntries.reduce((s, e) => s + (Number(e.details?.routes_count) || 0), 0);
        kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Sessions"));
        kpiGrid.appendChild(buildStatTile(totalRoutes > 0 ? String(Math.round(totalRoutes)) : "—", "Routes"));
        kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Total time"));
        kpiGrid.appendChild(buildStatTile(rOverall.mean !== null ? `★ ${rOverall.mean.toFixed(1)}` : "—", "Avg rating"));
      } else if (stState.subcategory === "rollerblading" || stState.subcategory === "other") {
        const totalKm = filteredEntries.reduce((s, e) => s + (Number(e.details?.distance_km) || 0), 0);
        kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Sessions"));
        kpiGrid.appendChild(buildStatTile(totalKm > 0 ? `${totalKm.toFixed(1)} km` : "—", "Distance"));
        kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Total time"));
        kpiGrid.appendChild(buildStatTile(rOverall.mean !== null ? `★ ${rOverall.mean.toFixed(1)}` : "—", "Avg rating"));
      } else if (stState.subcategory === "yoga") {
        const types = new Set(
          filteredEntries.map((e) => (e.details?.yoga_type || "").trim().toLowerCase()).filter(Boolean)
        );
        kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Sessions"));
        kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Total time"));
        kpiGrid.appendChild(buildStatTile(String(types.size), "Unique types"));
        kpiGrid.appendChild(buildStatTile(rOverall.mean !== null ? `★ ${rOverall.mean.toFixed(1)}` : "—", "Avg rating"));
      } else {
        const uniqueSports = new Set(
          filteredEntries.map((e) => {
            const sub = getEffectiveSubcategory(e);
            if (sub === "other" && e.details?.sport_name) return `other:${e.details.sport_name.trim().toLowerCase()}`;
            return sub || "other";
          })
        );
        kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Sessions"));
        kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Total time"));
        kpiGrid.appendChild(buildStatTile(String(uniqueSports.size), uniqueSports.size === 1 ? "Sport" : "Sports"));
        kpiGrid.appendChild(buildStatTile(rOverall.mean !== null ? `★ ${rOverall.mean.toFixed(1)}` : "—", "Avg rating"));
      }
    } else if (singleCat === "language") {
      const langs = new Set(
        filteredEntries.map((e) => (e.details?.language_name || "").trim().toLowerCase()).filter(Boolean)
      );
      kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Sessions"));
      kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Total time"));
      kpiGrid.appendChild(buildStatTile(String(langs.size), langs.size === 1 ? "Language" : "Languages"));
      kpiGrid.appendChild(buildStatTile(rOverall.mean !== null ? `★ ${rOverall.mean.toFixed(1)}` : "—", "Avg rating"));
    } else if (singleCat === "books") {
      const totalPages = filteredEntries.reduce((s, e) => s + (Number(e.details?.pages) || 0), 0);
      const finishedSet = new Set();
      for (const e of filteredEntries) {
        if (e.details?.finished_book === true) finishedSet.add(e.material_id || `manual:${e.id}`);
      }
      for (const m of (state.materials || [])) {
        if (m.category === "books" && m.status === "completed" && inBounds(m.completed_at, bounds)) {
          if (stState.subcategory === "all" || m.subcategory === stState.subcategory) {
            finishedSet.add(m.id);
          }
        }
      }
      kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Logs"));
      kpiGrid.appendChild(buildStatTile(String(Math.round(totalPages)), "Pages read"));
      kpiGrid.appendChild(buildStatTile(String(finishedSet.size), "Finished"));
      kpiGrid.appendChild(buildStatTile(rOverall.mean !== null ? `★ ${rOverall.mean.toFixed(1)}` : "—", "Avg rating"));
    } else if (singleCat === "film") {
      const uniqueCount = groupEntriesByTitle(filteredEntries, "film", materialsMap).length;
      kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Watches"));
      kpiGrid.appendChild(buildStatTile(String(uniqueCount), "Unique titles"));
      kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Watch time"));
      kpiGrid.appendChild(buildStatTile(rOverall.mean !== null ? `★ ${rOverall.mean.toFixed(1)}` : "—", "Avg rating"));
    } else if (singleCat === "projects") {
      const projs = new Set(filteredEntries.map((e) => e.material_id).filter(Boolean));
      const stages = new Set(filteredEntries.map((e) => e.stage_id).filter(Boolean));
      kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Sessions"));
      kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Total time"));
      kpiGrid.appendChild(buildStatTile(String(projs.size), projs.size === 1 ? "Project" : "Projects"));
      kpiGrid.appendChild(buildStatTile(String(stages.size), stages.size === 1 ? "Stage" : "Stages"));
    } else if (singleCat === "travel") {
      const tripDaysCount = getUniqueTripDays(filteredTrips, bounds).size;
      const periodHikes = periodEntriesAllCats.filter((e) => normalizeCategoryKey(e.category) === "hiking");
      const places = collectTravelPlaces(filteredTrips, [...filteredEntries, ...periodHikes], materialsMap);
      let spent = 0;
      for (const t of filteredTrips) {
        if (bounds.mode === "all" || inBounds(t.start_date, bounds)) {
          spent += computeTripStats(t, state).manualTotal;
        }
      }
      for (const e of filteredEntries) {
        if (e.subcategory === "museum") spent += getMuseumEntryPrice(e, materialsMap);
      }
      kpiGrid.appendChild(buildStatTile(String(filteredTrips.length), filteredTrips.length === 1 ? "Trip" : "Trips"));
      kpiGrid.appendChild(buildStatTile(String(tripDaysCount), tripDaysCount === 1 ? "Trip day" : "Trip days"));
      kpiGrid.appendChild(buildStatTile(String(places.countries.length), places.countries.length === 1 ? "Country" : "Countries"));
      kpiGrid.appendChild(buildStatTile(spent > 0 ? formatPLN(spent) : "0 PLN", "Spent"));
    } else {
      kpiGrid.appendChild(buildStatTile(String(filteredEntries.length), "Logs"));
      kpiGrid.appendChild(buildStatTile(String(activeDates.size), "Active days"));
      kpiGrid.appendChild(buildStatTile(formatDuration(totalMin) || "0 min", "Time logged"));
      kpiGrid.appendChild(buildStatTile(rOverall.mean !== null ? `★ ${rOverall.mean.toFixed(1)}` : "—", "Avg rating"));
    }

    root.appendChild(kpiGrid);

    // --- Activity Timeline Chart ---
    const availableMetrics = [{ key: "logs", label: "Logs", isInt: true }];
    if (singleCat === "travel") {
      availableMetrics.unshift({ key: "trip_days", label: "Trip days", isInt: true });
      availableMetrics.push({ key: "pln", label: "PLN", isInt: false });
    } else {
      availableMetrics.push({ key: "minutes", label: "Minutes", isInt: true });
      if (singleCat === "books") availableMetrics.push({ key: "pages", label: "Pages", isInt: true });
      if (
        singleCat === "running"
        || singleCat === "hiking"
        || (singleCat === "other_sports" && (stState.subcategory === "rollerblading" || stState.subcategory === "other"))
      ) {
        availableMetrics.push({ key: "km", label: "km", isInt: false });
      }
    }

    if (!availableMetrics.some((m) => m.key === stState.timelineMetric)) {
      stState.timelineMetric = availableMetrics[0].key;
    }
    const activeMetricObj = availableMetrics.find((m) => m.key === stState.timelineMetric);

    const chartSec = document.createElement("div");
    chartSec.className = "section-block";
    const chartHead = document.createElement("div");
    chartHead.className = "st-section-head";
    chartHead.appendChild(buildSectionLabel("Activity over time"));

    if (availableMetrics.length > 1) {
      const mSeg = document.createElement("div");
      mSeg.className = "segmented";
      for (const m of availableMetrics) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn seg-btn-sm" + (stState.timelineMetric === m.key ? " active" : "");
        b.textContent = m.label;
        b.addEventListener("click", () => {
          stState.timelineMetric = m.key;
          render();
        });
        mSeg.appendChild(b);
      }
      chartHead.appendChild(mSeg);
    }
    chartSec.appendChild(chartHead);

    const chartColor = singleCat ? CATEGORIES[singleCat].color : "#0a84ff";
    const buckets = buildTimelineBuckets(bounds, filteredEntries, filteredTrips, activeMetricObj.key);
    renderTimelineChartCard(chartSec, {
      buckets,
      metricLabel: activeMetricObj.label,
      color: chartColor,
      isInteger: activeMetricObj.isInt,
    });
    root.appendChild(chartSec);

    if (!singleCat) {
      const byCat = new Map();
      for (const e of filteredEntries) {
        const k = normalizeCategoryKey(e.category);
        if (!byCat.has(k)) byCat.set(k, { key: k, count: 0, min: 0 });
        const rec = byCat.get(k);
        rec.count += 1;
        rec.min += Number(e.details?.duration_min) || 0;
      }

      if (byCat.size > 0) {
        const bRows = Array.from(byCat.values())
          .sort((a, b) => b.count - a.count)
          .map((rec) => {
            const cfg = getCategoryConfig(rec.key);
            const share = Math.round((rec.count / filteredEntries.length) * 100);
            return {
              label: cfg.label,
              metric: rec.count,
              share,
              min: rec.min,
              color: cfg.color,
            };
          });
        const bSec = document.createElement("div");
        bSec.className = "section-block";
        bSec.appendChild(buildSectionLabel("Category breakdown"));
        bSec.appendChild(
          buildBreakdownCard(bRows, bRows[0].metric, null, (r) => {
            const parts = [`${r.metric} (${r.share}%)`];
            const dStr = formatDuration(r.min);
            if (dStr) parts.push(dStr);
            return parts.join(" · ");
          })
        );
        root.appendChild(bSec);
      }
    }

    if (singleCat === "gym") {
      const mMap = new Map();
      for (const e of filteredEntries) {
        for (const mu of (Array.isArray(e.details?.muscles) ? e.details.muscles : [])) {
          mMap.set(mu, (mMap.get(mu) || 0) + 1);
        }
      }
      if (mMap.size > 0) {
        const rows = Array.from(mMap.entries())
          .map(([label, metric]) => ({ label, metric }))
          .sort((a, b) => b.metric - a.metric);
        const s = document.createElement("div");
        s.className = "section-block";
        s.appendChild(buildSectionLabel("Muscle groups"));
        s.appendChild(buildBreakdownCard(rows, rows[0].metric, CATEGORIES.gym.color, (r) => `${r.metric}×`));
        root.appendChild(s);
      }
    } else if (singleCat === "other_sports") {
      if (stState.subcategory === "all") {
        const spMap = new Map();
        for (const e of filteredEntries) {
          const sub = getEffectiveSubcategory(e) || "other";
          const label = sub === "other" && e.details?.sport_name
            ? e.details.sport_name.trim()
            : getSubcategoryLabel("other_sports", sub);
          const k = label.toLowerCase();
          if (!spMap.has(k)) spMap.set(k, { label, metric: 0, min: 0 });
          spMap.get(k).metric += 1;
          spMap.get(k).min += Number(e.details?.duration_min) || 0;
        }
        if (spMap.size > 0) {
          const rows = Array.from(spMap.values()).sort((a, b) => b.metric - a.metric || b.min - a.min);
          const s = document.createElement("div");
          s.className = "section-block";
          s.appendChild(buildSectionLabel("Sports breakdown"));
          s.appendChild(buildBreakdownCard(
            rows,
            rows[0].metric,
            CATEGORIES.other_sports.color,
            (r) => `${r.metric}×${r.min > 0 ? ` · ${formatDuration(r.min)}` : ""}`
          ));
          root.appendChild(s);
        }
      } else if (stState.subcategory === "yoga") {
        const yMap = new Map();
        for (const e of filteredEntries) {
          const raw = (e.details?.yoga_type || "").trim() || "Unspecified";
          const k = raw.toLowerCase();
          if (!yMap.has(k)) yMap.set(k, { label: raw, metric: 0, min: 0 });
          yMap.get(k).metric += 1;
          yMap.get(k).min += Number(e.details?.duration_min) || 0;
        }
        if (yMap.size > 0) {
          const rows = Array.from(yMap.values()).sort((a, b) => b.metric - a.metric || b.min - a.min);
          const s = document.createElement("div");
          s.className = "section-block";
          s.appendChild(buildSectionLabel("Yoga types"));
          s.appendChild(buildBreakdownCard(
            rows,
            rows[0].metric,
            CATEGORIES.other_sports.color,
            (r) => `${r.metric}×${r.min > 0 ? ` · ${formatDuration(r.min)}` : ""}`
          ));
          root.appendChild(s);
        }
      } else if (stState.subcategory === "climbing") {
        const clMap = new Map();
        for (const e of filteredEntries) {
          const raw = (e.details?.climb_style || "").trim() || "Unspecified";
          const k = raw.toLowerCase();
          if (!clMap.has(k)) clMap.set(k, { label: raw, metric: 0, min: 0 });
          clMap.get(k).metric += 1;
          clMap.get(k).min += Number(e.details?.duration_min) || 0;
        }
        if (clMap.size > 0) {
          const rows = Array.from(clMap.values()).sort((a, b) => b.metric - a.metric);
          const s = document.createElement("div");
          s.className = "section-block";
          s.appendChild(buildSectionLabel("Climbing styles"));
          s.appendChild(buildBreakdownCard(
            rows,
            rows[0].metric,
            CATEGORIES.other_sports.color,
            (r) => `${r.metric}×${r.min > 0 ? ` · ${formatDuration(r.min)}` : ""}`
          ));
          root.appendChild(s);
        }
      }
    } else if (singleCat === "language") {
      const lMap = new Map();
      for (const e of filteredEntries) {
        const raw = (e.details?.language_name || "").trim() || "Unspecified";
        const k = raw.toLowerCase();
        if (!lMap.has(k)) lMap.set(k, { label: raw, metric: 0, min: 0 });
        lMap.get(k).metric += Number(e.details?.duration_min) || 0;
        lMap.get(k).min += Number(e.details?.duration_min) || 0;
        lMap.get(k).sessions = (lMap.get(k).sessions || 0) + 1;
      }
      if (lMap.size > 0) {
        const rows = Array.from(lMap.values()).sort((a, b) => b.metric - a.metric);
        const s = document.createElement("div");
        s.className = "section-block";
        s.appendChild(buildSectionLabel("Languages"));
        s.appendChild(buildBreakdownCard(
          rows,
          Math.max(1, rows[0].metric),
          CATEGORIES.language.color,
          (r) => `${r.sessions}× · ${formatDuration(r.min) || "0 min"}`
        ));
        root.appendChild(s);
      }
    } else if (singleCat === "hiking") {
      const cMap = new Map();
      const sMap = new Map();
      for (const e of filteredEntries) {
        const cRaw = (e.details?.country || "").trim();
        if (cRaw) {
          const ck = cRaw.toLowerCase();
          if (!cMap.has(ck)) cMap.set(ck, { label: cRaw, metric: 0 });
          cMap.get(ck).metric += 1;
        }
        const sRaw = (e.details?.summit || "").trim();
        if (sRaw) {
          const sk = sRaw.toLowerCase();
          if (!sMap.has(sk)) sMap.set(sk, { label: sRaw, metric: 0, km: 0 });
          sMap.get(sk).metric += 1;
          sMap.get(sk).km += Number(e.details?.distance_km) || 0;
        }
      }
      if (cMap.size > 0) {
        const rows = Array.from(cMap.values()).sort((a, b) => b.metric - a.metric);
        const s = document.createElement("div");
        s.className = "section-block";
        s.appendChild(buildSectionLabel("Hiking countries"));
        s.appendChild(buildBreakdownCard(rows, rows[0].metric, CATEGORIES.hiking.color, (r) => `${r.metric} ${r.metric === 1 ? "hike" : "hikes"}`));
        root.appendChild(s);
      }
      if (sMap.size > 0) {
        const rows = Array.from(sMap.values()).sort((a, b) => b.metric - a.metric || a.label.localeCompare(b.label));
        const s = document.createElement("div");
        s.className = "section-block";
        s.appendChild(buildSectionLabel("Summits"));
        s.appendChild(buildBreakdownCard(
          rows,
          rows[0].metric,
          CATEGORIES.hiking.color,
          (r) => `${r.metric}×${r.km > 0 ? ` · ${r.km.toFixed(1)} km` : ""}`
        ));
        root.appendChild(s);
      }
    } else if (singleCat === "projects") {
      const targetMap = new Map();
      const byStage = stState.projectFilter !== "all";
      for (const e of filteredEntries) {
        const key = byStage ? (e.stage_id || "__direct__") : (e.material_id || "__manual__");
        const label = byStage
          ? (e.stage_id && stagesMap.has(e.stage_id) ? stagesMap.get(e.stage_id).title : "Direct (no stage)")
          : (e.material_id && materialsMap.has(e.material_id) ? materialsMap.get(e.material_id).title : (e.details?.topic || "Manual"));
        if (!targetMap.has(key)) targetMap.set(key, { label, metric: 0, sessions: 0 });
        targetMap.get(key).metric += Number(e.details?.duration_min) || 0;
        targetMap.get(key).sessions += 1;
      }
      if (targetMap.size > 0) {
        const rows = Array.from(targetMap.values()).sort((a, b) => b.metric - a.metric);
        const s = document.createElement("div");
        s.className = "section-block";
        s.appendChild(buildSectionLabel(byStage ? "Time by stage" : "Time by project"));
        s.appendChild(buildBreakdownCard(
          rows,
          Math.max(1, rows[0].metric),
          CATEGORIES.projects.color,
          (r) => `${r.sessions}× · ${formatDuration(r.metric) || "0 min"}`
        ));
        root.appendChild(s);
      }
    } else if (singleCat === "travel") {
      const periodHikes = periodEntriesAllCats.filter((e) => normalizeCategoryKey(e.category) === "hiking");
      renderTravelDetails(root, {
        periodTrips: filteredTrips,
        periodTravelEntries: filteredEntries,
        periodHikes,
        bounds,
        materialsMap,
      });
    }

    if (singleCat) {
      const rTitle = (singleCat === "books" || singleCat === "film" || singleCat === "other_sports") && stState.subcategory !== "all"
        ? getSubcategoryLabel(singleCat, stState.subcategory)
        : CATEGORIES[singleCat].label;
      renderRatingsSection(root, {
        entries: filteredEntries,
        scopeTitle: rTitle,
        color: CATEGORIES[singleCat].color,
        showScopeChips: false,
        scopeOptions: [],
        currentScope: "all",
        isBooksOnly: singleCat === "books",
      });
    } else {
      const scopeOptions = [{ key: "all", label: "All rated", filter: () => true }];
      for (const ck of HABIT_CAT_KEYS) {
        const catRated = filteredEntries.filter((e) => normalizeCategoryKey(e.category) === ck && getNumericRating(e) !== null);
        if (catRated.length > 0) {
          scopeOptions.push({
            key: `cat:${ck}`,
            label: CATEGORIES[ck].label,
            color: CATEGORIES[ck].color,
            isBooks: ck === "books",
            filter: (e) => normalizeCategoryKey(e.category) === ck,
          });
          if (CATEGORIES[ck].subcategories && Object.keys(CATEGORIES[ck].subcategories).length > 1) {
            for (const sk of Object.keys(CATEGORIES[ck].subcategories)) {
              const subRated = catRated.filter((e) => getEffectiveSubcategory(e) === sk);
              if (subRated.length > 0) {
                scopeOptions.push({
                  key: `sub:${ck}:${sk}`,
                  label: getSubcategoryLabel(ck, sk),
                  color: CATEGORIES[ck].color,
                  isBooks: ck === "books",
                  filter: (e) => normalizeCategoryKey(e.category) === ck && getEffectiveSubcategory(e) === sk,
                });
              }
            }
          }
        }
      }

      if (!scopeOptions.some((o) => o.key === stState.ratingScope)) {
        stState.ratingScope = "all";
      }
      const chosen = scopeOptions.find((o) => o.key === stState.ratingScope) || scopeOptions[0];
      renderRatingsSection(root, {
        entries: filteredEntries.filter(chosen.filter),
        scopeTitle: chosen.key === "all" ? "" : chosen.label,
        color: chosen.color || "rgba(255, 214, 10, 0.85)",
        showScopeChips: true,
        scopeOptions,
        currentScope: chosen.key,
        isBooksOnly: Boolean(chosen.isBooks),
      });
    }

    if (singleCat === "film") {
      const uniqueCount = groupEntriesByTitle(filteredEntries, "film", materialsMap).length;
      const sec = document.createElement("div");
      sec.className = "section-block";
      sec.appendChild(buildListEntryCard({
        title: "Watched films",
        subtitle: filteredEntries.length > 0
          ? `${uniqueCount} ${uniqueCount === 1 ? "title" : "titles"} · ${filteredEntries.length} ${filteredEntries.length === 1 ? "watch" : "watches"} · Search, filter & sort`
          : "No films in this period · Tap to browse all",
        color: CATEGORIES.film.color,
        onClick: () => openTitleList("film", stState.subcategory),
      }));
      root.appendChild(sec);
    } else if (singleCat === "books") {
      const uniqueCount = groupEntriesByTitle(filteredEntries, "books", materialsMap).length;
      const sec = document.createElement("div");
      sec.className = "section-block";
      sec.appendChild(buildListEntryCard({
        title: "Read & logged books",
        subtitle: filteredEntries.length > 0
          ? `${uniqueCount} ${uniqueCount === 1 ? "title" : "titles"} · ${filteredEntries.length} ${filteredEntries.length === 1 ? "log" : "logs"} · Search, filter & sort`
          : "No books in this period · Tap to browse all",
        color: CATEGORIES.books.color,
        onClick: () => openTitleList("books", stState.subcategory),
      }));
      root.appendChild(sec);
    }
  }

  return { render };
}