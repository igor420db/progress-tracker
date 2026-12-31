import {
  CATEGORIES,
  MATERIAL_STATUSES,
  normalizeCategoryKey,
  getCategoryConfig,
  getSubcategoryLabel,
} from "./config.js";
import { formatRating, getTodayLocal, formatShortDate, parseDateKey } from "./utils.js";

const LIB_CATEGORIES = ["books", "film", "projects", "travel"];
const PROJECT_ENVIRONMENTS = ["Koło naukowe", "Studia", "Personal", "Praca"];

export const TRIP_EXPENSE_KEYS = [
  { key: "flights", label: "Flights" },
  { key: "local_transport", label: "Local transport" },
  { key: "accommodation", label: "Accommodation" },
  { key: "food", label: "Food" },
  { key: "attractions", label: "Attractions / tickets" },
  { key: "other", label: "Extra / other" },
];

export const TRANSPORT_PRESETS = [
  "Plane",
  "Train",
  "Bus",
  "Car",
  "Ferry",
  "Bike",
  "Hitchhiking",
  "Other",
];

function formatNiceDate(dateKey) {
  if (!dateKey) return "";
  return parseDateKey(dateKey).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateRange(startedAt, completedAt) {
  if (startedAt && completedAt) return `${formatNiceDate(startedAt)} – ${formatNiceDate(completedAt)}`;
  if (startedAt) return `${formatNiceDate(startedAt)} – Ongoing`;
  if (completedAt) return `Finished ${formatNiceDate(completedAt)}`;
  return "";
}

function formatCommunityRating(val) {
  if (val === null || val === undefined || val === "") return "";
  const num = Number(val);
  if (Number.isNaN(num)) return "";
  return Number.isInteger(num) ? String(num) : String(Math.round(num * 100) / 100);
}

export function formatPLN(amount) {
  const num = Math.round((Number(amount) || 0) * 100) / 100;
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.00$/, "");
  return `${formatted} PLN`;
}

export function formatDuration(totalMin) {
  const min = Math.round(Number(totalMin) || 0);
  if (min <= 0) return "";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rem = min % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

export function getTripDays(trip) {
  if (!trip?.start_date || !trip?.end_date) return 1;
  const [y1, m1, d1] = trip.start_date.split("-").map(Number);
  const [y2, m2, d2] = trip.end_date.split("-").map(Number);
  const diff = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  return Math.max(1, diff + 1);
}

export function getMuseumEntryPrice(entry, materialsMap) {
  const raw = entry.details?.ticket_price_pln;
  if (raw !== undefined && raw !== null && raw !== "") {
    const n = Number(raw);
    return Number.isNaN(n) ? 0 : Math.max(0, n);
  }
  if (entry.material_id) {
    const mat = materialsMap.get(entry.material_id);
    const mRaw = mat?.meta?.ticket_price_pln;
    if (mRaw !== undefined && mRaw !== null && mRaw !== "") {
      const n = Number(mRaw);
      return Number.isNaN(n) ? 0 : Math.max(0, n);
    }
  }
  return 0;
}

export function computeTripStats(trip, state) {
  const materialsMap = new Map((state.materials || []).map((m) => [m.id, m]));
  const linkedEntries = (state.entries || []).filter((e) => e.trip_id === trip.id);
  const linkedMuseums = linkedEntries.filter(
    (e) => normalizeCategoryKey(e.category) === "travel" && e.subcategory === "museum"
  );
  const linkedHikes = linkedEntries.filter((e) => normalizeCategoryKey(e.category) === "hiking");

  const exp = trip.expenses || {};
  let manualTotal = 0;
  const breakdown = [];
  for (const item of TRIP_EXPENSE_KEYS) {
    const val = Number(exp[item.key]) || 0;
    if (val > 0) {
      manualTotal += val;
      breakdown.push({ key: item.key, label: item.label, value: Math.round(val * 100) / 100, isAuto: false });
    }
  }

  let museumsTotal = 0;
  for (const mEntry of linkedMuseums) {
    museumsTotal += getMuseumEntryPrice(mEntry, materialsMap);
  }
  museumsTotal = Math.round(museumsTotal * 100) / 100;

  if (museumsTotal > 0) {
    breakdown.push({ key: "museums_auto", label: "Museums (auto)", value: museumsTotal, isAuto: true });
  }

  const totalPLN = Math.round((manualTotal + museumsTotal) * 100) / 100;
  const days = getTripDays(trip);
  const perDayPLN = days > 0 ? Math.round((totalPLN / days) * 100) / 100 : 0;

  const countries = Array.isArray(trip.countries) ? trip.countries.filter(Boolean) : [];
  const cities = Array.isArray(trip.cities) ? trip.cities.filter(Boolean) : [];
  const transports = Array.isArray(trip.transport_modes) ? trip.transport_modes.filter(Boolean) : [];

  return {
    days,
    countries,
    cities,
    transports,
    linkedEntries,
    linkedMuseums,
    linkedHikes,
    manualTotal: Math.round(manualTotal * 100) / 100,
    museumsTotal,
    totalPLN,
    perDayPLN,
    breakdown,
  };
}

export function computeMaterialProgress(mat, state) {
  const logs = state.entries.filter((e) => e.material_id === mat.id);
  const totalMin = logs.reduce((sum, e) => sum + (Number(e.details?.duration_min) || 0), 0);
  const pagesRead = logs.reduce((sum, e) => sum + (Number(e.details?.pages) || 0), 0);
  const ratings = logs
    .map((e) => e.rating ?? e.details?.rating)
    .filter((r) => r !== null && r !== undefined && r !== "")
    .map(Number);
  const avgRating = ratings.length > 0
    ? ratings.reduce((sum, v) => sum + v, 0) / ratings.length
    : null;

  const totalPages = Number(mat.meta?.total_pages) || 0;
  const totalDur = Number(mat.meta?.total_duration_min) || 0;
  const runtimeMin = Number(mat.meta?.duration_min) || 0;

  let pct = null;
  let watchedIds = new Set();
  let totalEps = 0;
  let seriesTotalEpMin = 0;
  let totalSpent = 0;

  if (mat.subcategory === "book" && totalPages > 0) {
    pct = Math.min(100, Math.round((pagesRead / totalPages) * 100));
  } else if (mat.subcategory === "audiobook" && totalDur > 0) {
    pct = Math.min(100, Math.round((totalMin / totalDur) * 100));
  } else if (mat.subcategory === "series") {
    const eps = state.episodes.filter((ep) => ep.material_id === mat.id);
    totalEps = eps.length;
    seriesTotalEpMin = eps.reduce((sum, ep) => sum + (Number(ep.duration_min) || 0), 0);
    watchedIds = new Set(logs.filter((e) => e.episode_id).map((e) => e.episode_id));
    if (totalEps > 0) {
      pct = Math.min(100, Math.round((watchedIds.size / totalEps) * 100));
    }
  } else if (mat.subcategory === "museum") {
    const materialsMap = new Map([[mat.id, mat]]);
    totalSpent = Math.round(logs.reduce((s, e) => s + getMuseumEntryPrice(e, materialsMap), 0) * 100) / 100;
  }

  return {
    logs,
    totalMin,
    pagesRead,
    totalPages,
    totalDur,
    runtimeMin,
    seriesTotalEpMin,
    avgRating,
    watchedIds,
    watchedCount: watchedIds.size,
    totalEps,
    totalSpent,
    pct,
  };
}

function getMaterialLengthForSort(mat, stats) {
  if (mat.subcategory === "book") return stats.totalPages || stats.pagesRead || 0;
  if (mat.subcategory === "audiobook") return stats.totalDur || stats.totalMin || 0;
  if (mat.subcategory === "movie" || mat.subcategory === "short_film") return stats.runtimeMin || stats.totalMin || 0;
  if (mat.subcategory === "series") return stats.seriesTotalEpMin || stats.totalMin || 0;
  return stats.totalMin || 0;
}

function parseTags(raw) {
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

function formatMuseumAddress(meta) {
  if (!meta) return "";
  return [meta.street, meta.city, meta.country].filter((x) => x && String(x).trim()).join(", ");
}

function getCreatorLabel(category, subcategory) {
  if (category === "books") return "Author(s) (optional, comma-separated)";
  if (category === "film") {
    return subcategory === "series"
      ? "Creator(s) / showrunner(s) (optional)"
      : "Director(s) (optional, comma-separated)";
  }
  return "Stack / context (optional)";
}

function createBackIcon() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="15 18 9 12 15 6"></polyline>
    </svg>`;
}

function createEditIcon() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 20h9"></path>
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path>
    </svg>`;
}

function createTrashIcon() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
      <path d="M10 11v6M14 11v6"></path>
    </svg>`;
}

function createChipListEditor({ label, placeholder, initialItems = [] }) {
  const items = Array.isArray(initialItems) ? [...initialItems] : [];

  const wrap = document.createElement("div");
  wrap.className = "field-stack";

  const lbl = document.createElement("label");
  lbl.className = "field-label";

  const inputRow = document.createElement("div");
  inputRow.className = "chip-editor-row";

  const input = document.createElement("input");
  input.type = "text";
  input.className = "bare-input";
  input.placeholder = placeholder;

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "mini-action-btn primary";
  addBtn.textContent = "+ Add";

  inputRow.appendChild(input);
  inputRow.appendChild(addBtn);

  const listEl = document.createElement("div");
  listEl.className = "chip-editor-list";

  const renderChips = () => {
    lbl.textContent = items.length > 0 ? `${label} (${items.length})` : label;
    listEl.innerHTML = "";
    listEl.classList.toggle("hidden", items.length === 0);

    items.forEach((item, idx) => {
      const chip = document.createElement("span");
      chip.className = "removable-chip";
      const txt = document.createElement("span");
      txt.textContent = item;
      const xBtn = document.createElement("button");
      xBtn.type = "button";
      xBtn.className = "removable-chip-x";
      xBtn.setAttribute("aria-label", `Remove ${item}`);
      xBtn.textContent = "×";
      xBtn.addEventListener("click", () => {
        items.splice(idx, 1);
        renderChips();
      });
      chip.appendChild(txt);
      chip.appendChild(xBtn);
      listEl.appendChild(chip);
    });
  };

  const addFromInput = () => {
    const raw = input.value.trim();
    if (!raw) return;
    for (const part of raw.split(",")) {
      const clean = part.trim();
      if (!clean) continue;
      if (!items.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
        items.push(clean);
      }
    }
    input.value = "";
    renderChips();
  };

  addBtn.addEventListener("click", addFromInput);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addFromInput();
    }
  });

  renderChips();

  wrap.appendChild(lbl);
  wrap.appendChild(inputRow);
  wrap.appendChild(listEl);

  return {
    el: wrap,
    getItems() {
      addFromInput();
      return [...items];
    },
  };
}

export function initLibrary({
  sb,
  state,
  onDataChanged,
  onLogPreset,
  onEditEntry,
  onDeleteEntry,
  showToast,
}) {
  const root = document.getElementById("library-root");

  const libState = {
    mode: "list", // "list" | "form" | "series" | "project" | "stage_form" | "trip_form" | "trip_detail"
    catFilter: "all",
    filmSubFilter: "all", // "all" | "movie" | "short_film" | "series"
    travelSubFilter: "all", // "all" | "trips" | "museums"
    statusFilter: "all",
    sortBy: "default", // "default" | "length_desc" | "length_asc" | "my_rating_desc" | "my_rating_asc" | "comm_rating_desc" | "comm_rating_asc" | "title_asc"
    search: "",
    editingMaterialId: null,
    editingTripId: null,
    formCategory: "books",
    formSubcategory: "book",
    formStatus: "active",
    formCompletedAt: "",
    formDroppedAt: "",
    activeSeriesId: null,
    activeProjectId: null,
    activeTripId: null,
    epAddMode: "quick", // "quick" | "manual"
    manualSeasonNumber: null,
    editingEpisodeId: null,
    editingStageId: null,
  };

  function openList() {
    libState.mode = "list";
    libState.editingMaterialId = null;
    libState.editingTripId = null;
    libState.editingEpisodeId = null;
    libState.editingStageId = null;
    render();
  }

  function openCreateForm() {
    if (libState.catFilter === "travel" && libState.travelSubFilter === "trips") {
      openTripForm(null);
      return;
    }
    libState.mode = "form";
    libState.editingMaterialId = null;
    const defaultCat = libState.catFilter === "all" ? "books" : libState.catFilter;
    libState.formCategory = defaultCat;
    if (defaultCat === "film" && libState.filmSubFilter !== "all") {
      libState.formSubcategory = libState.filmSubFilter;
    } else {
      libState.formSubcategory = Object.keys(CATEGORIES[defaultCat].subcategories)[0];
    }
    libState.formStatus = defaultCat === "travel" ? "planned" : "active";
    libState.formCompletedAt = "";
    libState.formDroppedAt = "";
    render();
    window.scrollTo({ top: 0 });
  }

  function openEditForm(mat) {
    libState.mode = "form";
    libState.editingMaterialId = mat.id;
    libState.formCategory = mat.category;
    libState.formSubcategory = mat.subcategory;
    libState.formStatus = mat.status;
    libState.formCompletedAt = mat.completed_at || "";
    libState.formDroppedAt = mat.meta?.dropped_at || "";
    render();
    window.scrollTo({ top: 0 });
  }

  function openTripForm(trip = null) {
    libState.mode = "trip_form";
    libState.editingTripId = trip ? trip.id : null;
    render();
    window.scrollTo({ top: 0 });
  }

  function openTripDetail(tripId) {
    libState.mode = "trip_detail";
    libState.activeTripId = tripId;
    render();
    window.scrollTo({ top: 0 });
  }

  function openSeriesDetail(seriesId) {
    libState.mode = "series";
    libState.activeSeriesId = seriesId;
    libState.editingEpisodeId = null;
    libState.manualSeasonNumber = null;
    render();
    window.scrollTo({ top: 0 });
  }

  function openProjectDetail(projectId) {
    libState.mode = "project";
    libState.activeProjectId = projectId;
    libState.editingStageId = null;
    render();
    window.scrollTo({ top: 0 });
  }

  function openStageForm(stage = null) {
    libState.mode = "stage_form";
    libState.editingStageId = stage ? stage.id : null;
    render();
    window.scrollTo({ top: 0 });
  }

  function getFilteredTrips() {
    if (libState.catFilter !== "all" && libState.catFilter !== "travel") return [];
    if (libState.catFilter === "travel" && libState.travelSubFilter === "museums") return [];
    if (libState.statusFilter !== "all" && !(libState.catFilter === "travel" && libState.travelSubFilter === "trips")) {
      return [];
    }

    const query = libState.search.trim().toLowerCase();
    return (state.trips || []).filter((trip) => {
      if (!query) return true;
      const hay = [
        trip.title,
        ...(Array.isArray(trip.countries) ? trip.countries : []),
        ...(Array.isArray(trip.cities) ? trip.cities : []),
        ...(Array.isArray(trip.transport_modes) ? trip.transport_modes : []),
        trip.note || "",
      ].join(" ").toLowerCase();
      return hay.includes(query);
    });
  }

  function getFilteredMaterials() {
    if (libState.catFilter === "travel" && libState.travelSubFilter === "trips") return [];
    const query = libState.search.trim().toLowerCase();
    const filtered = state.materials.filter((mat) => {
      if (libState.catFilter !== "all" && mat.category !== libState.catFilter) return false;
      if (libState.catFilter === "film" && libState.filmSubFilter !== "all" && mat.subcategory !== libState.filmSubFilter) {
        return false;
      }
      if (libState.statusFilter !== "all" && mat.status !== libState.statusFilter) return false;
      if (query) {
        const hay = [
          mat.title,
          mat.creator || "",
          mat.meta?.environment || "",
          mat.meta?.street || "",
          mat.meta?.city || "",
          mat.meta?.country || "",
          mat.meta?.release_year ? String(mat.meta.release_year) : "",
          ...(Array.isArray(mat.tags) ? mat.tags : []),
        ].join(" ").toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (libState.sortBy === "default" || (libState.catFilter !== "books" && libState.catFilter !== "film")) {
      return filtered;
    }

    const decorated = filtered.map((mat) => {
      const stats = computeMaterialProgress(mat, state);
      const len = getMaterialLengthForSort(mat, stats);
      const myR = stats.avgRating;
      const commRaw = mat.meta?.community_rating;
      const commR = commRaw !== undefined && commRaw !== null && commRaw !== "" && !Number.isNaN(Number(commRaw))
        ? Number(commRaw)
        : null;
      return { mat, len, myR, commR };
    });

    decorated.sort((a, b) => {
      if (libState.sortBy === "length_desc") {
        const av = a.len > 0 ? a.len : -Infinity;
        const bv = b.len > 0 ? b.len : -Infinity;
        return bv - av || a.mat.title.localeCompare(b.mat.title);
      }
      if (libState.sortBy === "length_asc") {
        const av = a.len > 0 ? a.len : Infinity;
        const bv = b.len > 0 ? b.len : Infinity;
        return av - bv || a.mat.title.localeCompare(b.mat.title);
      }
      if (libState.sortBy === "my_rating_desc") {
        const av = a.myR !== null ? a.myR : -Infinity;
        const bv = b.myR !== null ? b.myR : -Infinity;
        return bv - av || a.mat.title.localeCompare(b.mat.title);
      }
      if (libState.sortBy === "my_rating_asc") {
        const av = a.myR !== null ? a.myR : Infinity;
        const bv = b.myR !== null ? b.myR : Infinity;
        return av - bv || a.mat.title.localeCompare(b.mat.title);
      }
      if (libState.sortBy === "comm_rating_desc") {
        const av = a.commR !== null ? a.commR : -Infinity;
        const bv = b.commR !== null ? b.commR : -Infinity;
        return bv - av || a.mat.title.localeCompare(b.mat.title);
      }
      if (libState.sortBy === "comm_rating_asc") {
        const av = a.commR !== null ? a.commR : Infinity;
        const bv = b.commR !== null ? b.commR : Infinity;
        return av - bv || a.mat.title.localeCompare(b.mat.title);
      }
      if (libState.sortBy === "title_asc") {
        return a.mat.title.localeCompare(b.mat.title);
      }
      return 0;
    });

    return decorated.map((d) => d.mat);
  }

  function createTripCard(trip) {
    const tStats = computeTripStats(trip, state);

    const card = document.createElement("article");
    card.className = "lib-card surface-card";

    const top = document.createElement("div");
    top.className = "lib-card-top";

    const titleWrap = document.createElement("div");
    titleWrap.className = "lib-card-titles";

    const metaLine = document.createElement("div");
    metaLine.className = "lib-card-kicker";
    const dot = document.createElement("span");
    dot.className = "chip-dot";
    dot.style.backgroundColor = CATEGORIES.travel.color;
    const subSpan = document.createElement("span");
    subSpan.textContent = `Trip · ${formatDateRange(trip.start_date, trip.end_date)}`;
    metaLine.appendChild(dot);
    metaLine.appendChild(subSpan);
    titleWrap.appendChild(metaLine);

    const titleEl = document.createElement("h3");
    titleEl.className = "lib-card-title";
    titleEl.textContent = trip.title;
    titleWrap.appendChild(titleEl);

    if (tStats.countries.length > 0) {
      const cEl = document.createElement("div");
      cEl.className = "lib-card-creator";
      cEl.textContent = tStats.countries.join(", ");
      titleWrap.appendChild(cEl);
    }

    top.appendChild(titleWrap);

    const badge = document.createElement("span");
    badge.className = "trip-badge";
    badge.textContent = `${tStats.days} ${tStats.days === 1 ? "day" : "days"}`;
    top.appendChild(badge);
    card.appendChild(top);

    const bits = [];
    if (tStats.cities.length > 0) {
      bits.push(`${tStats.cities.length} ${tStats.cities.length === 1 ? "city" : "cities"}`);
    }
    if (tStats.linkedMuseums.length > 0) {
      bits.push(`${tStats.linkedMuseums.length} ${tStats.linkedMuseums.length === 1 ? "museum" : "museums"}`);
    }
    if (tStats.linkedHikes.length > 0) {
      bits.push(`${tStats.linkedHikes.length} ${tStats.linkedHikes.length === 1 ? "hike" : "hikes"}`);
    }
    if (tStats.totalPLN > 0) {
      bits.push(formatPLN(tStats.totalPLN));
    }
    if (bits.length > 0) {
      const progText = document.createElement("div");
      progText.className = "lib-progress-text";
      progText.textContent = bits.join(" · ");
      card.appendChild(progText);
    }

    if (tStats.transports.length > 0) {
      const tRow = document.createElement("div");
      tRow.className = "tag-row";
      for (const tr of tStats.transports) {
        const pill = document.createElement("span");
        pill.className = "tag-pill";
        pill.textContent = tr;
        tRow.appendChild(pill);
      }
      card.appendChild(tRow);
    }

    const actions = document.createElement("div");
    actions.className = "lib-card-actions";

    const detailsBtn = document.createElement("button");
    detailsBtn.type = "button";
    detailsBtn.className = "mini-action-btn primary";
    detailsBtn.textContent = "Stats & details";
    detailsBtn.addEventListener("click", () => openTripDetail(trip.id));
    actions.appendChild(detailsBtn);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "trash-btn lib-edit-btn edit-icon-btn";
    editBtn.setAttribute("aria-label", "Edit trip");
    editBtn.innerHTML = createEditIcon();
    editBtn.addEventListener("click", () => openTripForm(trip));
    actions.appendChild(editBtn);

    card.appendChild(actions);
    return card;
  }

  function renderListItems(container) {
    container.innerHTML = "";
    const trips = getFilteredTrips();
    const items = getFilteredMaterials();

    if (trips.length === 0 && items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "surface-card placeholder-card";
      const t = document.createElement("h2");
      t.className = "placeholder-title";
      const nothingEver = state.materials.length === 0 && (state.trips || []).length === 0;
      t.textContent = nothingEver ? "Your library is empty" : "No matching items";
      const p = document.createElement("p");
      p.className = "placeholder-desc";
      p.textContent = nothingEver
        ? "Tap + Add to save books, films, projects, trips or museums."
        : "Try changing the filters or search query.";
      empty.appendChild(t);
      empty.appendChild(p);
      container.appendChild(empty);
      return;
    }

    for (const trip of trips) {
      container.appendChild(createTripCard(trip));
    }

    for (const mat of items) {
      const catCfg = getCategoryConfig(mat.category);
      const statusCfg = MATERIAL_STATUSES[mat.status] || { label: mat.status, color: "#8e8e93" };
      const stats = computeMaterialProgress(mat, state);

      const card = document.createElement("article");
      card.className = "lib-card surface-card";

      const top = document.createElement("div");
      top.className = "lib-card-top";

      const titleWrap = document.createElement("div");
      titleWrap.className = "lib-card-titles";

      const metaLine = document.createElement("div");
      metaLine.className = "lib-card-kicker";
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.backgroundColor = catCfg.color;
      const subSpan = document.createElement("span");
      const subBase = getSubcategoryLabel(mat.category, mat.subcategory);
      subSpan.textContent = mat.category === "projects" && mat.meta?.environment
        ? `${subBase} · ${mat.meta.environment}`
        : subBase;
      metaLine.appendChild(dot);
      metaLine.appendChild(subSpan);
      titleWrap.appendChild(metaLine);

      const titleEl = document.createElement("h3");
      titleEl.className = "lib-card-title";
      titleEl.textContent = mat.title;
      titleWrap.appendChild(titleEl);

      if (mat.subcategory === "museum") {
        const addr = formatMuseumAddress(mat.meta);
        if (addr) {
          const addrEl = document.createElement("div");
          addrEl.className = "lib-card-creator";
          addrEl.textContent = addr;
          titleWrap.appendChild(addrEl);
        }
      } else {
        const creatorBits = [];
        if (mat.creator) creatorBits.push(mat.creator);
        if ((mat.category === "books" || mat.category === "film") && mat.meta?.release_year) {
          creatorBits.push(String(mat.meta.release_year));
        }
        if (creatorBits.length > 0) {
          const creatorEl = document.createElement("div");
          creatorEl.className = "lib-card-creator";
          creatorEl.textContent = creatorBits.join(" · ");
          titleWrap.appendChild(creatorEl);
        }
      }

      if (mat.category === "projects") {
        const dateRange = formatDateRange(mat.started_at, mat.completed_at);
        if (dateRange) {
          const rangeEl = document.createElement("div");
          rangeEl.className = "lib-card-creator";
          rangeEl.textContent = dateRange;
          titleWrap.appendChild(rangeEl);
        }
      }

      if (mat.status === "dropped" && mat.meta?.dropped_at) {
        const dropEl = document.createElement("div");
        dropEl.className = "lib-card-creator";
        dropEl.textContent = `Dropped ${formatNiceDate(mat.meta.dropped_at)}`;
        titleWrap.appendChild(dropEl);
      }

      top.appendChild(titleWrap);

      const statusBadge = document.createElement("span");
      statusBadge.className = "status-badge";
      statusBadge.textContent = statusCfg.label;
      statusBadge.style.color = statusCfg.color;
      statusBadge.style.backgroundColor = `${statusCfg.color}22`;
      top.appendChild(statusBadge);

      card.appendChild(top);

      // Progress line
      const progParts = [];
      const commRatingText = formatCommunityRating(mat.meta?.community_rating);

      if (mat.subcategory === "book") {
        if (mat.meta?.source) progParts.push(mat.meta.source);
        if (stats.totalPages > 0) {
          progParts.push(`${stats.pagesRead} / ${stats.totalPages} pages (${stats.pct}%)`);
        } else if (stats.pagesRead > 0) {
          progParts.push(`${stats.pagesRead} pages`);
        }
        if (stats.totalMin > 0) progParts.push(formatDuration(stats.totalMin));
        if (stats.avgRating !== null) progParts.push(`★ ${formatRating(stats.avgRating)}`);
        if (commRatingText) progParts.push(`Community ${commRatingText}`);
      } else if (mat.subcategory === "audiobook") {
        if (mat.meta?.source) progParts.push(mat.meta.source);
        if (stats.totalDur > 0) {
          progParts.push(`${formatDuration(stats.totalMin) || "0 min"} / ${formatDuration(stats.totalDur)} (${stats.pct}%)`);
        } else if (stats.totalMin > 0) {
          progParts.push(`${formatDuration(stats.totalMin)} listened`);
        } else {
          progParts.push("Not started");
        }
        if (stats.avgRating !== null) progParts.push(`★ ${formatRating(stats.avgRating)}`);
        if (commRatingText) progParts.push(`Community ${commRatingText}`);
      } else if (mat.subcategory === "movie" || mat.subcategory === "short_film") {
        if (stats.runtimeMin > 0) progParts.push(`${stats.runtimeMin} min`);
        if (stats.logs.length > 0) progParts.push(`Logged ${stats.logs.length}×`);
        if (stats.avgRating !== null) progParts.push(`★ ${formatRating(stats.avgRating)}`);
        if (commRatingText) progParts.push(`Community ${commRatingText}`);
      } else if (mat.subcategory === "series") {
        if (stats.totalEps > 0) {
          progParts.push(`${stats.watchedCount} / ${stats.totalEps} ep (${stats.pct}%)`);
        } else {
          progParts.push("No episodes yet");
        }
        if (stats.totalMin > 0) progParts.push(formatDuration(stats.totalMin));
        if (stats.avgRating !== null) progParts.push(`★ ${formatRating(stats.avgRating)}`);
        if (commRatingText) progParts.push(`Community ${commRatingText}`);
      } else if (mat.subcategory === "project") {
        if (stats.logs.length > 0) {
          progParts.push(`${stats.logs.length} ${stats.logs.length === 1 ? "session" : "sessions"}`);
        }
        if (stats.totalMin > 0) progParts.push(formatDuration(stats.totalMin));
        else progParts.push("No time logged yet");
      } else if (mat.subcategory === "museum") {
        const price = Number(mat.meta?.ticket_price_pln) || 0;
        progParts.push(price > 0 ? formatPLN(price) : "Free");
        if (stats.logs.length > 0) progParts.push(`Visited ${stats.logs.length}×`);
        if (stats.avgRating !== null) progParts.push(`★ ${formatRating(stats.avgRating)}`);
      }

      if (progParts.length > 0) {
        const progText = document.createElement("div");
        progText.className = "lib-progress-text";
        progText.textContent = progParts.join(" · ");
        card.appendChild(progText);
      }

      if (stats.pct !== null) {
        const track = document.createElement("div");
        track.className = "progress-track";
        const fill = document.createElement("div");
        fill.className = "progress-fill";
        fill.style.width = `${stats.pct}%`;
        fill.style.backgroundColor = mat.status === "completed" ? "var(--success)" : catCfg.color;
        track.appendChild(fill);
        card.appendChild(track);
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

      const actions = document.createElement("div");
      actions.className = "lib-card-actions";

      const logBtn = document.createElement("button");
      logBtn.type = "button";
      logBtn.className = "mini-action-btn primary";
      logBtn.textContent = mat.subcategory === "museum" ? "Log visit" : "Log";
      logBtn.addEventListener("click", () => {
        onLogPreset({
          category: mat.category,
          subcategory: mat.subcategory,
          materialId: mat.id,
        });
      });
      actions.appendChild(logBtn);

      if (mat.subcategory === "series") {
        const seasonsBtn = document.createElement("button");
        seasonsBtn.type = "button";
        seasonsBtn.className = "mini-action-btn";
        const sCount = state.seasons.filter((s) => s.material_id === mat.id).length;
        seasonsBtn.textContent = sCount > 0 ? `Seasons (${sCount})` : "Add seasons";
        seasonsBtn.addEventListener("click", () => openSeriesDetail(mat.id));
        actions.appendChild(seasonsBtn);
      }

      if (mat.subcategory === "project") {
        const stagesBtn = document.createElement("button");
        stagesBtn.type = "button";
        stagesBtn.className = "mini-action-btn";
        const stCount = (state.projectStages || []).filter((s) => s.material_id === mat.id).length;
        stagesBtn.textContent = stCount > 0 ? `Stages (${stCount})` : "Stages";
        stagesBtn.addEventListener("click", () => openProjectDetail(mat.id));
        actions.appendChild(stagesBtn);
      }

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "trash-btn lib-edit-btn edit-icon-btn";
      editBtn.setAttribute("aria-label", "Edit material");
      editBtn.innerHTML = createEditIcon();
      editBtn.addEventListener("click", () => openEditForm(mat));
      actions.appendChild(editBtn);

      card.appendChild(actions);
      container.appendChild(card);
    }
  }

  function renderList() {
    root.innerHTML = "";

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = "Library";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "pill-add-btn";
    addBtn.textContent = "+ Add";
    addBtn.addEventListener("click", openCreateForm);
    header.appendChild(h1);
    header.appendChild(addBtn);
    root.appendChild(header);

    const catRow = document.createElement("div");
    catRow.className = "wrap-chips lib-filter-row";
    for (const key of ["all", ...LIB_CATEGORIES]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (libState.catFilter === key ? " active" : "");
      if (key === "all") {
        btn.textContent = "All";
      } else {
        const dot = document.createElement("span");
        dot.className = "chip-dot";
        dot.style.backgroundColor = CATEGORIES[key].color;
        const txt = document.createElement("span");
        txt.textContent = CATEGORIES[key].label;
        btn.appendChild(dot);
        btn.appendChild(txt);
      }
      btn.addEventListener("click", () => {
        libState.catFilter = key;
        if (key !== "travel") libState.travelSubFilter = "all";
        if (key !== "film") libState.filmSubFilter = "all";
        if (key !== "books" && key !== "film") libState.sortBy = "default";
        renderList();
      });
      catRow.appendChild(btn);
    }
    root.appendChild(catRow);

    if (libState.catFilter === "film") {
      const fSubRow = document.createElement("div");
      fSubRow.className = "wrap-chips lib-filter-row";
      for (const [sk, sl] of [
        ["all", "All Film"],
        ["movie", "Movie"],
        ["short_film", "Short film"],
        ["series", "Series"],
      ]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip chip-sm" + (libState.filmSubFilter === sk ? " active" : "");
        btn.textContent = sl;
        btn.addEventListener("click", () => {
          libState.filmSubFilter = sk;
          renderList();
        });
        fSubRow.appendChild(btn);
      }
      root.appendChild(fSubRow);
    }

    if (libState.catFilter === "travel") {
      const tSubRow = document.createElement("div");
      tSubRow.className = "wrap-chips lib-filter-row";
      for (const [sk, sl] of [["all", "All Travel"], ["trips", "Trips"], ["museums", "Museums"]]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip chip-sm" + (libState.travelSubFilter === sk ? " active" : "");
        btn.textContent = sl;
        btn.addEventListener("click", () => {
          libState.travelSubFilter = sk;
          renderList();
        });
        tSubRow.appendChild(btn);
      }
      root.appendChild(tSubRow);
    }

    if (!(libState.catFilter === "travel" && libState.travelSubFilter === "trips")) {
      const statusRow = document.createElement("div");
      statusRow.className = "wrap-chips lib-filter-row";
      for (const key of ["all", ...Object.keys(MATERIAL_STATUSES)]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip chip-sm" + (libState.statusFilter === key ? " active" : "");
        btn.textContent = key === "all" ? "Any status" : MATERIAL_STATUSES[key].label;
        btn.addEventListener("click", () => {
          libState.statusFilter = key;
          renderList();
        });
        statusRow.appendChild(btn);
      }
      root.appendChild(statusRow);
    }

    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "bare-input lib-search";
    searchInput.placeholder = libState.catFilter === "travel"
      ? "Search trip, country, city or museum..."
      : "Search title, creator, city, year or tag...";
    searchInput.value = libState.search;
    root.appendChild(searchInput);

    if (libState.catFilter === "books" || libState.catFilter === "film") {
      const sortBar = document.createElement("div");
      sortBar.className = "surface-card st-filter-bar";
      const sortRow = document.createElement("div");
      sortRow.className = "st-sort-row";
      sortRow.innerHTML = `<label class="field-label" for="lib-sort-select">Sort by</label>`;
      const sortSel = document.createElement("select");
      sortSel.id = "lib-sort-select";
      sortSel.className = "bare-select compact-select";
      const sortOptions = [
        ["default", "Recently added"],
        ["length_desc", "Longest → shortest"],
        ["length_asc", "Shortest → longest"],
        ["my_rating_desc", "My rating: highest → lowest"],
        ["my_rating_asc", "My rating: lowest → highest"],
        ["comm_rating_desc", "Community rating: highest → lowest"],
        ["comm_rating_asc", "Community rating: lowest → highest"],
        ["title_asc", "Title A–Z"],
      ];
      for (const [k, l] of sortOptions) {
        const o = document.createElement("option");
        o.value = k;
        o.textContent = l;
        if (libState.sortBy === k) o.selected = true;
        sortSel.appendChild(o);
      }
      sortSel.addEventListener("change", () => {
        libState.sortBy = sortSel.value;
        renderListItems(itemsContainer);
      });
      sortRow.appendChild(sortSel);
      sortBar.appendChild(sortRow);
      root.appendChild(sortBar);
    }

    const itemsContainer = document.createElement("div");
    itemsContainer.className = "lib-list";
    root.appendChild(itemsContainer);

    searchInput.addEventListener("input", () => {
      libState.search = searchInput.value;
      renderListItems(itemsContainer);
    });

    renderListItems(itemsContainer);
  }

  function renderForm() {
    const editingMat = libState.editingMaterialId
      ? state.materials.find((m) => m.id === libState.editingMaterialId)
      : null;

    root.innerHTML = "";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>Library</span>`;
    backBtn.addEventListener("click", openList);
    root.appendChild(backBtn);

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = editingMat ? "Edit material" : "New item";
    header.appendChild(h1);
    root.appendChild(header);

    const form = document.createElement("form");
    form.className = "log-form";

    // Category & subcategory (locked while editing to protect season/stage integrity)
    if (!editingMat) {
      const catGroup = document.createElement("div");
      catGroup.className = "field-group";
      const catLbl = document.createElement("span");
      catLbl.className = "section-label";
      catLbl.textContent = "Category";
      const catPills = document.createElement("div");
      catPills.className = "wrap-chips";

      for (const key of LIB_CATEGORIES) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip" + (libState.formCategory === key ? " active" : "");
        const dot = document.createElement("span");
        dot.className = "chip-dot";
        dot.style.backgroundColor = CATEGORIES[key].color;
        const txt = document.createElement("span");
        txt.textContent = CATEGORIES[key].label;
        btn.appendChild(dot);
        btn.appendChild(txt);
        btn.addEventListener("click", () => {
          libState.formCategory = key;
          libState.formSubcategory = Object.keys(CATEGORIES[key].subcategories)[0];
          libState.formStatus = key === "travel" ? "planned" : "active";
          renderForm();
        });
        catPills.appendChild(btn);
      }

      catGroup.appendChild(catLbl);
      catGroup.appendChild(catPills);
      form.appendChild(catGroup);

      if (libState.formCategory === "travel") {
        const subGroup = document.createElement("div");
        subGroup.className = "field-group";
        const subLbl = document.createElement("span");
        subLbl.className = "section-label";
        subLbl.textContent = "Type";
        const subPills = document.createElement("div");
        subPills.className = "wrap-chips";

        const tripBtn = document.createElement("button");
        tripBtn.type = "button";
        tripBtn.className = "chip";
        tripBtn.textContent = "Trip";
        tripBtn.addEventListener("click", () => openTripForm(null));

        const musBtn = document.createElement("button");
        musBtn.type = "button";
        musBtn.className = "chip active";
        musBtn.textContent = "Museum";

        subPills.appendChild(tripBtn);
        subPills.appendChild(musBtn);
        subGroup.appendChild(subLbl);
        subGroup.appendChild(subPills);
        form.appendChild(subGroup);
      } else {
        const subKeys = Object.keys(CATEGORIES[libState.formCategory].subcategories);
        if (subKeys.length > 1) {
          const subGroup = document.createElement("div");
          subGroup.className = "field-group";
          const subLbl = document.createElement("span");
          subLbl.className = "section-label";
          subLbl.textContent = "Type";
          const subPills = document.createElement("div");
          subPills.className = "wrap-chips";

          for (const subKey of subKeys) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "chip" + (libState.formSubcategory === subKey ? " active" : "");
            btn.textContent = CATEGORIES[libState.formCategory].subcategories[subKey].label;
            btn.addEventListener("click", () => {
              libState.formSubcategory = subKey;
              renderForm();
            });
            subPills.appendChild(btn);
          }

          subGroup.appendChild(subLbl);
          subGroup.appendChild(subPills);
          form.appendChild(subGroup);
        }
      }
    } else {
      const fixedInfo = document.createElement("div");
      fixedInfo.className = "lib-card-kicker";
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.backgroundColor = getCategoryConfig(editingMat.category).color;
      const txt = document.createElement("span");
      txt.textContent = `${getCategoryConfig(editingMat.category).label} · ${getSubcategoryLabel(editingMat.category, editingMat.subcategory)}`;
      fixedInfo.appendChild(dot);
      fixedInfo.appendChild(txt);
      form.appendChild(fixedInfo);
    }

    const isMuseum = libState.formCategory === "travel" && libState.formSubcategory === "museum";

    // Main metadata card
    const card = document.createElement("div");
    card.className = "surface-card form-surface";

    const titleWrap = document.createElement("div");
    titleWrap.className = "field-stack";
    const titleLbl = document.createElement("label");
    titleLbl.className = "field-label";
    titleLbl.htmlFor = "mat-title";
    titleLbl.textContent = isMuseum ? "Museum name" : "Title";
    const titleInput = document.createElement("input");
    titleInput.id = "mat-title";
    titleInput.type = "text";
    titleInput.className = "bare-input";
    titleInput.required = true;
    titleInput.value = editingMat?.title || "";
    titleInput.placeholder = isMuseum
      ? "e.g. Zemaljski muzej Bosne i Hercegovine"
      : libState.formCategory === "projects"
        ? "e.g. Brake Light PCB"
        : libState.formCategory === "books"
          ? "e.g. 27 śmierci Toby'ego Obeda"
          : "e.g. Breaking Bad";
    titleWrap.appendChild(titleLbl);
    titleWrap.appendChild(titleInput);
    card.appendChild(titleWrap);

    let creatorInput = null;
    if (!isMuseum) {
      const creatorWrap = document.createElement("div");
      creatorWrap.className = "field-stack";
      const creatorLbl = document.createElement("label");
      creatorLbl.className = "field-label";
      creatorLbl.htmlFor = "mat-creator";
      creatorLbl.textContent = getCreatorLabel(libState.formCategory, libState.formSubcategory);
      creatorInput = document.createElement("input");
      creatorInput.id = "mat-creator";
      creatorInput.type = "text";
      creatorInput.className = "bare-input";
      creatorInput.value = editingMat?.creator || "";
      creatorInput.placeholder = libState.formCategory === "books"
        ? "e.g. Paweł Reszka (or multiple separated by commas)"
        : libState.formCategory === "film"
          ? (libState.formSubcategory === "series" ? "e.g. Vince Gilligan, Peter Gould" : "e.g. Joel Coen, Ethan Coen")
          : "e.g. Altium, STM32, C++";
      creatorWrap.appendChild(creatorLbl);
      creatorWrap.appendChild(creatorInput);
      card.appendChild(creatorWrap);
    }

    // Museum-specific fields
    let museumStreetInput = null;
    let museumCityInput = null;
    let museumCountryInput = null;
    let museumPriceInput = null;

    if (isMuseum) {
      const sWrap = document.createElement("div");
      sWrap.className = "field-stack";
      sWrap.innerHTML = `<label class="field-label" for="mat-street">Street (optional)</label>`;
      museumStreetInput = document.createElement("input");
      museumStreetInput.id = "mat-street";
      museumStreetInput.type = "text";
      museumStreetInput.className = "bare-input";
      museumStreetInput.placeholder = "e.g. Zmaja od Bosne 3";
      museumStreetInput.value = editingMat?.meta?.street || "";
      sWrap.appendChild(museumStreetInput);
      card.appendChild(sWrap);

      const locRow = document.createElement("div");
      locRow.className = "two-col";
      const ciWrap = document.createElement("div");
      ciWrap.className = "field-stack";
      ciWrap.innerHTML = `<label class="field-label" for="mat-city">City (optional)</label>`;
      museumCityInput = document.createElement("input");
      museumCityInput.id = "mat-city";
      museumCityInput.type = "text";
      museumCityInput.className = "bare-input";
      museumCityInput.placeholder = "e.g. Sarajevo";
      museumCityInput.value = editingMat?.meta?.city || "";
      ciWrap.appendChild(museumCityInput);

      const coWrap = document.createElement("div");
      coWrap.className = "field-stack";
      coWrap.innerHTML = `<label class="field-label" for="mat-country">Country (optional)</label>`;
      museumCountryInput = document.createElement("input");
      museumCountryInput.id = "mat-country";
      museumCountryInput.type = "text";
      museumCountryInput.className = "bare-input";
      museumCountryInput.placeholder = "e.g. Bosnia and Herzegovina";
      museumCountryInput.value = editingMat?.meta?.country || "";
      coWrap.appendChild(museumCountryInput);

      locRow.appendChild(ciWrap);
      locRow.appendChild(coWrap);
      card.appendChild(locRow);

      const pWrap = document.createElement("div");
      pWrap.className = "field-stack";
      pWrap.innerHTML = `<label class="field-label" for="mat-ticket-price">Ticket price (PLN, optional)</label>`;
      museumPriceInput = document.createElement("input");
      museumPriceInput.id = "mat-ticket-price";
      museumPriceInput.type = "number";
      museumPriceInput.className = "bare-input";
      museumPriceInput.min = "0";
      museumPriceInput.step = "0.01";
      museumPriceInput.inputMode = "decimal";
      museumPriceInput.placeholder = "0 or blank = Free";
      museumPriceInput.value = editingMat?.meta?.ticket_price_pln ?? "";
      pWrap.appendChild(museumPriceInput);
      card.appendChild(pWrap);
    }

    // Conditional meta field for Books / Film
    let metaInput = null;
    if (libState.formSubcategory === "book") {
      const mWrap = document.createElement("div");
      mWrap.className = "field-stack";
      const mLbl = document.createElement("label");
      mLbl.className = "field-label";
      mLbl.htmlFor = "mat-total-pages";
      mLbl.textContent = "Total pages";
      metaInput = document.createElement("input");
      metaInput.id = "mat-total-pages";
      metaInput.type = "number";
      metaInput.className = "bare-input";
      metaInput.min = "1";
      metaInput.required = true;
      metaInput.inputMode = "numeric";
      metaInput.placeholder = "e.g. 240";
      metaInput.value = editingMat?.meta?.total_pages ?? "";
      mWrap.appendChild(mLbl);
      mWrap.appendChild(metaInput);
      card.appendChild(mWrap);
    } else if (libState.formSubcategory === "audiobook") {
      const mWrap = document.createElement("div");
      mWrap.className = "field-stack";
      const mLbl = document.createElement("label");
      mLbl.className = "field-label";
      mLbl.htmlFor = "mat-total-dur";
      mLbl.textContent = "Total duration (min, optional)";
      metaInput = document.createElement("input");
      metaInput.id = "mat-total-dur";
      metaInput.type = "number";
      metaInput.className = "bare-input";
      metaInput.min = "1";
      metaInput.inputMode = "numeric";
      metaInput.placeholder = "Leave blank if unknown";
      metaInput.value = editingMat?.meta?.total_duration_min ?? "";
      mWrap.appendChild(mLbl);
      mWrap.appendChild(metaInput);
      card.appendChild(mWrap);
    } else if (libState.formSubcategory === "movie" || libState.formSubcategory === "short_film") {
      const mWrap = document.createElement("div");
      mWrap.className = "field-stack";
      const mLbl = document.createElement("label");
      mLbl.className = "field-label";
      mLbl.htmlFor = "mat-runtime";
      mLbl.textContent = "Duration (min, optional)";
      metaInput = document.createElement("input");
      metaInput.id = "mat-runtime";
      metaInput.type = "number";
      metaInput.className = "bare-input";
      metaInput.min = "1";
      metaInput.inputMode = "numeric";
      metaInput.placeholder = libState.formSubcategory === "short_film" ? "e.g. 15" : "e.g. 109";
      metaInput.value = editingMat?.meta?.duration_min ?? "";
      mWrap.appendChild(mLbl);
      mWrap.appendChild(metaInput);
      card.appendChild(mWrap);
    } else if (libState.formSubcategory === "series" && !editingMat) {
      const hint = document.createElement("p");
      hint.className = "field-hint";
      hint.textContent = "Save the series first, then add seasons and episodes (Quick add or Add manually).";
      card.appendChild(hint);
    }

    // Release year & Community rating for Books & Film
    let releaseYearInput = null;
    let communityRatingInput = null;
    if (libState.formCategory === "books" || libState.formCategory === "film") {
      const ycRow = document.createElement("div");
      ycRow.className = "two-col";

      const yWrap = document.createElement("div");
      yWrap.className = "field-stack";
      const yLbl = document.createElement("label");
      yLbl.className = "field-label";
      yLbl.htmlFor = "mat-release-year";
      yLbl.textContent = "Release year (opt.)";
      releaseYearInput = document.createElement("input");
      releaseYearInput.id = "mat-release-year";
      releaseYearInput.type = "number";
      releaseYearInput.className = "bare-input";
      releaseYearInput.min = "1";
      releaseYearInput.max = "2100";
      releaseYearInput.inputMode = "numeric";
      releaseYearInput.placeholder = libState.formCategory === "books" ? "e.g. 2019" : "e.g. 1960";
      releaseYearInput.value = editingMat?.meta?.release_year ?? "";
      yWrap.appendChild(yLbl);
      yWrap.appendChild(releaseYearInput);

      const crWrap = document.createElement("div");
      crWrap.className = "field-stack";
      const crLbl = document.createElement("label");
      crLbl.className = "field-label";
      crLbl.htmlFor = "mat-comm-rating";
      crLbl.textContent = libState.formCategory === "books" ? "Community (Lubimyczytać)" : "Community (Letterboxd)";
      communityRatingInput = document.createElement("input");
      communityRatingInput.id = "mat-comm-rating";
      communityRatingInput.type = "number";
      communityRatingInput.className = "bare-input";
      communityRatingInput.min = "0";
      communityRatingInput.max = "10";
      communityRatingInput.step = "0.01";
      communityRatingInput.inputMode = "decimal";
      communityRatingInput.placeholder = libState.formCategory === "books" ? "e.g. 7.8" : "e.g. 4.2";
      communityRatingInput.value = editingMat?.meta?.community_rating ?? "";
      crWrap.appendChild(crLbl);
      crWrap.appendChild(communityRatingInput);

      ycRow.appendChild(yWrap);
      ycRow.appendChild(crWrap);
      card.appendChild(ycRow);
    }

    // Source for Books
    let bookSourceSelect = null;
    if (libState.formCategory === "books") {
      const sources = CATEGORIES.books.subcategories[libState.formSubcategory]?.sources || [];
      const srcWrap = document.createElement("div");
      srcWrap.className = "field-stack";
      const srcLbl = document.createElement("label");
      srcLbl.className = "field-label";
      srcLbl.htmlFor = "mat-source";
      srcLbl.textContent = "Source (optional)";
      bookSourceSelect = document.createElement("select");
      bookSourceSelect.id = "mat-source";
      bookSourceSelect.className = "bare-select";
      const noneOpt = document.createElement("option");
      noneOpt.value = "";
      noneOpt.textContent = "Not specified";
      bookSourceSelect.appendChild(noneOpt);
      for (const s of sources) {
        const opt = document.createElement("option");
        opt.value = s;
        opt.textContent = s;
        if ((editingMat?.meta?.source || "") === s) opt.selected = true;
        bookSourceSelect.appendChild(opt);
      }
      srcWrap.appendChild(srcLbl);
      srcWrap.appendChild(bookSourceSelect);
      card.appendChild(srcWrap);
    }

    // Environment & dates for Projects
    let projEnvInput = null;
    let projStartInput = null;
    let projEndInput = null;
    if (libState.formCategory === "projects") {
      const envWrap = document.createElement("div");
      envWrap.className = "field-stack";
      const envLbl = document.createElement("label");
      envLbl.className = "field-label";
      envLbl.htmlFor = "mat-env";
      envLbl.textContent = "Environment (optional)";
      const envChips = document.createElement("div");
      envChips.className = "wrap-chips";
      projEnvInput = document.createElement("input");
      projEnvInput.id = "mat-env";
      projEnvInput.type = "text";
      projEnvInput.className = "bare-input";
      projEnvInput.placeholder = "e.g. Koło naukowe, Studia, Personal";
      projEnvInput.value = editingMat?.meta?.environment || "";

      const syncEnvChips = () => {
        const cur = projEnvInput.value.trim().toLowerCase();
        for (const ch of envChips.querySelectorAll(".chip")) {
          ch.classList.toggle("active", cur !== "" && ch.dataset.env.toLowerCase() === cur);
        }
      };

      for (const preset of PROJECT_ENVIRONMENTS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip chip-sm";
        b.dataset.env = preset;
        b.textContent = preset;
        b.addEventListener("click", () => {
          projEnvInput.value = projEnvInput.value.trim().toLowerCase() === preset.toLowerCase() ? "" : preset;
          syncEnvChips();
        });
        envChips.appendChild(b);
      }
      projEnvInput.addEventListener("input", syncEnvChips);
      syncEnvChips();

      envWrap.appendChild(envLbl);
      envWrap.appendChild(envChips);
      envWrap.appendChild(projEnvInput);
      card.appendChild(envWrap);

      const dRow = document.createElement("div");
      dRow.className = "two-col";

      const stWrap = document.createElement("div");
      stWrap.className = "field-stack";
      const stLbl = document.createElement("label");
      stLbl.className = "field-label";
      stLbl.htmlFor = "mat-started-at";
      stLbl.textContent = "Start date (optional)";
      projStartInput = document.createElement("input");
      projStartInput.id = "mat-started-at";
      projStartInput.type = "date";
      projStartInput.className = "bare-input";
      projStartInput.value = editingMat?.started_at || "";
      stWrap.appendChild(stLbl);
      stWrap.appendChild(projStartInput);

      const enWrap = document.createElement("div");
      enWrap.className = "field-stack";
      const enLbl = document.createElement("label");
      enLbl.className = "field-label";
      enLbl.htmlFor = "mat-completed-at-proj";
      enLbl.textContent = "End date (optional)";
      projEndInput = document.createElement("input");
      projEndInput.id = "mat-completed-at-proj";
      projEndInput.type = "date";
      projEndInput.className = "bare-input";
      projEndInput.value = editingMat?.completed_at || "";
      enWrap.appendChild(enLbl);
      enWrap.appendChild(projEndInput);

      dRow.appendChild(stWrap);
      dRow.appendChild(enWrap);
      card.appendChild(dRow);

      const endHintRow = document.createElement("div");
      endHintRow.className = "field-hint-row";
      const endHint = document.createElement("span");
      endHint.className = "field-hint";
      endHint.textContent = "Leave End date empty if ongoing / unknown.";
      const clearEndBtn = document.createElement("button");
      clearEndBtn.type = "button";
      clearEndBtn.className = "text-pill" + (projEndInput.value ? "" : " hidden");
      clearEndBtn.textContent = "Clear end date";
      projEndInput.addEventListener("change", () => {
        clearEndBtn.classList.toggle("hidden", !projEndInput.value);
      });
      clearEndBtn.addEventListener("click", () => {
        projEndInput.value = "";
        clearEndBtn.classList.add("hidden");
      });
      endHintRow.appendChild(endHint);
      endHintRow.appendChild(clearEndBtn);
      card.appendChild(endHintRow);
    }

    // Status pills
    let completedDateWrap = null;
    let completedDateInput = null;
    let droppedDateWrap = null;
    let droppedDateInput = null;

    const statusWrap = document.createElement("div");
    statusWrap.className = "field-stack";
    const statusLbl = document.createElement("span");
    statusLbl.className = "field-label";
    statusLbl.textContent = "Status";
    const statusPills = document.createElement("div");
    statusPills.className = "wrap-chips";
    for (const [sKey, sCfg] of Object.entries(MATERIAL_STATUSES)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (libState.formStatus === sKey ? " active" : "");
      btn.textContent = sCfg.label;
      btn.addEventListener("click", () => {
        libState.formStatus = sKey;
        for (const other of statusPills.querySelectorAll(".chip")) {
          other.classList.toggle("active", other === btn);
        }
        if (completedDateWrap && completedDateInput) {
          const isDone = sKey === "completed";
          completedDateWrap.classList.toggle("hidden", !isDone);
          if (isDone && !completedDateInput.value) {
            completedDateInput.value = libState.formCompletedAt || getTodayLocal();
          }
        }
        if (droppedDateWrap && droppedDateInput) {
          const isDrop = sKey === "dropped";
          droppedDateWrap.classList.toggle("hidden", !isDrop);
          if (isDrop && !droppedDateInput.value) {
            droppedDateInput.value = libState.formDroppedAt || getTodayLocal();
          }
        }
      });
      statusPills.appendChild(btn);
    }
    statusWrap.appendChild(statusLbl);
    statusWrap.appendChild(statusPills);
    card.appendChild(statusWrap);

    if (libState.formCategory !== "projects") {
      completedDateWrap = document.createElement("div");
      completedDateWrap.className = "field-stack" + (libState.formStatus === "completed" ? "" : " hidden");
      const cdLbl = document.createElement("label");
      cdLbl.className = "field-label";
      cdLbl.htmlFor = "mat-completed-at";
      cdLbl.textContent = isMuseum ? "Visited date" : "Completed date";
      completedDateInput = document.createElement("input");
      completedDateInput.id = "mat-completed-at";
      completedDateInput.type = "date";
      completedDateInput.className = "bare-input";
      completedDateInput.value = libState.formCompletedAt || (libState.formStatus === "completed" ? getTodayLocal() : "");
      completedDateInput.addEventListener("change", () => {
        libState.formCompletedAt = completedDateInput.value;
      });
      completedDateWrap.appendChild(cdLbl);
      completedDateWrap.appendChild(completedDateInput);
      card.appendChild(completedDateWrap);

      droppedDateWrap = document.createElement("div");
      droppedDateWrap.className = "field-stack" + (libState.formStatus === "dropped" ? "" : " hidden");
      const ddLbl = document.createElement("label");
      ddLbl.className = "field-label";
      ddLbl.htmlFor = "mat-dropped-at";
      ddLbl.textContent = "Dropped date";
      droppedDateInput = document.createElement("input");
      droppedDateInput.id = "mat-dropped-at";
      droppedDateInput.type = "date";
      droppedDateInput.className = "bare-input";
      droppedDateInput.value = libState.formDroppedAt || (libState.formStatus === "dropped" ? getTodayLocal() : "");
      droppedDateInput.addEventListener("change", () => {
        libState.formDroppedAt = droppedDateInput.value;
      });
      droppedDateWrap.appendChild(ddLbl);
      droppedDateWrap.appendChild(droppedDateInput);
      card.appendChild(droppedDateWrap);
    }

    // Tags
    const tagsWrap = document.createElement("div");
    tagsWrap.className = "field-stack";
    const tagsLbl = document.createElement("label");
    tagsLbl.className = "field-label";
    tagsLbl.htmlFor = "mat-tags";
    tagsLbl.textContent = "Tags (optional, comma-separated)";
    const tagsInput = document.createElement("input");
    tagsInput.id = "mat-tags";
    tagsInput.type = "text";
    tagsInput.className = "bare-input";
    tagsInput.placeholder = isMuseum ? "e.g. history, art" : "e.g. top500letterboxd, non-fiction";
    tagsInput.value = Array.isArray(editingMat?.tags) ? editingMat.tags.join(", ") : "";
    tagsWrap.appendChild(tagsLbl);
    tagsWrap.appendChild(tagsInput);
    card.appendChild(tagsWrap);

    form.appendChild(card);

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.textContent = editingMat ? "Save changes" : "Add to Library";
    form.appendChild(saveBtn);

    if (editingMat) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger-soft";
      delBtn.textContent = "Delete from Library";
      delBtn.addEventListener("click", async () => {
        if (!confirm(`Delete "${editingMat.title}" from Library? Past logs will stay in Calendar.`)) return;
        const { error } = await sb.from("materials").delete().eq("id", editingMat.id);
        if (error) {
          showToast(error.message, "error");
          return;
        }
        libState.mode = "list";
        libState.editingMaterialId = null;
        if (libState.activeSeriesId === editingMat.id) libState.activeSeriesId = null;
        if (libState.activeProjectId === editingMat.id) libState.activeProjectId = null;
        await onDataChanged();
        showToast("Deleted from Library", "success");
      });
      form.appendChild(delBtn);
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const title = titleInput.value.trim();
      if (!title) return;

      const meta = { ...(editingMat?.meta || {}) };
      if (libState.formSubcategory === "book") {
        meta.total_pages = Number(metaInput.value);
      } else if (libState.formSubcategory === "audiobook") {
        const val = metaInput.value.trim();
        if (val === "") delete meta.total_duration_min;
        else meta.total_duration_min = Number(val);
      } else if (libState.formSubcategory === "movie" || libState.formSubcategory === "short_film") {
        const val = metaInput.value.trim();
        if (val === "") delete meta.duration_min;
        else meta.duration_min = Number(val);
      }

      if (isMuseum) {
        const st = museumStreetInput?.value.trim() || "";
        const ci = museumCityInput?.value.trim() || "";
        const co = museumCountryInput?.value.trim() || "";
        const pr = museumPriceInput?.value.trim() ?? "";

        if (st) meta.street = st; else delete meta.street;
        if (ci) meta.city = ci; else delete meta.city;
        if (co) meta.country = co; else delete meta.country;
        if (pr === "") delete meta.ticket_price_pln;
        else meta.ticket_price_pln = Math.max(0, Number(pr));
      }

      if (releaseYearInput) {
        const yRaw = releaseYearInput.value.trim();
        if (yRaw === "") {
          delete meta.release_year;
        } else {
          const yNum = Number(yRaw);
          if (!Number.isInteger(yNum) || yNum < 1 || yNum > 2100) {
            showToast("Enter a valid release year", "error");
            return;
          }
          meta.release_year = yNum;
        }
      }

      if (communityRatingInput) {
        const crRaw = communityRatingInput.value.trim();
        if (crRaw === "") {
          delete meta.community_rating;
        } else {
          const crNum = Number(crRaw);
          if (Number.isNaN(crNum) || crNum < 0 || crNum > 10) {
            showToast("Community rating must be between 0 and 10", "error");
            return;
          }
          meta.community_rating = Math.round(crNum * 100) / 100;
        }
      }

      if (bookSourceSelect) {
        const src = bookSourceSelect.value;
        if (src) meta.source = src;
        else delete meta.source;
      }

      let startedAt = editingMat?.started_at || null;
      let completedAt = null;

      if (libState.formCategory === "projects") {
        const envVal = projEnvInput ? projEnvInput.value.trim() : "";
        if (envVal) meta.environment = envVal;
        else delete meta.environment;
        startedAt = projStartInput?.value || null;
        completedAt = projEndInput?.value || null;
        if (startedAt && completedAt && completedAt < startedAt) {
          showToast("End date must be on or after start date", "error");
          return;
        }
      } else {
        completedAt = libState.formStatus === "completed"
          ? (completedDateInput?.value || editingMat?.completed_at || getTodayLocal())
          : null;
        if (libState.formStatus === "dropped") {
          meta.dropped_at = droppedDateInput?.value || editingMat?.meta?.dropped_at || getTodayLocal();
        } else {
          delete meta.dropped_at;
        }
      }

      const payload = {
        category: libState.formCategory,
        subcategory: libState.formSubcategory,
        title,
        creator: creatorInput ? (creatorInput.value.trim() || null) : null,
        status: libState.formStatus,
        started_at: startedAt,
        completed_at: completedAt,
        tags: parseTags(tagsInput.value),
        meta,
      };

      saveBtn.disabled = true;
      try {
        if (editingMat) {
          const { error } = await sb.from("materials").update(payload).eq("id", editingMat.id);
          if (error) {
            showToast(error.message, "error");
            return;
          }
          libState.mode = editingMat.subcategory === "series" && libState.activeSeriesId === editingMat.id
            ? "series"
            : editingMat.subcategory === "project" && libState.activeProjectId === editingMat.id
              ? "project"
              : "list";
          libState.editingMaterialId = null;
          await onDataChanged();
          showToast("Material updated", "success");
        } else {
          const { data, error } = await sb.from("materials").insert(payload).select().single();
          if (error) {
            showToast(error.message, "error");
            return;
          }
          if (data.subcategory === "series") {
            libState.mode = "series";
            libState.activeSeriesId = data.id;
            libState.epAddMode = "quick";
          } else {
            libState.mode = "list";
          }
          await onDataChanged();
          showToast("Added to Library", "success");
        }
      } finally {
        saveBtn.disabled = false;
      }
    });

    root.appendChild(form);
  }

  function renderTripForm() {
    const editingTrip = libState.editingTripId
      ? (state.trips || []).find((t) => t.id === libState.editingTripId) || null
      : null;

    root.innerHTML = "";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>${editingTrip ? editingTrip.title : "Library"}</span>`;
    backBtn.addEventListener("click", () => {
      if (editingTrip) openTripDetail(editingTrip.id);
      else openList();
    });
    root.appendChild(backBtn);

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = editingTrip ? "Edit trip" : "New trip";
    header.appendChild(h1);
    root.appendChild(header);

    const form = document.createElement("form");
    form.className = "log-form";

    if (!editingTrip) {
      const subGroup = document.createElement("div");
      subGroup.className = "field-group";
      const subLbl = document.createElement("span");
      subLbl.className = "section-label";
      subLbl.textContent = "Travel type";
      const subPills = document.createElement("div");
      subPills.className = "wrap-chips";

      const tripBtn = document.createElement("button");
      tripBtn.type = "button";
      tripBtn.className = "chip active";
      tripBtn.textContent = "Trip";

      const musBtn = document.createElement("button");
      musBtn.type = "button";
      musBtn.className = "chip";
      musBtn.textContent = "Museum";
      musBtn.addEventListener("click", () => {
        libState.mode = "form";
        libState.editingMaterialId = null;
        libState.formCategory = "travel";
        libState.formSubcategory = "museum";
        libState.formStatus = "planned";
        libState.formCompletedAt = "";
        libState.formDroppedAt = "";
        renderForm();
      });

      subPills.appendChild(tripBtn);
      subPills.appendChild(musBtn);
      subGroup.appendChild(subLbl);
      subGroup.appendChild(subPills);
      form.appendChild(subGroup);
    }

    const mainCard = document.createElement("div");
    mainCard.className = "surface-card form-surface";

    const titleWrap = document.createElement("div");
    titleWrap.className = "field-stack";
    titleWrap.innerHTML = `<label class="field-label" for="trip-title">Trip name</label>`;
    const titleIn = document.createElement("input");
    titleIn.id = "trip-title";
    titleIn.type = "text";
    titleIn.className = "bare-input";
    titleIn.required = true;
    titleIn.placeholder = "e.g. Caucasus & Central Asia, Copenhagen";
    titleIn.value = editingTrip?.title || "";
    titleWrap.appendChild(titleIn);
    mainCard.appendChild(titleWrap);

    const dRow = document.createElement("div");
    dRow.className = "two-col";
    const sWrap = document.createElement("div");
    sWrap.className = "field-stack";
    sWrap.innerHTML = `<label class="field-label" for="trip-start">Start date</label>`;
    const sIn = document.createElement("input");
    sIn.id = "trip-start";
    sIn.type = "date";
    sIn.className = "bare-input";
    sIn.required = true;
    sIn.value = editingTrip?.start_date || getTodayLocal();
    sWrap.appendChild(sIn);

    const eWrap = document.createElement("div");
    eWrap.className = "field-stack";
    eWrap.innerHTML = `<label class="field-label" for="trip-end">End date</label>`;
    const eIn = document.createElement("input");
    eIn.id = "trip-end";
    eIn.type = "date";
    eIn.className = "bare-input";
    eIn.required = true;
    eIn.value = editingTrip?.end_date || getTodayLocal();
    eWrap.appendChild(eIn);

    dRow.appendChild(sWrap);
    dRow.appendChild(eWrap);
    mainCard.appendChild(dRow);

    const countriesEditor = createChipListEditor({
      label: "Countries",
      placeholder: "e.g. Morocco",
      initialItems: editingTrip?.countries || [],
    });
    mainCard.appendChild(countriesEditor.el);

    const citiesEditor = createChipListEditor({
      label: "Cities",
      placeholder: "e.g. Marrakesh (count updates auto)",
      initialItems: editingTrip?.cities || [],
    });
    mainCard.appendChild(citiesEditor.el);

    const trWrap = document.createElement("div");
    trWrap.className = "field-stack";
    const trLbl = document.createElement("span");
    trLbl.className = "field-label";
    trLbl.textContent = "How you got there";
    const trChips = document.createElement("div");
    trChips.className = "wrap-chips";

    const selectedTransports = new Set(Array.isArray(editingTrip?.transport_modes) ? editingTrip.transport_modes : []);
    for (const mode of TRANSPORT_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip chip-sm" + (selectedTransports.has(mode) ? " active" : "");
      b.textContent = mode;
      b.addEventListener("click", () => {
        if (selectedTransports.has(mode)) selectedTransports.delete(mode);
        else selectedTransports.add(mode);
        b.classList.toggle("active");
      });
      trChips.appendChild(b);
    }

    const customTransports = Array.from(selectedTransports).filter((m) => !TRANSPORT_PRESETS.includes(m));
    const customTrIn = document.createElement("input");
    customTrIn.type = "text";
    customTrIn.className = "bare-input";
    customTrIn.placeholder = "Other transport (optional, comma-separated)";
    customTrIn.value = customTransports.join(", ");

    trWrap.appendChild(trLbl);
    trWrap.appendChild(trChips);
    trWrap.appendChild(customTrIn);
    mainCard.appendChild(trWrap);

    form.appendChild(mainCard);

    const expCard = document.createElement("div");
    expCard.className = "surface-card form-surface";
    const expHead = document.createElement("span");
    expHead.className = "section-label";
    expHead.style.margin = "0";
    expHead.textContent = "Expenses (PLN)";
    expCard.appendChild(expHead);

    const expHint = document.createElement("p");
    expHint.className = "field-hint";
    expHint.textContent = "Tickets from linked museums are added automatically — don't enter them twice here.";
    expCard.appendChild(expHint);

    const expInputs = {};
    const expData = editingTrip?.expenses || {};
    const expGrid = document.createElement("div");
    expGrid.className = "two-col";
    for (const item of TRIP_EXPENSE_KEYS) {
      const fWrap = document.createElement("div");
      fWrap.className = "field-stack";
      fWrap.innerHTML = `<label class="field-label" for="trip-exp-${item.key}">${item.label}</label>`;
      const fIn = document.createElement("input");
      fIn.id = `trip-exp-${item.key}`;
      fIn.type = "number";
      fIn.className = "bare-input";
      fIn.min = "0";
      fIn.step = "0.01";
      fIn.inputMode = "decimal";
      fIn.placeholder = "0";
      fIn.value = expData[item.key] !== undefined && expData[item.key] !== null ? String(expData[item.key]) : "";
      fWrap.appendChild(fIn);
      expGrid.appendChild(fWrap);
      expInputs[item.key] = fIn;
    }
    expCard.appendChild(expGrid);
    form.appendChild(expCard);

    const noteCard = document.createElement("div");
    noteCard.className = "surface-card form-surface";
    const nLbl = document.createElement("label");
    nLbl.className = "field-label";
    nLbl.htmlFor = "trip-note";
    nLbl.textContent = "Notes / highlights (optional)";
    const nArea = document.createElement("textarea");
    nArea.id = "trip-note";
    nArea.rows = 3;
    nArea.className = "bare-textarea";
    nArea.placeholder = "Route, memorable places, lessons learned...";
    nArea.value = editingTrip?.note || "";
    noteCard.appendChild(nLbl);
    noteCard.appendChild(nArea);
    form.appendChild(noteCard);

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.textContent = editingTrip ? "Save trip" : "Create trip";
    form.appendChild(saveBtn);

    if (editingTrip) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger-soft";
      delBtn.textContent = "Delete trip";
      delBtn.addEventListener("click", async () => {
        if (!confirm(`Delete trip "${editingTrip.title}"? Linked museum and hike logs will stay in Calendar.`)) return;
        const { error } = await sb.from("trips").delete().eq("id", editingTrip.id);
        if (error) {
          showToast(error.message, "error");
          return;
        }
        libState.activeTripId = null;
        libState.editingTripId = null;
        libState.mode = "list";
        await onDataChanged();
        showToast("Trip deleted", "success");
      });
      form.appendChild(delBtn);
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = titleIn.value.trim();
      const startDate = sIn.value;
      const endDate = eIn.value;
      if (!title || !startDate || !endDate) return;
      if (endDate < startDate) {
        showToast("End date must be on or after start date", "error");
        return;
      }

      const countries = countriesEditor.getItems();
      const cities = citiesEditor.getItems();

      const transports = TRANSPORT_PRESETS.filter((m) => selectedTransports.has(m));
      for (const part of customTrIn.value.split(",")) {
        const clean = part.trim();
        if (clean && !transports.some((t) => t.toLowerCase() === clean.toLowerCase())) {
          transports.push(clean);
        }
      }

      const expenses = {};
      for (const item of TRIP_EXPENSE_KEYS) {
        const raw = expInputs[item.key].value.trim();
        if (raw !== "") {
          const val = Number(raw);
          if (!Number.isNaN(val) && val > 0) {
            expenses[item.key] = Math.round(val * 100) / 100;
          }
        }
      }

      const payload = {
        title,
        start_date: startDate,
        end_date: endDate,
        countries,
        cities,
        transport_modes: transports,
        expenses,
        note: nArea.value.trim(),
      };

      saveBtn.disabled = true;
      try {
        if (editingTrip) {
          const { error } = await sb.from("trips").update(payload).eq("id", editingTrip.id);
          if (error) {
            showToast(error.message, "error");
            return;
          }
          libState.mode = "trip_detail";
          libState.editingTripId = null;
          await onDataChanged();
          showToast("Trip updated", "success");
        } else {
          const { data, error } = await sb.from("trips").insert(payload).select().single();
          if (error) {
            showToast(error.message, "error");
            return;
          }
          libState.mode = "trip_detail";
          libState.activeTripId = data.id;
          await onDataChanged();
          showToast("Trip created", "success");
        }
      } finally {
        saveBtn.disabled = false;
      }
    });

    root.appendChild(form);
  }

  function createLinkedEntryRow(entry, materialsMap) {
    const d = entry.details || {};
    const isMuseum = normalizeCategoryKey(entry.category) === "travel" && entry.subcategory === "museum";
    const mat = entry.material_id ? materialsMap.get(entry.material_id) : null;

    const row = document.createElement("div");
    row.className = "stage-log-row";

    const top = document.createElement("div");
    top.className = "stage-log-top";

    const info = document.createElement("div");
    info.className = "stage-log-info";

    const dateEl = document.createElement("span");
    dateEl.className = "stage-log-date";
    dateEl.textContent = formatShortDate(entry.entry_date);
    info.appendChild(dateEl);

    const titleEl = document.createElement("span");
    titleEl.className = "stage-log-topic";
    titleEl.textContent = isMuseum
      ? (mat?.title || d.title || "Museum")
      : (d.summit || "Hike");
    info.appendChild(titleEl);

    const metaParts = [];
    if (isMuseum) {
      const city = d.city || mat?.meta?.city;
      const country = d.country || mat?.meta?.country;
      if (city) metaParts.push(city);
      if (country) metaParts.push(country);
      const price = getMuseumEntryPrice(entry, materialsMap);
      metaParts.push(price > 0 ? formatPLN(price) : "Free");
      if (d.duration_min) metaParts.push(formatDuration(d.duration_min));
    } else {
      if (d.country) metaParts.push(d.country);
      if (d.distance_km) metaParts.push(`${d.distance_km} km`);
      if (d.duration_min) metaParts.push(formatDuration(d.duration_min));
    }
    if (metaParts.length > 0) {
      const mEl = document.createElement("span");
      mEl.className = "stage-log-meta";
      mEl.textContent = metaParts.join(" · ");
      info.appendChild(mEl);
    }

    top.appendChild(info);

    const right = document.createElement("div");
    right.className = "diary-right";

    const rFormatted = formatRating(entry.rating ?? d.rating ?? null);
    if (rFormatted) {
      const badge = document.createElement("span");
      badge.className = "rating-badge";
      badge.textContent = `★ ${rFormatted}`;
      right.appendChild(badge);
    }

    if (onEditEntry) {
      const eBtn = document.createElement("button");
      eBtn.type = "button";
      eBtn.className = "trash-btn edit-icon-btn";
      eBtn.setAttribute("aria-label", "Edit log");
      eBtn.innerHTML = createEditIcon();
      eBtn.addEventListener("click", () => onEditEntry(entry));
      right.appendChild(eBtn);
    }

    if (onDeleteEntry) {
      const dBtn = document.createElement("button");
      dBtn.type = "button";
      dBtn.className = "trash-btn";
      dBtn.setAttribute("aria-label", "Delete log");
      dBtn.innerHTML = createTrashIcon();
      dBtn.addEventListener("click", () => onDeleteEntry(entry.id));
      right.appendChild(dBtn);
    }

    top.appendChild(right);
    row.appendChild(top);

    if (entry.note && entry.note.trim()) {
      const nEl = document.createElement("div");
      nEl.className = "diary-note";
      nEl.textContent = entry.note;
      row.appendChild(nEl);
    }

    return row;
  }

  function renderTripDetail() {
    const trip = (state.trips || []).find((t) => t.id === libState.activeTripId);
    if (!trip) {
      openList();
      return;
    }

    const tStats = computeTripStats(trip, state);
    const materialsMap = new Map(state.materials.map((m) => [m.id, m]));

    root.innerHTML = "";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>Library</span>`;
    backBtn.addEventListener("click", openList);
    root.appendChild(backBtn);

    const hero = document.createElement("div");
    hero.className = "surface-card series-hero";

    const heroTop = document.createElement("div");
    heroTop.className = "lib-card-top";
    const heroTitles = document.createElement("div");
    heroTitles.className = "lib-card-titles";

    const kicker = document.createElement("div");
    kicker.className = "lib-card-kicker";
    kicker.textContent = `Trip · ${formatDateRange(trip.start_date, trip.end_date)}`;
    heroTitles.appendChild(kicker);

    const h1 = document.createElement("h1");
    h1.className = "series-title";
    h1.textContent = trip.title;
    heroTitles.appendChild(h1);

    if (tStats.transports.length > 0) {
      const trEl = document.createElement("div");
      trEl.className = "lib-card-creator";
      trEl.textContent = tStats.transports.join(" · ");
      heroTitles.appendChild(trEl);
    }
    heroTop.appendChild(heroTitles);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "trash-btn lib-edit-btn edit-icon-btn";
    editBtn.setAttribute("aria-label", "Edit trip");
    editBtn.innerHTML = createEditIcon();
    editBtn.addEventListener("click", () => openTripForm(trip));
    heroTop.appendChild(editBtn);
    hero.appendChild(heroTop);

    const actions = document.createElement("div");
    actions.className = "lib-card-actions";
    const logMusBtn = document.createElement("button");
    logMusBtn.type = "button";
    logMusBtn.className = "mini-action-btn primary";
    logMusBtn.textContent = "+ Log museum";
    logMusBtn.addEventListener("click", () => {
      onLogPreset({ category: "travel", subcategory: "museum", tripId: trip.id, preferredDate: trip.start_date });
    });
    const logHikeBtn = document.createElement("button");
    logHikeBtn.type = "button";
    logHikeBtn.className = "mini-action-btn";
    logHikeBtn.textContent = "+ Log hike";
    logHikeBtn.addEventListener("click", () => {
      onLogPreset({ category: "hiking", tripId: trip.id, preferredDate: trip.start_date });
    });
    actions.appendChild(logMusBtn);
    actions.appendChild(logHikeBtn);
    hero.appendChild(actions);

    root.appendChild(hero);

    const statsSec = document.createElement("div");
    statsSec.className = "section-block";
    const statsLbl = document.createElement("span");
    statsLbl.className = "section-label";
    statsLbl.textContent = "Trip stats";
    statsSec.appendChild(statsLbl);

    const grid = document.createElement("div");
    grid.className = "trip-stats-grid";
    const tiles = [
      { value: `${tStats.days}`, label: tStats.days === 1 ? "Day" : "Days" },
      { value: String(tStats.countries.length), label: tStats.countries.length === 1 ? "Country" : "Countries" },
      { value: String(tStats.cities.length), label: tStats.cities.length === 1 ? "City" : "Cities" },
      { value: tStats.totalPLN > 0 ? formatPLN(tStats.totalPLN) : "—", label: "Total cost" },
    ];
    for (const tile of tiles) {
      const c = document.createElement("div");
      c.className = "surface-card stat-tile";
      const n = document.createElement("span");
      n.className = "stat-num";
      n.textContent = tile.value;
      const cap = document.createElement("span");
      cap.className = "stat-caption";
      cap.textContent = tile.label;
      c.appendChild(n);
      c.appendChild(cap);
      grid.appendChild(c);
    }
    statsSec.appendChild(grid);
    root.appendChild(statsSec);

    if (tStats.countries.length > 0 || tStats.cities.length > 0) {
      const placeSec = document.createElement("div");
      placeSec.className = "section-block";
      const placeCard = document.createElement("div");
      placeCard.className = "surface-card form-surface";

      if (tStats.countries.length > 0) {
        const w = document.createElement("div");
        w.className = "field-stack";
        const l = document.createElement("span");
        l.className = "field-label";
        l.textContent = `Countries (${tStats.countries.length})`;
        const r = document.createElement("div");
        r.className = "tag-row";
        for (const co of tStats.countries) {
          const p = document.createElement("span");
          p.className = "tag-pill";
          p.textContent = co;
          r.appendChild(p);
        }
        w.appendChild(l);
        w.appendChild(r);
        placeCard.appendChild(w);
      }

      if (tStats.cities.length > 0) {
        const w = document.createElement("div");
        w.className = "field-stack";
        const l = document.createElement("span");
        l.className = "field-label";
        l.textContent = `Cities (${tStats.cities.length})`;
        const r = document.createElement("div");
        r.className = "tag-row";
        for (const ci of tStats.cities) {
          const p = document.createElement("span");
          p.className = "tag-pill";
          p.textContent = ci;
          r.appendChild(p);
        }
        w.appendChild(l);
        w.appendChild(r);
        placeCard.appendChild(w);
      }

      placeSec.appendChild(placeCard);
      root.appendChild(placeSec);
    }

    if (tStats.breakdown.length > 0) {
      const expSec = document.createElement("div");
      expSec.className = "section-block";
      const expLbl = document.createElement("span");
      expLbl.className = "section-label";
      expLbl.textContent = "Expenses breakdown";
      expSec.appendChild(expLbl);

      const expCard = document.createElement("div");
      expCard.className = "surface-card form-surface";
      const list = document.createElement("div");
      list.className = "trip-expense-list";

      for (const b of tStats.breakdown) {
        const row = document.createElement("div");
        row.className = "trip-expense-row";
        const l = document.createElement("span");
        l.className = "trip-expense-label" + (b.isAuto ? " auto" : "");
        l.textContent = b.label;
        const v = document.createElement("span");
        v.className = "trip-expense-val";
        v.textContent = formatPLN(b.value);
        row.appendChild(l);
        row.appendChild(v);
        list.appendChild(row);
      }

      const totRow = document.createElement("div");
      totRow.className = "trip-expense-row trip-expense-total";
      totRow.innerHTML = `<span>Total</span><span>${formatPLN(tStats.totalPLN)}</span>`;
      list.appendChild(totRow);

      const avgRow = document.createElement("div");
      avgRow.className = "trip-expense-row";
      avgRow.innerHTML = `<span class="field-hint">Average per day (${tStats.days}d)</span><span class="stage-log-meta">${formatPLN(tStats.perDayPLN)} / day</span>`;
      list.appendChild(avgRow);

      expCard.appendChild(list);
      expSec.appendChild(expCard);
      root.appendChild(expSec);
    }

    if (trip.note && trip.note.trim()) {
      const nSec = document.createElement("div");
      nSec.className = "section-block";
      const nLbl = document.createElement("span");
      nLbl.className = "section-label";
      nLbl.textContent = "Notes";
      const nCard = document.createElement("div");
      nCard.className = "surface-card placeholder-card";
      const p = document.createElement("p");
      p.className = "stage-desc";
      p.textContent = trip.note;
      nCard.appendChild(p);
      nSec.appendChild(nLbl);
      nSec.appendChild(nCard);
      root.appendChild(nSec);
    }

    if (tStats.linkedMuseums.length > 0) {
      const mSec = document.createElement("div");
      mSec.className = "section-block";
      const mLbl = document.createElement("span");
      mLbl.className = "section-label";
      mLbl.textContent = `Museums (${tStats.linkedMuseums.length})`;
      mSec.appendChild(mLbl);

      const mCard = document.createElement("div");
      mCard.className = "surface-card stage-card";
      const mWrap = document.createElement("div");
      mWrap.className = "stage-logs-list";
      mWrap.style.borderTop = "none";
      mWrap.style.paddingTop = "0";
      const sortedMus = [...tStats.linkedMuseums].sort((a, b) => a.entry_date.localeCompare(b.entry_date));
      for (const e of sortedMus) {
        mWrap.appendChild(createLinkedEntryRow(e, materialsMap));
      }
      mCard.appendChild(mWrap);
      mSec.appendChild(mCard);
      root.appendChild(mSec);
    }

    if (tStats.linkedHikes.length > 0) {
      const hSec = document.createElement("div");
      hSec.className = "section-block";
      const hLbl = document.createElement("span");
      hLbl.className = "section-label";
      hLbl.textContent = `Hikes (${tStats.linkedHikes.length})`;
      hSec.appendChild(hLbl);

      const hCard = document.createElement("div");
      hCard.className = "surface-card stage-card";
      const hWrap = document.createElement("div");
      hWrap.className = "stage-logs-list";
      hWrap.style.borderTop = "none";
      hWrap.style.paddingTop = "0";
      const sortedHikes = [...tStats.linkedHikes].sort((a, b) => a.entry_date.localeCompare(b.entry_date));
      for (const e of sortedHikes) {
        hWrap.appendChild(createLinkedEntryRow(e, materialsMap));
      }
      hCard.appendChild(hWrap);
      hSec.appendChild(hCard);
      root.appendChild(hSec);
    }
  }

  async function ensureSeason(materialId, seasonNumber, seasonTitle = null) {
    const existing = state.seasons.find(
      (s) => s.material_id === materialId && s.season_number === seasonNumber
    );
    if (existing) {
      if (seasonTitle && !existing.title) {
        await sb.from("seasons").update({ title: seasonTitle }).eq("id", existing.id);
      }
      return { season: existing, created: false };
    }

    const { data, error } = await sb
      .from("seasons")
      .insert({
        material_id: materialId,
        season_number: seasonNumber,
        title: seasonTitle || null,
      })
      .select()
      .single();

    if (error) throw error;
    return { season: data, created: true };
  }

  async function saveEpisodeCredits(mat, episodeId, { director, writer }) {
    const cleanDir = String(director || "").trim();
    const cleanWr = String(writer || "").trim();
    const nextMeta = { ...(mat.meta || {}) };
    const nextCredits = { ...(nextMeta.episode_credits || {}) };

    if (!cleanDir && !cleanWr) {
      delete nextCredits[episodeId];
    } else {
      nextCredits[episodeId] = {};
      if (cleanDir) nextCredits[episodeId].director = cleanDir;
      if (cleanWr) nextCredits[episodeId].writer = cleanWr;
    }

    if (Object.keys(nextCredits).length > 0) {
      nextMeta.episode_credits = nextCredits;
    } else {
      delete nextMeta.episode_credits;
    }

    const { error } = await sb.from("materials").update({ meta: nextMeta }).eq("id", mat.id);
    if (error) throw error;
  }

  function renderSeriesDetail() {
    const mat = state.materials.find((m) => m.id === libState.activeSeriesId);
    if (!mat) {
      openList();
      return;
    }

    const stats = computeMaterialProgress(mat, state);
    const epCreditsMap = mat.meta?.episode_credits || {};
    const seasons = state.seasons
      .filter((s) => s.material_id === mat.id)
      .sort((a, b) => a.season_number - b.season_number);
    const nextSeasonNum = seasons.length > 0
      ? Math.max(...seasons.map((s) => s.season_number)) + 1
      : 1;

    root.innerHTML = "";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>Library</span>`;
    backBtn.addEventListener("click", openList);
    root.appendChild(backBtn);

    const headerCard = document.createElement("div");
    headerCard.className = "surface-card series-hero";
    const heroTop = document.createElement("div");
    heroTop.className = "lib-card-top";
    const heroTitles = document.createElement("div");
    heroTitles.className = "lib-card-titles";
    const h1 = document.createElement("h1");
    h1.className = "series-title";
    h1.textContent = mat.title;
    heroTitles.appendChild(h1);
    const heroCreatorBits = [];
    if (mat.creator) heroCreatorBits.push(mat.creator);
    if (mat.meta?.release_year) heroCreatorBits.push(String(mat.meta.release_year));
    if (mat.status === "dropped" && mat.meta?.dropped_at) {
      heroCreatorBits.push(`Dropped ${formatNiceDate(mat.meta.dropped_at)}`);
    }
    if (heroCreatorBits.length > 0) {
      const c = document.createElement("div");
      c.className = "lib-card-creator";
      c.textContent = heroCreatorBits.join(" · ");
      heroTitles.appendChild(c);
    }
    heroTop.appendChild(heroTitles);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "trash-btn lib-edit-btn edit-icon-btn";
    editBtn.setAttribute("aria-label", "Edit series");
    editBtn.innerHTML = createEditIcon();
    editBtn.addEventListener("click", () => openEditForm(mat));
    heroTop.appendChild(editBtn);
    headerCard.appendChild(heroTop);

    const summaryLine = document.createElement("div");
    summaryLine.className = "lib-progress-text";
    const sumParts = [
      `${seasons.length} ${seasons.length === 1 ? "season" : "seasons"}`,
      `${stats.watchedCount} / ${stats.totalEps} ep`,
    ];
    if (stats.totalMin > 0) sumParts.push(formatDuration(stats.totalMin));
    const commText = formatCommunityRating(mat.meta?.community_rating);
    if (commText) sumParts.push(`Community ${commText}`);
    summaryLine.textContent = sumParts.join(" · ");
    headerCard.appendChild(summaryLine);

    if (stats.pct !== null) {
      const track = document.createElement("div");
      track.className = "progress-track";
      const fill = document.createElement("div");
      fill.className = "progress-fill";
      fill.style.width = `${stats.pct}%`;
      fill.style.backgroundColor = mat.status === "completed" ? "var(--success)" : CATEGORIES.film.color;
      track.appendChild(fill);
      headerCard.appendChild(track);
    }

    const logSeriesBtn = document.createElement("button");
    logSeriesBtn.type = "button";
    logSeriesBtn.className = "mini-action-btn primary";
    logSeriesBtn.textContent = "Log series";
    logSeriesBtn.addEventListener("click", () => {
      onLogPreset({ category: "film", subcategory: "series", materialId: mat.id });
    });
    const heroActions = document.createElement("div");
    heroActions.className = "lib-card-actions";
    heroActions.appendChild(logSeriesBtn);
    headerCard.appendChild(heroActions);

    root.appendChild(headerCard);

    // Add season / episodes card (Quick add vs Manual)
    const addCard = document.createElement("div");
    addCard.className = "surface-card form-surface section-block";
    addCard.id = "series-add-card";

    const addHeader = document.createElement("div");
    addHeader.className = "rating-header";
    const addTitle = document.createElement("span");
    addTitle.className = "section-label";
    addTitle.style.margin = "0";
    addTitle.textContent = "Add episodes";

    const seg = document.createElement("div");
    seg.className = "segmented";
    for (const [mKey, mLabel] of [["quick", "Quick add"], ["manual", "Manual"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn" + (libState.epAddMode === mKey ? " active" : "");
      b.textContent = mLabel;
      b.addEventListener("click", () => {
        libState.epAddMode = mKey;
        renderSeriesDetail();
      });
      seg.appendChild(b);
    }
    addHeader.appendChild(addTitle);
    addHeader.appendChild(seg);
    addCard.appendChild(addHeader);

    if (libState.epAddMode === "quick") {
      const qForm = document.createElement("form");
      qForm.className = "inline-form-grid";

      const row1 = document.createElement("div");
      row1.className = "two-col";
      const sWrap = document.createElement("div");
      sWrap.className = "field-stack";
      sWrap.innerHTML = `<label class="field-label" for="qa-season">Season #</label>`;
      const sIn = document.createElement("input");
      sIn.id = "qa-season";
      sIn.type = "number";
      sIn.className = "bare-input";
      sIn.min = "1";
      sIn.required = true;
      sIn.value = String(nextSeasonNum);
      sWrap.appendChild(sIn);

      const cWrap = document.createElement("div");
      cWrap.className = "field-stack";
      cWrap.innerHTML = `<label class="field-label" for="qa-count">Episodes</label>`;
      const cIn = document.createElement("input");
      cIn.id = "qa-count";
      cIn.type = "number";
      cIn.className = "bare-input";
      cIn.min = "1";
      cIn.max = "200";
      cIn.required = true;
      cIn.value = "10";
      cWrap.appendChild(cIn);

      row1.appendChild(sWrap);
      row1.appendChild(cWrap);
      qForm.appendChild(row1);

      const row2 = document.createElement("div");
      row2.className = "two-col";
      const dWrap = document.createElement("div");
      dWrap.className = "field-stack";
      dWrap.innerHTML = `<label class="field-label" for="qa-dur">Default min (opt.)</label>`;
      const dIn = document.createElement("input");
      dIn.id = "qa-dur";
      dIn.type = "number";
      dIn.className = "bare-input";
      dIn.min = "1";
      dIn.placeholder = "e.g. 45";
      dWrap.appendChild(dIn);

      const tWrap = document.createElement("div");
      tWrap.className = "field-stack";
      tWrap.innerHTML = `<label class="field-label" for="qa-title">Season title (opt.)</label>`;
      const tIn = document.createElement("input");
      tIn.id = "qa-title";
      tIn.type = "text";
      tIn.className = "bare-input";
      tIn.placeholder = "Optional";
      tWrap.appendChild(tIn);

      row2.appendChild(dWrap);
      row2.appendChild(tWrap);
      qForm.appendChild(row2);

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "btn btn-primary";
      submitBtn.textContent = "Add whole season";
      qForm.appendChild(submitBtn);

      qForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const sNum = Number(sIn.value);
        const count = Number(cIn.value);
        const durRaw = dIn.value.trim();
        const defaultDur = durRaw === "" ? null : Number(durRaw);
        const sTitle = tIn.value.trim() || null;

        submitBtn.disabled = true;
        try {
          const { season } = await ensureSeason(mat.id, sNum, sTitle);
          const existingNums = new Set(
            state.episodes
              .filter((ep) => ep.season_id === season.id)
              .map((ep) => ep.episode_number)
          );

          const toInsert = [];
          for (let n = 1; n <= count; n++) {
            if (!existingNums.has(n)) {
              toInsert.push({
                material_id: mat.id,
                season_id: season.id,
                episode_number: n,
                duration_min: defaultDur,
              });
            }
          }

          if (toInsert.length === 0) {
            showToast(`Season ${sNum} already has episodes 1–${count}`, "error");
            return;
          }

          const { error } = await sb.from("episodes").insert(toInsert);
          if (error) {
            showToast(error.message, "error");
            return;
          }

          await onDataChanged();
          showToast(`Added ${toInsert.length} ep to Season ${sNum}`, "success");
        } catch (err) {
          showToast(err.message || "Could not add season", "error");
        } finally {
          submitBtn.disabled = false;
        }
      });

      addCard.appendChild(qForm);
    } else {
      const mForm = document.createElement("form");
      mForm.className = "inline-form-grid";

      const targetSeasonNum = libState.manualSeasonNumber
        || (seasons.length > 0 ? seasons[seasons.length - 1].season_number : 1);
      const targetSeason = seasons.find((s) => s.season_number === targetSeasonNum);
      const targetEps = targetSeason
        ? state.episodes.filter((ep) => ep.season_id === targetSeason.id)
        : [];
      const nextEpNum = targetEps.length > 0
        ? Math.max(...targetEps.map((ep) => ep.episode_number)) + 1
        : 1;

      const row1 = document.createElement("div");
      row1.className = "two-col";
      const sWrap = document.createElement("div");
      sWrap.className = "field-stack";
      sWrap.innerHTML = `<label class="field-label" for="ma-season">Season #</label>`;
      const sIn = document.createElement("input");
      sIn.id = "ma-season";
      sIn.type = "number";
      sIn.className = "bare-input";
      sIn.min = "1";
      sIn.required = true;
      sIn.value = String(targetSeasonNum);
      sWrap.appendChild(sIn);

      const eWrap = document.createElement("div");
      eWrap.className = "field-stack";
      eWrap.innerHTML = `<label class="field-label" for="ma-ep">Episode #</label>`;
      const eIn = document.createElement("input");
      eIn.id = "ma-ep";
      eIn.type = "number";
      eIn.className = "bare-input";
      eIn.min = "1";
      eIn.required = true;
      eIn.value = String(nextEpNum);
      eWrap.appendChild(eIn);

      row1.appendChild(sWrap);
      row1.appendChild(eWrap);
      mForm.appendChild(row1);

      const row2 = document.createElement("div");
      row2.className = "two-col";
      const tWrap = document.createElement("div");
      tWrap.className = "field-stack";
      tWrap.innerHTML = `<label class="field-label" for="ma-title">Title (opt.)</label>`;
      const tIn = document.createElement("input");
      tIn.id = "ma-title";
      tIn.type = "text";
      tIn.className = "bare-input";
      tIn.placeholder = "e.g. Pilot";
      tWrap.appendChild(tIn);

      const dWrap = document.createElement("div");
      dWrap.className = "field-stack";
      dWrap.innerHTML = `<label class="field-label" for="ma-dur">Minutes (opt.)</label>`;
      const dIn = document.createElement("input");
      dIn.id = "ma-dur";
      dIn.type = "number";
      dIn.className = "bare-input";
      dIn.min = "0";
      dIn.placeholder = "e.g. 58";
      dWrap.appendChild(dIn);

      row2.appendChild(tWrap);
      row2.appendChild(dWrap);
      mForm.appendChild(row2);

      const row3 = document.createElement("div");
      row3.className = "two-col";
      const dirWrap = document.createElement("div");
      dirWrap.className = "field-stack";
      dirWrap.innerHTML = `<label class="field-label" for="ma-dir">Director(s) (opt.)</label>`;
      const dirIn = document.createElement("input");
      dirIn.id = "ma-dir";
      dirIn.type = "text";
      dirIn.className = "bare-input";
      dirIn.placeholder = "e.g. Vince Gilligan";
      dirWrap.appendChild(dirIn);

      const wrWrap = document.createElement("div");
      wrWrap.className = "field-stack";
      wrWrap.innerHTML = `<label class="field-label" for="ma-wr">Writer(s) (opt.)</label>`;
      const wrIn = document.createElement("input");
      wrIn.id = "ma-wr";
      wrIn.type = "text";
      wrIn.className = "bare-input";
      wrIn.placeholder = "e.g. Peter Gould";
      wrWrap.appendChild(wrIn);

      row3.appendChild(dirWrap);
      row3.appendChild(wrWrap);
      mForm.appendChild(row3);

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "btn btn-primary";
      submitBtn.textContent = "Add episode";
      mForm.appendChild(submitBtn);

      mForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const sNum = Number(sIn.value);
        const epNum = Number(eIn.value);
        const epTitle = tIn.value.trim() || null;
        const durRaw = dIn.value.trim();
        const dur = durRaw === "" ? null : Number(durRaw);
        const epDir = dirIn.value.trim();
        const epWr = wrIn.value.trim();

        submitBtn.disabled = true;
        try {
          const { season } = await ensureSeason(mat.id, sNum);
          const dup = state.episodes.some(
            (ep) => ep.season_id === season.id && ep.episode_number === epNum
          );
          if (dup) {
            showToast(`S${sNum}E${epNum} already exists`, "error");
            return;
          }

          const { data: epData, error } = await sb
            .from("episodes")
            .insert({
              material_id: mat.id,
              season_id: season.id,
              episode_number: epNum,
              title: epTitle,
              duration_min: dur,
            })
            .select()
            .single();
          if (error) {
            showToast(error.message, "error");
            return;
          }

          if (epData && (epDir || epWr)) {
            await saveEpisodeCredits(mat, epData.id, { director: epDir, writer: epWr });
          }

          libState.manualSeasonNumber = sNum;
          await onDataChanged();
          showToast(`Added S${sNum}E${epNum}`, "success");
        } catch (err) {
          showToast(err.message || "Could not add episode", "error");
        } finally {
          submitBtn.disabled = false;
        }
      });

      addCard.appendChild(mForm);
    }

    root.appendChild(addCard);

    // Seasons & episodes list
    const listWrap = document.createElement("div");
    listWrap.className = "section-block seasons-list";

    if (seasons.length === 0) {
      const empty = document.createElement("p");
      empty.className = "hint-text";
      empty.textContent = "No seasons added yet. Use Quick add or Manual above.";
      listWrap.appendChild(empty);
    }

    for (const season of seasons) {
      const eps = state.episodes
        .filter((ep) => ep.season_id === season.id)
        .sort((a, b) => a.episode_number - b.episode_number);
      const sWatched = eps.filter((ep) => stats.watchedIds.has(ep.id)).length;
      const sDur = eps.reduce((sum, ep) => sum + (Number(ep.duration_min) || 0), 0);

      const sCard = document.createElement("div");
      sCard.className = "surface-card season-card";

      const sHead = document.createElement("div");
      sHead.className = "season-header";
      const sInfo = document.createElement("div");
      sInfo.className = "season-info";
      const sTitle = document.createElement("h3");
      sTitle.className = "season-title";
      sTitle.textContent = season.title
        ? `Season ${season.season_number} · ${season.title}`
        : `Season ${season.season_number}`;
      const sMeta = document.createElement("span");
      sMeta.className = "season-meta";
      sMeta.textContent = `${sWatched} / ${eps.length} ep${sDur > 0 ? ` · ${formatDuration(sDur)}` : ""}`;
      sInfo.appendChild(sTitle);
      sInfo.appendChild(sMeta);
      sHead.appendChild(sInfo);

      const sActions = document.createElement("div");
      sActions.className = "season-actions";

      const logSeasonBtn = document.createElement("button");
      logSeasonBtn.type = "button";
      logSeasonBtn.className = "mini-action-btn";
      logSeasonBtn.textContent = "Log";
      logSeasonBtn.addEventListener("click", () => {
        onLogPreset({
          category: "film",
          subcategory: "series",
          materialId: mat.id,
          seasonId: season.id,
        });
      });
      sActions.appendChild(logSeasonBtn);

      const plusEpBtn = document.createElement("button");
      plusEpBtn.type = "button";
      plusEpBtn.className = "mini-action-btn";
      plusEpBtn.textContent = "+ Ep";
      plusEpBtn.addEventListener("click", () => {
        libState.epAddMode = "manual";
        libState.manualSeasonNumber = season.season_number;
        renderSeriesDetail();
        document.getElementById("series-add-card")?.scrollIntoView({ behavior: "smooth" });
      });
      sActions.appendChild(plusEpBtn);

      const delSeasonBtn = document.createElement("button");
      delSeasonBtn.type = "button";
      delSeasonBtn.className = "trash-btn";
      delSeasonBtn.setAttribute("aria-label", "Delete season");
      delSeasonBtn.innerHTML = createTrashIcon();
      delSeasonBtn.addEventListener("click", async () => {
        if (!confirm(`Delete Season ${season.season_number} and all its episodes?`)) return;
        const { error } = await sb.from("seasons").delete().eq("id", season.id);
        if (error) {
          showToast(error.message, "error");
          return;
        }
        await onDataChanged();
        showToast("Season deleted", "success");
      });
      sActions.appendChild(delSeasonBtn);

      sHead.appendChild(sActions);
      sCard.appendChild(sHead);

      if (eps.length > 0) {
        const epList = document.createElement("div");
        epList.className = "episode-list";

        for (const ep of eps) {
          const epCred = epCreditsMap[ep.id] || {};

          if (libState.editingEpisodeId === ep.id) {
            const editRow = document.createElement("form");
            editRow.className = "episode-edit-row";

            const epTag = document.createElement("span");
            epTag.className = "ep-num";
            epTag.textContent = `E${ep.episode_number}`;

            const tIn = document.createElement("input");
            tIn.type = "text";
            tIn.className = "bare-input compact-input";
            tIn.placeholder = "Title";
            tIn.value = ep.title || "";

            const dIn = document.createElement("input");
            dIn.type = "number";
            dIn.className = "bare-input compact-input dur-input";
            dIn.min = "0";
            dIn.placeholder = "min";
            dIn.value = ep.duration_min ?? "";

            const dirIn = document.createElement("input");
            dirIn.type = "text";
            dirIn.className = "bare-input compact-input";
            dirIn.placeholder = "Director(s) (opt.)";
            dirIn.value = epCred.director || "";

            const wrIn = document.createElement("input");
            wrIn.type = "text";
            wrIn.className = "bare-input compact-input";
            wrIn.placeholder = "Writer(s) (opt.)";
            wrIn.value = epCred.writer || "";

            const saveEpBtn = document.createElement("button");
            saveEpBtn.type = "submit";
            saveEpBtn.className = "mini-action-btn primary";
            saveEpBtn.textContent = "Save";

            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.className = "mini-action-btn";
            cancelBtn.textContent = "Cancel";
            cancelBtn.addEventListener("click", () => {
              libState.editingEpisodeId = null;
              renderSeriesDetail();
            });

            editRow.appendChild(epTag);
            editRow.appendChild(tIn);
            editRow.appendChild(dIn);
            editRow.appendChild(dirIn);
            editRow.appendChild(wrIn);
            editRow.appendChild(saveEpBtn);
            editRow.appendChild(cancelBtn);

            editRow.addEventListener("submit", async (e) => {
              e.preventDefault();
              const durVal = dIn.value.trim();
              const { error } = await sb
                .from("episodes")
                .update({
                  title: tIn.value.trim() || null,
                  duration_min: durVal === "" ? null : Number(durVal),
                })
                .eq("id", ep.id);
              if (error) {
                showToast(error.message, "error");
                return;
              }
              try {
                await saveEpisodeCredits(mat, ep.id, { director: dirIn.value, writer: wrIn.value });
              } catch (credErr) {
                showToast(credErr.message || "Could not save credits", "error");
                return;
              }
              libState.editingEpisodeId = null;
              await onDataChanged();
              showToast(`Updated S${season.season_number}E${ep.episode_number}`, "success");
            });

            epList.appendChild(editRow);
            continue;
          }

          const isWatched = stats.watchedIds.has(ep.id);
          const epRow = document.createElement("div");
          epRow.className = "episode-row";

          const left = document.createElement("div");
          left.className = "episode-left";
          const epNum = document.createElement("span");
          epNum.className = "ep-num" + (isWatched ? " watched" : "");
          epNum.textContent = `E${ep.episode_number}`;
          const epText = document.createElement("div");
          epText.className = "episode-text";
          const epName = document.createElement("span");
          epName.className = "episode-title";
          epName.textContent = ep.title || `Episode ${ep.episode_number}`;
          const epDur = document.createElement("span");
          epDur.className = "episode-meta";
          const epMetaBits = [ep.duration_min != null ? `${ep.duration_min} min` : "No duration"];
          if (epCred.director) epMetaBits.push(`Dir: ${epCred.director}`);
          if (epCred.writer) epMetaBits.push(`Wr: ${epCred.writer}`);
          epDur.textContent = epMetaBits.join(" · ");
          epText.appendChild(epName);
          epText.appendChild(epDur);
          left.appendChild(epNum);
          left.appendChild(epText);

          const right = document.createElement("div");
          right.className = "episode-right";

          const logEpBtn = document.createElement("button");
          logEpBtn.type = "button";
          logEpBtn.className = "mini-action-btn";
          logEpBtn.textContent = isWatched ? "Again" : "Log";
          logEpBtn.addEventListener("click", () => {
            onLogPreset({
              category: "film",
              subcategory: "series",
              materialId: mat.id,
              seasonId: season.id,
              episodeId: ep.id,
            });
          });
          right.appendChild(logEpBtn);

          const editEpBtn = document.createElement("button");
          editEpBtn.type = "button";
          editEpBtn.className = "trash-btn edit-icon-btn";
          editEpBtn.setAttribute("aria-label", "Edit episode");
          editEpBtn.innerHTML = createEditIcon();
          editEpBtn.addEventListener("click", () => {
            libState.editingEpisodeId = ep.id;
            renderSeriesDetail();
          });
          right.appendChild(editEpBtn);

          const delEpBtn = document.createElement("button");
          delEpBtn.type = "button";
          delEpBtn.className = "trash-btn";
          delEpBtn.setAttribute("aria-label", "Delete episode");
          delEpBtn.innerHTML = createTrashIcon();
          delEpBtn.addEventListener("click", async () => {
            if (!confirm(`Delete S${season.season_number}E${ep.episode_number}?`)) return;
            const { error } = await sb.from("episodes").delete().eq("id", ep.id);
            if (error) {
              showToast(error.message, "error");
              return;
            }
            if (epCreditsMap[ep.id]) {
              try {
                await saveEpisodeCredits(mat, ep.id, { director: "", writer: "" });
              } catch (_) {}
            }
            await onDataChanged();
            showToast("Episode deleted", "success");
          });
          right.appendChild(delEpBtn);

          epRow.appendChild(left);
          epRow.appendChild(right);
          epList.appendChild(epRow);
        }

        sCard.appendChild(epList);
      }

      listWrap.appendChild(sCard);
    }

    root.appendChild(listWrap);
  }

  function createProjectLogRow(entry) {
    const d = entry.details || {};
    const row = document.createElement("div");
    row.className = "stage-log-row";

    const top = document.createElement("div");
    top.className = "stage-log-top";

    const info = document.createElement("div");
    info.className = "stage-log-info";

    const dateEl = document.createElement("span");
    dateEl.className = "stage-log-date";
    dateEl.textContent = formatNiceDate(entry.entry_date);
    info.appendChild(dateEl);

    if (d.topic && d.topic.trim()) {
      const topicEl = document.createElement("span");
      topicEl.className = "stage-log-topic";
      topicEl.textContent = d.topic.trim();
      info.appendChild(topicEl);
    }

    if (d.duration_min !== undefined && d.duration_min !== null && d.duration_min !== "") {
      const durText = formatDuration(d.duration_min);
      if (durText) {
        const metaEl = document.createElement("span");
        metaEl.className = "stage-log-meta";
        metaEl.textContent = durText;
        info.appendChild(metaEl);
      }
    }

    top.appendChild(info);

    const right = document.createElement("div");
    right.className = "diary-right";

    const rFormatted = formatRating(entry.rating ?? d.rating ?? null);
    if (rFormatted) {
      const badge = document.createElement("span");
      badge.className = "rating-badge";
      badge.textContent = `★ ${rFormatted}`;
      right.appendChild(badge);
    }

    if (onEditEntry) {
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "trash-btn edit-icon-btn";
      editBtn.setAttribute("aria-label", "Edit log");
      editBtn.innerHTML = createEditIcon();
      editBtn.addEventListener("click", () => onEditEntry(entry));
      right.appendChild(editBtn);
    }

    if (onDeleteEntry) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "trash-btn";
      delBtn.setAttribute("aria-label", "Delete log");
      delBtn.innerHTML = createTrashIcon();
      delBtn.addEventListener("click", () => onDeleteEntry(entry.id));
      right.appendChild(delBtn);
    }

    top.appendChild(right);
    row.appendChild(top);

    if (entry.note && entry.note.trim()) {
      const noteEl = document.createElement("div");
      noteEl.className = "diary-note";
      noteEl.textContent = entry.note;
      row.appendChild(noteEl);
    }

    return row;
  }

  function renderStageForm() {
    const mat = state.materials.find((m) => m.id === libState.activeProjectId);
    if (!mat) {
      openList();
      return;
    }

    const editingStage = libState.editingStageId
      ? (state.projectStages || []).find((s) => s.id === libState.editingStageId) || null
      : null;

    if (libState.editingStageId && !editingStage) {
      libState.mode = "project";
      libState.editingStageId = null;
      renderProjectDetail();
      return;
    }

    const backToProject = () => {
      libState.mode = "project";
      libState.editingStageId = null;
      render();
      window.scrollTo({ top: 0 });
    };

    root.innerHTML = "";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>${mat.title}</span>`;
    backBtn.addEventListener("click", backToProject);
    root.appendChild(backBtn);

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = editingStage ? "Edit stage" : "New stage";
    header.appendChild(h1);
    root.appendChild(header);

    const form = document.createElement("form");
    form.className = "log-form";

    const card = document.createElement("div");
    card.className = "surface-card form-surface";

    const tWrap = document.createElement("div");
    tWrap.className = "field-stack";
    tWrap.innerHTML = `<label class="field-label" for="ps-title">Stage name</label>`;
    const tIn = document.createElement("input");
    tIn.id = "ps-title";
    tIn.type = "text";
    tIn.className = "bare-input";
    tIn.required = true;
    tIn.placeholder = "e.g. Schematic, PCB layout, Firmware";
    tIn.value = editingStage?.title || "";
    tWrap.appendChild(tIn);
    card.appendChild(tWrap);

    const dRow = document.createElement("div");
    dRow.className = "two-col";
    const stWrap = document.createElement("div");
    stWrap.className = "field-stack";
    stWrap.innerHTML = `<label class="field-label" for="ps-start">Start (optional)</label>`;
    const stIn = document.createElement("input");
    stIn.id = "ps-start";
    stIn.type = "date";
    stIn.className = "bare-input";
    stIn.value = editingStage?.started_at || "";
    stWrap.appendChild(stIn);

    const enWrap = document.createElement("div");
    enWrap.className = "field-stack";
    enWrap.innerHTML = `<label class="field-label" for="ps-end">End (optional)</label>`;
    const enIn = document.createElement("input");
    enIn.id = "ps-end";
    enIn.type = "date";
    enIn.className = "bare-input";
    enIn.value = editingStage?.completed_at || "";
    enWrap.appendChild(enIn);

    dRow.appendChild(stWrap);
    dRow.appendChild(enWrap);
    card.appendChild(dRow);

    const clearEndRow = document.createElement("div");
    clearEndRow.className = "field-hint-row";
    const clearEndHint = document.createElement("span");
    clearEndHint.className = "field-hint";
    clearEndHint.textContent = "Leave End date empty if ongoing.";
    const clearEndBtn = document.createElement("button");
    clearEndBtn.type = "button";
    clearEndBtn.className = "text-pill" + (enIn.value ? "" : " hidden");
    clearEndBtn.textContent = "Clear end date";
    enIn.addEventListener("change", () => {
      clearEndBtn.classList.toggle("hidden", !enIn.value);
    });
    clearEndBtn.addEventListener("click", () => {
      enIn.value = "";
      clearEndBtn.classList.add("hidden");
    });
    clearEndRow.appendChild(clearEndHint);
    clearEndRow.appendChild(clearEndBtn);
    card.appendChild(clearEndRow);

    const descWrap = document.createElement("div");
    descWrap.className = "field-stack";
    descWrap.innerHTML = `<label class="field-label" for="ps-desc">Description (optional)</label>`;
    const descIn = document.createElement("textarea");
    descIn.id = "ps-desc";
    descIn.rows = 3;
    descIn.className = "bare-textarea";
    descIn.placeholder = "Notes about this stage...";
    descIn.value = editingStage?.description || "";
    descWrap.appendChild(descIn);
    card.appendChild(descWrap);

    form.appendChild(card);

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.textContent = editingStage ? "Save changes" : "Add stage";
    form.appendChild(saveBtn);

    if (editingStage) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger-soft";
      delBtn.textContent = "Delete stage";
      delBtn.addEventListener("click", async () => {
        if (!confirm(`Delete stage "${editingStage.title}"? Past logs will stay under the project.`)) return;
        const { error } = await sb.from("project_stages").delete().eq("id", editingStage.id);
        if (error) {
          showToast(error.message, "error");
          return;
        }
        libState.mode = "project";
        libState.editingStageId = null;
        await onDataChanged();
        showToast("Stage deleted", "success");
      });
      form.appendChild(delBtn);
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = tIn.value.trim();
      if (!title) return;
      const startedAt = stIn.value || null;
      const completedAt = enIn.value || null;
      if (startedAt && completedAt && completedAt < startedAt) {
        showToast("End date must be on or after start date", "error");
        return;
      }

      saveBtn.disabled = true;
      try {
        if (editingStage) {
          const { error } = await sb
            .from("project_stages")
            .update({
              title,
              started_at: startedAt,
              completed_at: completedAt,
              description: descIn.value.trim(),
            })
            .eq("id", editingStage.id);
          if (error) {
            showToast(error.message, "error");
            return;
          }
          libState.mode = "project";
          libState.editingStageId = null;
          await onDataChanged();
          showToast("Stage updated", "success");
        } else {
          const stages = (state.projectStages || []).filter((s) => s.material_id === mat.id);
          const nextOrder = stages.length > 0
            ? Math.max(...stages.map((s) => Number(s.sort_order) || 0)) + 1
            : 0;

          const { error } = await sb.from("project_stages").insert({
            material_id: mat.id,
            title,
            description: descIn.value.trim(),
            sort_order: nextOrder,
            started_at: startedAt,
            completed_at: completedAt,
          });
          if (error) {
            showToast(error.message, "error");
            return;
          }
          libState.mode = "project";
          libState.editingStageId = null;
          await onDataChanged();
          showToast("Stage added", "success");
        }
      } finally {
        saveBtn.disabled = false;
      }
    });

    root.appendChild(form);
  }

  function renderProjectDetail() {
    const mat = state.materials.find((m) => m.id === libState.activeProjectId);
    if (!mat) {
      openList();
      return;
    }

    const stats = computeMaterialProgress(mat, state);
    const sortedLogs = [...stats.logs].sort(
      (a, b) => (b.entry_date || "").localeCompare(a.entry_date || "")
        || (b.created_at || "").localeCompare(a.created_at || "")
    );
    const stages = (state.projectStages || [])
      .filter((s) => s.material_id === mat.id)
      .sort((a, b) => (a.sort_order - b.sort_order) || (a.created_at || "").localeCompare(b.created_at || ""));

    root.innerHTML = "";

    const topBar = document.createElement("div");
    topBar.className = "proj-top-bar";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>Library</span>`;
    backBtn.addEventListener("click", openList);

    const addStageBtn = document.createElement("button");
    addStageBtn.type = "button";
    addStageBtn.className = "pill-add-btn";
    addStageBtn.textContent = "+ Add";
    addStageBtn.addEventListener("click", () => openStageForm(null));

    topBar.appendChild(backBtn);
    topBar.appendChild(addStageBtn);
    root.appendChild(topBar);

    const headerCard = document.createElement("div");
    headerCard.className = "surface-card series-hero";
    const heroTop = document.createElement("div");
    heroTop.className = "lib-card-top";
    const heroTitles = document.createElement("div");
    heroTitles.className = "lib-card-titles";

    if (mat.meta?.environment) {
      const envLine = document.createElement("div");
      envLine.className = "lib-card-kicker";
      envLine.textContent = mat.meta.environment;
      heroTitles.appendChild(envLine);
    }

    const h1 = document.createElement("h1");
    h1.className = "series-title";
    h1.textContent = mat.title;
    heroTitles.appendChild(h1);

    if (mat.creator) {
      const c = document.createElement("div");
      c.className = "lib-card-creator";
      c.textContent = mat.creator;
      heroTitles.appendChild(c);
    }

    const dateRange = formatDateRange(mat.started_at, mat.completed_at);
    if (dateRange) {
      const dr = document.createElement("div");
      dr.className = "lib-card-creator";
      dr.textContent = dateRange;
      heroTitles.appendChild(dr);
    }
    heroTop.appendChild(heroTitles);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "trash-btn lib-edit-btn edit-icon-btn";
    editBtn.setAttribute("aria-label", "Edit project");
    editBtn.innerHTML = createEditIcon();
    editBtn.addEventListener("click", () => openEditForm(mat));
    heroTop.appendChild(editBtn);
    headerCard.appendChild(heroTop);

    const sumParts = [
      `${stages.length} ${stages.length === 1 ? "stage" : "stages"}`,
      `${stats.logs.length} ${stats.logs.length === 1 ? "session" : "sessions"}`,
    ];
    if (stats.totalMin > 0) sumParts.push(formatDuration(stats.totalMin));
    const sumEl = document.createElement("div");
    sumEl.className = "lib-progress-text";
    sumEl.textContent = sumParts.join(" · ");
    headerCard.appendChild(sumEl);

    const heroActions = document.createElement("div");
    heroActions.className = "lib-card-actions";
    const logProjBtn = document.createElement("button");
    logProjBtn.type = "button";
    logProjBtn.className = "mini-action-btn primary";
    logProjBtn.textContent = "Log project";
    logProjBtn.addEventListener("click", () => {
      onLogPreset({ category: "projects", subcategory: "project", materialId: mat.id });
    });
    heroActions.appendChild(logProjBtn);
    headerCard.appendChild(heroActions);
    root.appendChild(headerCard);

    const listSection = document.createElement("div");
    listSection.className = "section-block";

    if (stages.length > 0) {
      const sLbl = document.createElement("span");
      sLbl.className = "section-label";
      sLbl.textContent = `Stages (${stages.length})`;
      listSection.appendChild(sLbl);
    }

    const listWrap = document.createElement("div");
    listWrap.className = "seasons-list";

    if (stages.length === 0) {
      const emptyCard = document.createElement("div");
      emptyCard.className = "surface-card placeholder-card";
      const et = document.createElement("h2");
      et.className = "placeholder-title";
      et.textContent = "No stages yet";
      const ep = document.createElement("p");
      ep.className = "placeholder-desc";
      ep.textContent = "Tap + Add in the top right to create a stage, or log sessions straight under the project.";
      emptyCard.appendChild(et);
      emptyCard.appendChild(ep);
      listWrap.appendChild(emptyCard);
    }

    for (const stage of stages) {
      const card = document.createElement("div");
      card.className = "surface-card stage-card";

      const stageLogs = sortedLogs.filter((e) => e.stage_id === stage.id);
      const stageMin = stageLogs.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);

      const sHead = document.createElement("div");
      sHead.className = "season-header";
      const sInfo = document.createElement("div");
      sInfo.className = "season-info";
      const sTitle = document.createElement("h3");
      sTitle.className = "season-title";
      sTitle.textContent = stage.title;
      sInfo.appendChild(sTitle);

      const sMetaParts = [];
      const sr = formatDateRange(stage.started_at, stage.completed_at);
      if (sr) sMetaParts.push(sr);
      sMetaParts.push(`${stageLogs.length} ${stageLogs.length === 1 ? "session" : "sessions"}`);
      if (stageMin > 0) sMetaParts.push(formatDuration(stageMin));
      const sMeta = document.createElement("span");
      sMeta.className = "season-meta";
      sMeta.textContent = sMetaParts.join(" · ");
      sInfo.appendChild(sMeta);
      sHead.appendChild(sInfo);

      const sActions = document.createElement("div");
      sActions.className = "season-actions";

      const logStageBtn = document.createElement("button");
      logStageBtn.type = "button";
      logStageBtn.className = "mini-action-btn primary";
      logStageBtn.textContent = "Log";
      logStageBtn.addEventListener("click", () => {
        onLogPreset({
          category: "projects",
          subcategory: "project",
          materialId: mat.id,
          stageId: stage.id,
        });
      });
      sActions.appendChild(logStageBtn);

      const editSBtn = document.createElement("button");
      editSBtn.type = "button";
      editSBtn.className = "trash-btn edit-icon-btn";
      editSBtn.setAttribute("aria-label", "Edit stage");
      editSBtn.innerHTML = createEditIcon();
      editSBtn.addEventListener("click", () => openStageForm(stage));
      sActions.appendChild(editSBtn);

      const delSBtn = document.createElement("button");
      delSBtn.type = "button";
      delSBtn.className = "trash-btn";
      delSBtn.setAttribute("aria-label", "Delete stage");
      delSBtn.innerHTML = createTrashIcon();
      delSBtn.addEventListener("click", async () => {
        if (!confirm(`Delete stage "${stage.title}"? Past logs will stay under the project.`)) return;
        const { error } = await sb.from("project_stages").delete().eq("id", stage.id);
        if (error) {
          showToast(error.message, "error");
          return;
        }
        await onDataChanged();
        showToast("Stage deleted", "success");
      });
      sActions.appendChild(delSBtn);

      sHead.appendChild(sActions);
      card.appendChild(sHead);

      if (stage.description && stage.description.trim()) {
        const descP = document.createElement("p");
        descP.className = "stage-desc";
        descP.textContent = stage.description;
        card.appendChild(descP);
      }

      if (stageLogs.length > 0) {
        const logsWrap = document.createElement("div");
        logsWrap.className = "stage-logs-list";
        for (const entry of stageLogs) {
          logsWrap.appendChild(createProjectLogRow(entry));
        }
        card.appendChild(logsWrap);
      } else {
        const emptyLog = document.createElement("p");
        emptyLog.className = "stage-log-empty";
        emptyLog.textContent = "No logs in this stage yet.";
        card.appendChild(emptyLog);
      }

      listWrap.appendChild(card);
    }

    listSection.appendChild(listWrap);
    root.appendChild(listSection);

    const directLogs = sortedLogs.filter((e) => !e.stage_id);
    if (directLogs.length > 0) {
      const directMin = directLogs.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
      const dSec = document.createElement("div");
      dSec.className = "section-block";

      const dHead = document.createElement("div");
      dHead.className = "week-detail-header";
      const dLbl = document.createElement("span");
      dLbl.className = "section-label";
      dLbl.style.margin = "0 0 0 4px";
      dLbl.textContent = stages.length > 0 ? "Direct logs (no stage)" : "Logs";
      const dSub = document.createElement("span");
      dSub.className = "week-detail-sub";
      dSub.textContent = `${directLogs.length} ${directLogs.length === 1 ? "session" : "sessions"}${directMin > 0 ? ` · ${formatDuration(directMin)}` : ""}`;
      dHead.appendChild(dLbl);
      dHead.appendChild(dSub);
      dSec.appendChild(dHead);

      const dCard = document.createElement("div");
      dCard.className = "surface-card stage-card";
      const logsWrap = document.createElement("div");
      logsWrap.className = "stage-logs-list";
      logsWrap.style.borderTop = "none";
      logsWrap.style.paddingTop = "0";
      for (const entry of directLogs) {
        logsWrap.appendChild(createProjectLogRow(entry));
      }
      dCard.appendChild(logsWrap);
      dSec.appendChild(dCard);
      root.appendChild(dSec);
    }
  }

  function render() {
    if (libState.mode === "form") {
      renderForm();
    } else if (libState.mode === "series") {
      renderSeriesDetail();
    } else if (libState.mode === "project") {
      renderProjectDetail();
    } else if (libState.mode === "stage_form") {
      renderStageForm();
    } else if (libState.mode === "trip_form") {
      renderTripForm();
    } else if (libState.mode === "trip_detail") {
      renderTripDetail();
    } else {
      renderList();
    }
  }

  return {
    render,
    refreshIfSafe() {
      if (libState.mode === "form" || libState.mode === "stage_form" || libState.mode === "trip_form") return;
      if (libState.mode === "series" && libState.editingEpisodeId) return;
      render();
    },
    openCreateForm,
    openTripDetail,
    openTripForm,
  };
}