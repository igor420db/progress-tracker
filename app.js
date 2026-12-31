import {
  SUPABASE_URL,
  SUPABASE_KEY,
  CATEGORIES,
  GYM_EXERCISES,
  normalizeCategoryKey,
  getEffectiveSubcategory,
  getCategoryConfig,
  getSubcategoryLabel,
} from "./js/config.js";
import {
  getTodayLocal,
  formatDateKey,
  formatLongDate,
  formatShortDate,
  formatRating,
  parseDateKey,
  getISOWeekInfo,
} from "./js/utils.js";
import {
  initLibrary,
  computeMaterialProgress,
  formatDuration,
  formatPLN,
  getMuseumEntryPrice,
  getTripDays,
} from "./js/library.js";
import { initStats } from "./js/stats.js";
import { initGoals, evaluateQuotasForWeek, getQuotaWeekBadge } from "./js/goals.js";

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const initialToday = getTodayLocal();

// --- Shared state ---
const state = {
  user: null,
  activeTab: "calendar",
  calMode: "days",
  calFilter: "all",
  selectedDate: initialToday,
  selectedWeekKey: getISOWeekInfo(initialToday).key,
  selectedWeekCategory: null,
  currentMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  logCategory: "gym",
  logSubcategory: null,
  logMaterialId: null,
  logSeasonId: null,
  logEpisodeIds: [],
  logStageId: null,
  logTripId: null,
  editingEntryId: null,
  editingOriginalEntry: null,
  lastAutoDate: initialToday,
  entries: [],
  materials: [],
  seasons: [],
  episodes: [],
  projectStages: [],
  trips: [],
  quotas: [],
};

let currentGymExercises = [];
let refreshGymExercisesUI = null;

// --- DOM refs ---
const authView = document.getElementById("auth-view");
const appShell = document.getElementById("app-shell");
const authForm = document.getElementById("auth-form");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const loginBtn = document.getElementById("login-btn");
const signupBtn = document.getElementById("signup-btn");
const authMessage = document.getElementById("auth-message");

const tabButtons = document.querySelectorAll(".tab-btn");
const tabViews = {
  calendar: document.getElementById("view-calendar"),
  library: document.getElementById("view-library"),
  log: document.getElementById("view-log"),
  stats: document.getElementById("view-stats"),
  goals: document.getElementById("view-goals"),
};

const calModeDaysBtn = document.getElementById("cal-mode-days");
const calModeWeeksBtn = document.getElementById("cal-mode-weeks");
const calDaysPane = document.getElementById("cal-days-pane");
const calWeeksPane = document.getElementById("cal-weeks-pane");
const prevMonthBtn = document.getElementById("prev-month-btn");
const nextMonthBtn = document.getElementById("next-month-btn");
const todayBtn = document.getElementById("today-btn");
const monthLabel = document.getElementById("month-label");
const calendarFiltersEl = document.getElementById("calendar-filters");
const calendarGrid = document.getElementById("calendar-grid");
const selectedDateLabel = document.getElementById("selected-date-label");
const dayEntriesList = document.getElementById("day-entries-list");
const weeksPickerEl = document.getElementById("weeks-picker");
const weekDetailEl = document.getElementById("week-detail");

const logPageTitle = document.getElementById("log-page-title");
const logCancelEditBtn = document.getElementById("log-cancel-edit-btn");
const logForm = document.getElementById("log-form");
const logDateInput = document.getElementById("log-date");
const logTripDateHint = document.getElementById("log-trip-date-hint");
const logCategoryPills = document.getElementById("log-category-pills");
const logSubcategoryWrap = document.getElementById("log-subcategory-wrap");
const logSubcategoryPills = document.getElementById("log-subcategory-pills");
const logDynamicFields = document.getElementById("log-dynamic-fields");
const logRatingCard = document.getElementById("log-rating-card");
const logRatingInput = document.getElementById("log-rating-input");
const logRatingPills = document.getElementById("log-rating-pills");
const logRatingClear = document.getElementById("log-rating-clear");
const logNoteInput = document.getElementById("log-note");
const logSaveBtn = document.getElementById("log-save-btn");

const statsUserEmail = document.getElementById("stats-user-email");
const logoutBtn = document.getElementById("logout-btn");

const toastEl = document.getElementById("toast");
let toastTimer = null;

// --- UI helpers ---
function showToast(text, type = "success") {
  if (toastTimer) clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastEl.className = `toast ${type}`;
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 2600);
}

function showAuthMessage(text, type = "success") {
  authMessage.textContent = text;
  if (!text) {
    authMessage.className = "inline-message hidden";
    return;
  }
  authMessage.className = `inline-message ${type}`;
}

function setAuthLoading(isLoading) {
  loginBtn.disabled = isLoading;
  signupBtn.disabled = isLoading;
  logoutBtn.disabled = isLoading;
}

function getSelectedTrip() {
  const supportsTrip = state.logCategory === "hiking" || state.logCategory === "travel";
  if (!supportsTrip || !state.logTripId) return null;
  return (state.trips || []).find((t) => t.id === state.logTripId) || null;
}

function syncDateBoundsForTrip({ clamp = false, announce = false } = {}) {
  const trip = getSelectedTrip();
  if (!trip) {
    logDateInput.removeAttribute("min");
    logDateInput.removeAttribute("max");
    logTripDateHint.textContent = "";
    logTripDateHint.classList.add("hidden");
    return;
  }

  logDateInput.min = trip.start_date;
  logDateInput.max = trip.end_date;

  const rangeLabel = trip.start_date === trip.end_date
    ? formatShortDate(trip.start_date)
    : `${formatShortDate(trip.start_date)} – ${formatShortDate(trip.end_date)}`;
  logTripDateHint.textContent = `Locked to trip "${trip.title}" (${rangeLabel})`;
  logTripDateHint.classList.remove("hidden");

  if (clamp && logDateInput.value) {
    let adjusted = null;
    if (logDateInput.value < trip.start_date) adjusted = trip.start_date;
    else if (logDateInput.value > trip.end_date) adjusted = trip.end_date;

    if (adjusted) {
      logDateInput.value = adjusted;
      if (announce) {
        showToast(`Date set to ${formatShortDate(adjusted)} (within trip)`, "success");
      }
    }
  }
}

function refreshAutoLogDateIfStale() {
  const freshToday = getTodayLocal();
  if (freshToday !== state.lastAutoDate) {
    if (!state.logTripId && logDateInput.value === state.lastAutoDate) {
      logDateInput.value = freshToday;
    }
    state.lastAutoDate = freshToday;
  }
}

function exitEditMode({ resetDate = false } = {}) {
  state.editingEntryId = null;
  state.editingOriginalEntry = null;
  currentGymExercises = [];
  refreshGymExercisesUI = null;
  logPageTitle.textContent = "Log activity";
  logSaveBtn.textContent = "Save log";
  logCancelEditBtn.classList.add("hidden");
  logNoteInput.value = "";
  logRatingInput.value = "";
  state.logEpisodeIds = [];
  state.logStageId = null;
  state.logTripId = null;
  if (resetDate) {
    const today = getTodayLocal();
    logDateInput.value = today;
    state.lastAutoDate = today;
  }
  renderLogCategoryPills();
  renderLogSubcategoryPills();
  renderLogDynamicFields();
  syncDateBoundsForTrip({ clamp: false });
  syncRatingUI();
}

function switchTab(tabName) {
  if (!tabViews[tabName]) return;
  state.activeTab = tabName;

  for (const [key, view] of Object.entries(tabViews)) {
    view.classList.toggle("hidden", key !== tabName);
  }
  for (const btn of tabButtons) {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  }
  if (tabName === "log" && !state.editingEntryId) {
    refreshAutoLogDateIfStale();
    refreshTripSelectOptions();
    syncDateBoundsForTrip({ clamp: false });
  } else if (tabName === "library") {
    library.refreshIfSafe();
  } else if (tabName === "stats") {
    stats.render();
  } else if (tabName === "goals") {
    goals.refreshIfSafe();
  }
  window.scrollTo({ top: 0 });
}

function openLogWithPreset({
  category,
  subcategory = null,
  materialId = null,
  seasonId = null,
  episodeId = null,
  stageId = null,
  tripId = null,
  preferredDate = null,
}) {
  state.editingEntryId = null;
  state.editingOriginalEntry = null;
  currentGymExercises = [];
  refreshGymExercisesUI = null;
  logPageTitle.textContent = "Log activity";
  logSaveBtn.textContent = "Save log";
  logCancelEditBtn.classList.add("hidden");

  if (preferredDate) {
    logDateInput.value = preferredDate;
  } else {
    refreshAutoLogDateIfStale();
  }

  state.logCategory = normalizeCategoryKey(category);
  const catCfg = CATEGORIES[state.logCategory];
  const subKeys = catCfg?.subcategories ? Object.keys(catCfg.subcategories) : [];
  state.logSubcategory = subcategory || (subKeys.length > 0 ? subKeys[0] : null);
  state.logMaterialId = materialId || null;
  state.logSeasonId = seasonId || null;
  state.logEpisodeIds = episodeId ? [episodeId] : [];
  state.logStageId = stageId || null;
  state.logTripId = tripId || null;
  logNoteInput.value = "";
  logRatingInput.value = "";
  renderLogCategoryPills();
  renderLogSubcategoryPills();
  renderLogDynamicFields();
  syncDateBoundsForTrip({ clamp: true, announce: false });
  syncRatingUI();
  switchTab("log");
}

logCancelEditBtn.addEventListener("click", () => {
  exitEditMode({ resetDate: true });
  switchTab("calendar");
});

const stats = initStats({ state });
const goals = initGoals({
  sb,
  state,
  onDataChanged: async () => {
    await loadAllData();
  },
  showToast,
});

const library = initLibrary({
  sb,
  state,
  onDataChanged: async () => {
    await loadAllData();
  },
  onLogPreset: openLogWithPreset,
  onEditEntry: (entry) => startEditEntry(entry),
  onDeleteEntry: (entryId) => deleteEntry(entryId),
  showToast,
});

// --- Data loading ---
async function loadAllData() {
  const [
    entriesRes,
    materialsRes,
    seasonsRes,
    episodesRes,
    stagesRes,
    tripsRes,
    quotasRes,
  ] = await Promise.all([
    sb.from("entries").select("*").order("entry_date", { ascending: false }).order("created_at", { ascending: false }),
    sb.from("materials").select("*").order("created_at", { ascending: false }),
    sb.from("seasons").select("*").order("season_number", { ascending: true }),
    sb.from("episodes").select("*").order("episode_number", { ascending: true }),
    sb.from("project_stages").select("*").order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
    sb.from("trips").select("*").order("start_date", { ascending: false }).order("created_at", { ascending: false }),
    sb.from("quotas").select("*").order("starts_on", { ascending: false }),
  ]);

  const firstErr = [
    entriesRes,
    materialsRes,
    seasonsRes,
    episodesRes,
    stagesRes,
    tripsRes,
    quotasRes,
  ].find((r) => r.error)?.error;
  if (firstErr) {
    showToast("Load error: " + firstErr.message, "error");
  }

  state.entries = entriesRes.data || [];
  state.materials = materialsRes.data || [];
  state.seasons = seasonsRes.data || [];
  state.episodes = episodesRes.data || [];
  state.projectStages = stagesRes.data || [];
  state.trips = tripsRes.data || [];
  state.quotas = quotasRes.data || [];

  renderCalendar();
  renderDayEntries();
  renderWeeks();
  stats.render();
  library.refreshIfSafe();
  goals.refreshIfSafe();
  if (state.activeTab === "log") {
    refreshTripSelectOptions();
    syncDateBoundsForTrip({ clamp: false });
  }
}

function updateAuthUI(user) {
  const prevId = state.user?.id || null;
  const nextId = user?.id || null;
  state.user = user;

  if (user) {
    authView.classList.add("hidden");
    appShell.classList.remove("hidden");
    statsUserEmail.textContent = user.email;
    passwordInput.value = "";
    showAuthMessage("");

    if (prevId !== nextId) {
      loadAllData();
    }
  } else {
    appShell.classList.add("hidden");
    authView.classList.remove("hidden");
    statsUserEmail.textContent = "";
    state.entries = [];
    state.materials = [];
    state.seasons = [];
    state.episodes = [];
    state.projectStages = [];
    state.trips = [];
    state.quotas = [];
    renderCalendar();
    renderDayEntries();
    renderWeeks();
    stats.render();
    library.render();
    goals.render();
  }
}

// --- Auth handlers ---
authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showAuthMessage("");
  setAuthLoading(true);
  try {
    const { error } = await sb.auth.signInWithPassword({
      email: emailInput.value.trim(),
      password: passwordInput.value,
    });
    if (error) showAuthMessage(error.message, "error");
  } catch (err) {
    showAuthMessage(err.message || "Connection error.", "error");
  } finally {
    setAuthLoading(false);
  }
});

signupBtn.addEventListener("click", async () => {
  if (!authForm.reportValidity()) return;
  showAuthMessage("");
  setAuthLoading(true);
  try {
    const { data, error } = await sb.auth.signUp({
      email: emailInput.value.trim(),
      password: passwordInput.value,
    });
    if (error) {
      showAuthMessage(error.message, "error");
      return;
    }
    if (!data.session) {
      showAuthMessage("Account created. Check your email to confirm, then log in.", "success");
    }
  } catch (err) {
    showAuthMessage(err.message || "Connection error.", "error");
  } finally {
    setAuthLoading(false);
  }
});

logoutBtn.addEventListener("click", async () => {
  setAuthLoading(true);
  try {
    const { error } = await sb.auth.signOut();
    if (error) showToast(error.message, "error");
  } finally {
    setAuthLoading(false);
  }
});

// --- Shared diary entry renderer ---
function hasVal(v) {
  return v !== undefined && v !== null && v !== "";
}

function getEntryTitle(entry) {
  const details = entry.details || {};
  const normCat = normalizeCategoryKey(entry.category);

  if (entry.material_id) {
    const mat = state.materials.find((m) => m.id === entry.material_id);
    if (mat) {
      if (entry.season_id) {
        const season = state.seasons.find((s) => s.id === entry.season_id);
        if (entry.episode_id) {
          const ep = state.episodes.find((e) => e.id === entry.episode_id);
          if (season && ep) return `${mat.title} · S${season.season_number}E${ep.episode_number}`;
        } else if (season) {
          return `${mat.title} · Season ${season.season_number}`;
        }
      }
      return mat.title;
    }
  }
  if (details.title) return details.title;
  if (details.summit) return details.summit;
  if (details.topic) return details.topic;
  if (details.sport_name) return details.sport_name;
  if (normCat === "achievement") return "Achievement";
  return getCategoryConfig(entry.category).label;
}

function getEntryStageTitle(entry) {
  if (!entry.stage_id) return "";
  const stage = (state.projectStages || []).find((s) => s.id === entry.stage_id);
  return stage ? stage.title : "";
}

function extractGymMaxes(exercises) {
  const maxes = [];
  if (!Array.isArray(exercises)) return maxes;
  for (const ex of exercises) {
    if (Array.isArray(ex.sets)) {
      const flagged = ex.sets
        .filter((s) => s.is_max && Number(s.weight_kg) > 0)
        .map((s) => Number(s.weight_kg));
      if (flagged.length > 0) {
        maxes.push({ name: ex.name, weight_kg: Math.max(...flagged) });
      }
    } else if (ex.is_max && Number(ex.weight_kg) > 0) {
      maxes.push({ name: ex.name, weight_kg: Number(ex.weight_kg) });
    }
  }
  return maxes;
}

function getEntryMeta(entry) {
  const details = entry.details || {};
  const normCat = normalizeCategoryKey(entry.category);
  const parts = [];
  const mat = entry.material_id ? state.materials.find((m) => m.id === entry.material_id) : null;

  if (normCat === "achievement") {
    if (details.location) parts.push(details.location);
    if (details.tag) parts.push(details.tag);
    return parts.join(" · ");
  }

  if (normCat === "travel" && entry.subcategory === "museum") {
    const city = details.city || mat?.meta?.city;
    const country = details.country || mat?.meta?.country;
    if (city) parts.push(city);
    if (country) parts.push(country);
    const materialsMap = mat ? new Map([[mat.id, mat]]) : new Map();
    const price = getMuseumEntryPrice(entry, materialsMap);
    parts.push(price > 0 ? formatPLN(price) : "Free");
    if (hasVal(details.duration_min)) parts.push(`${details.duration_min} min`);
  } else {
    if (entry.episode_id) {
      const ep = state.episodes.find((e) => e.id === entry.episode_id);
      if (ep?.title) parts.push(ep.title);
    }
    if (entry.material_id && details.topic) parts.push(details.topic);
    if (details.country) parts.push(details.country);
    if (details.yoga_type) parts.push(details.yoga_type);
    if (details.language_name) parts.push(details.language_name);
    if (hasVal(details.duration_min)) parts.push(`${details.duration_min} min`);
    if (hasVal(details.pages)) parts.push(`${details.pages} pages`);
    if (hasVal(details.distance_km)) parts.push(`${details.distance_km} km`);
    if (Array.isArray(details.muscles) && details.muscles.length > 0) {
      parts.push(details.muscles.join(", "));
    }

    if (Array.isArray(details.exercises) && details.exercises.length > 0) {
      parts.push(`${details.exercises.length} ${details.exercises.length === 1 ? "exercise" : "exercises"}`);
      const maxes = extractGymMaxes(details.exercises);
      if (maxes.length > 0) {
        parts.push(maxes.map((m) => `Max ${m.name}: ${m.weight_kg} kg`).join(", "));
      }
    } else if (hasVal(details.top_weight_kg)) {
      parts.push(`Top ${details.top_weight_kg} kg`);
    }

    const effectiveSource = normCat === "books"
      ? (mat?.meta?.source || entry.source)
      : entry.source;
    if (effectiveSource) parts.push(effectiveSource);

    if (details.finished_book === true) parts.push("Finished");

    if (details.sport_name) parts.push(details.sport_name);
    if (hasVal(details.distance_m)) parts.push(`${details.distance_m} m`);
    if (hasVal(details.laps)) parts.push(`${details.laps} laps`);
    if (details.stroke) parts.push(details.stroke);
    if (details.climb_style) parts.push(details.climb_style);
    if (details.max_grade) parts.push(`Max ${details.max_grade}`);
    if (hasVal(details.routes_count)) parts.push(`${details.routes_count} routes`);
    if (details.opponent) parts.push(`vs ${details.opponent}`);
    if (details.score) parts.push(details.score);
    if (details.place) parts.push(details.place);
  }

  if (entry.trip_id) {
    const trip = (state.trips || []).find((t) => t.id === entry.trip_id);
    if (trip) parts.push(`Trip: ${trip.title}`);
  }

  return parts.join(" · ");
}

function createDiaryRow(entry, { showDate = false } = {}) {
  const normCat = normalizeCategoryKey(entry.category);
  const isAchievement = normCat === "achievement";
  const catCfg = getCategoryConfig(entry.category);
  const titleText = getEntryTitle(entry);
  const stageTitle = getEntryStageTitle(entry);
  const effectiveSub = getEffectiveSubcategory(entry);
  const subLabel = isAchievement
    ? ""
    : effectiveSub
      ? getSubcategoryLabel(entry.category, effectiveSub)
      : (titleText !== catCfg.label ? catCfg.label : "");
  const metaText = getEntryMeta(entry);
  const ratingValue = isAchievement ? null : (entry.rating ?? entry.details?.rating ?? null);

  const row = document.createElement("article");
  row.className = "diary-row" + (isAchievement ? " achievement-row" : "");

  const left = document.createElement("div");
  left.className = "diary-left";

  const bar = document.createElement("div");
  bar.className = "diary-accent-bar";
  bar.style.backgroundColor = catCfg.color;
  left.appendChild(bar);

  const content = document.createElement("div");
  content.className = "diary-content";

  if (showDate) {
    const dateTag = document.createElement("div");
    dateTag.className = "diary-date-tag";
    dateTag.textContent = parseDateKey(entry.entry_date).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    content.appendChild(dateTag);
  }

  if (isAchievement) {
    const kicker = document.createElement("div");
    kicker.className = "diary-achievement-kicker";
    kicker.textContent = "Bigger Achievement";
    content.appendChild(kicker);
  }

  const titleLine = document.createElement("div");
  titleLine.className = "diary-title-line";
  const titleEl = document.createElement("span");
  titleEl.className = "diary-title";
  titleEl.textContent = titleText;
  titleLine.appendChild(titleEl);
  if (subLabel) {
    const subEl = document.createElement("span");
    subEl.className = "diary-sub";
    subEl.textContent = subLabel;
    titleLine.appendChild(subEl);
  }
  content.appendChild(titleLine);

  if (stageTitle) {
    const stageEl = document.createElement("div");
    stageEl.className = "diary-stage";
    stageEl.textContent = stageTitle;
    content.appendChild(stageEl);
  }

  if (metaText) {
    const metaEl = document.createElement("div");
    metaEl.className = "diary-meta";
    metaEl.textContent = metaText;
    content.appendChild(metaEl);
  }

  if (normCat === "gym" && Array.isArray(entry.details?.exercises) && entry.details.exercises.length > 0) {
    const exList = document.createElement("div");
    exList.className = "diary-gym-list";
    for (const ex of entry.details.exercises) {
      const exItem = document.createElement("div");
      exItem.className = "diary-gym-item";
      const nameSpan = document.createElement("span");
      nameSpan.className = "diary-gym-name";
      nameSpan.textContent = ex.name;
      exItem.appendChild(nameSpan);

      const setsSpan = document.createElement("span");
      setsSpan.className = "diary-gym-sets";
      if (Array.isArray(ex.sets) && ex.sets.length > 0) {
        setsSpan.textContent = ex.sets
          .map((s) => {
            const parts = [];
            if (hasVal(s.reps)) parts.push(`${s.reps}×`);
            if (hasVal(s.weight_kg)) parts.push(`${s.weight_kg}kg`);
            const base = parts.join("") || "1 set";
            return s.is_max ? `${base} (Max)` : base;
          })
          .join(", ");
      } else {
        const parts = [];
        if (hasVal(ex.sets)) parts.push(`${ex.sets}×`);
        if (hasVal(ex.reps)) parts.push(`${ex.reps}`);
        if (hasVal(ex.weight_kg)) parts.push(`@ ${ex.weight_kg}kg`);
        setsSpan.textContent = parts.join(" ") + (ex.is_max ? " (Max)" : "");
      }
      exItem.appendChild(setsSpan);
      exList.appendChild(exItem);
    }
    content.appendChild(exList);
  }

  if (entry.note && entry.note.trim()) {
    const noteEl = document.createElement("div");
    noteEl.className = "diary-note";
    noteEl.textContent = entry.note;
    content.appendChild(noteEl);
  }

  left.appendChild(content);

  const right = document.createElement("div");
  right.className = "diary-right";

  const formattedRating = formatRating(ratingValue);
  if (formattedRating) {
    const badge = document.createElement("span");
    badge.className = "rating-badge";
    badge.textContent = `★ ${formattedRating}`;
    right.appendChild(badge);
  }

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "trash-btn edit-icon-btn";
  editBtn.setAttribute("aria-label", "Edit log");
  editBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 20h9"></path>
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path>
    </svg>`;
  editBtn.addEventListener("click", () => startEditEntry(entry));
  right.appendChild(editBtn);

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "trash-btn";
  delBtn.setAttribute("aria-label", "Delete log");
  delBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
      <path d="M10 11v6M14 11v6"></path>
    </svg>`;
  delBtn.addEventListener("click", () => deleteEntry(entry.id));
  right.appendChild(delBtn);

  row.appendChild(left);
  row.appendChild(right);
  return row;
}

function createTripBanner(trip) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "cal-trip-banner";

  const left = document.createElement("div");
  left.className = "diary-content";

  const kicker = document.createElement("div");
  kicker.className = "cal-trip-kicker";
  const rangeStr = trip.start_date === trip.end_date
    ? formatShortDate(trip.start_date)
    : `${formatShortDate(trip.start_date)} – ${formatShortDate(trip.end_date)}`;
  kicker.textContent = `Trip · ${rangeStr}`;
  left.appendChild(kicker);

  const title = document.createElement("div");
  title.className = "diary-title";
  title.textContent = trip.title;
  left.appendChild(title);

  const metaBits = [];
  const countries = Array.isArray(trip.countries) ? trip.countries.filter(Boolean) : [];
  const cities = Array.isArray(trip.cities) ? trip.cities.filter(Boolean) : [];
  if (countries.length > 0) metaBits.push(countries.join(", "));
  if (cities.length > 0) metaBits.push(`${cities.length} ${cities.length === 1 ? "city" : "cities"}`);
  if (metaBits.length > 0) {
    const meta = document.createElement("div");
    meta.className = "diary-meta";
    meta.textContent = metaBits.join(" · ");
    left.appendChild(meta);
  }

  const days = getTripDays(trip);
  const badge = document.createElement("span");
  badge.className = "trip-badge";
  badge.textContent = `${days}d`;

  btn.appendChild(left);
  btn.appendChild(badge);
  btn.addEventListener("click", () => {
    switchTab("library");
    library.openTripDetail(trip.id);
  });
  return btn;
}

// --- Calendar tab: Days view ---
function getFilteredEntries() {
  if (state.calFilter === "all") return state.entries;
  return state.entries.filter((e) => normalizeCategoryKey(e.category) === state.calFilter);
}

function getTripsForDate(dateKey) {
  if (state.calFilter !== "all" && state.calFilter !== "travel") return [];
  return (state.trips || []).filter((t) => t.start_date <= dateKey && t.end_date >= dateKey);
}

function getTripsForRange(startKey, endKey) {
  return (state.trips || []).filter((t) => t.start_date <= endKey && t.end_date >= startKey);
}

function renderCalendarFilters() {
  calendarFiltersEl.innerHTML = "";

  const allChip = document.createElement("button");
  allChip.type = "button";
  allChip.className = "chip" + (state.calFilter === "all" ? " active" : "");
  allChip.textContent = "All";
  allChip.addEventListener("click", () => {
    state.calFilter = "all";
    renderCalendarFilters();
    renderCalendar();
    renderDayEntries();
  });
  calendarFiltersEl.appendChild(allChip);

  for (const [key, cfg] of Object.entries(CATEGORIES)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip" + (state.calFilter === key ? " active" : "");

    const dot = document.createElement("span");
    dot.className = "chip-dot";
    dot.style.backgroundColor = cfg.color;

    const text = document.createElement("span");
    text.textContent = cfg.label;

    btn.appendChild(dot);
    btn.appendChild(text);
    btn.addEventListener("click", () => {
      state.calFilter = key;
      renderCalendarFilters();
      renderCalendar();
      renderDayEntries();
    });
    calendarFiltersEl.appendChild(btn);
  }
}

function renderCalendar() {
  const year = state.currentMonth.getFullYear();
  const monthIndex = state.currentMonth.getMonth();
  const todayKey = getTodayLocal();

  monthLabel.textContent = state.currentMonth.toLocaleString("en-US", {
    month: "long",
    year: "numeric",
  });

  const dotsByDate = {};
  for (const entry of getFilteredEntries()) {
    const normCat = normalizeCategoryKey(entry.category);
    if (!dotsByDate[entry.entry_date]) dotsByDate[entry.entry_date] = new Set();
    dotsByDate[entry.entry_date].add(normCat);
  }

  const firstDayOffset = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const monthStart = formatDateKey(year, monthIndex, 1);
  const monthEnd = formatDateKey(year, monthIndex, daysInMonth);

  const tripsByDate = {};
  let maxLanes = 0;

  if (state.calFilter === "all" || state.calFilter === "travel") {
    const monthTrips = getTripsForRange(monthStart, monthEnd).sort(
      (a, b) => a.start_date.localeCompare(b.start_date) || b.end_date.localeCompare(a.end_date)
    );
    const laneEndDates = [];
    for (const trip of monthTrips) {
      let lane = laneEndDates.findIndex((endDate) => endDate < trip.start_date);
      if (lane === -1) lane = laneEndDates.length;
      laneEndDates[lane] = trip.end_date;

      if (lane < 2) {
        maxLanes = Math.max(maxLanes, lane + 1);
        const from = trip.start_date > monthStart ? trip.start_date : monthStart;
        const to = trip.end_date < monthEnd ? trip.end_date : monthEnd;
        const startDay = Number(from.slice(8));
        const endDay = Number(to.slice(8));
        for (let d = startDay; d <= endDay; d++) {
          const dKey = formatDateKey(year, monthIndex, d);
          if (!tripsByDate[dKey]) tripsByDate[dKey] = [];
          tripsByDate[dKey][lane] = trip;
        }
      }
    }
  }

  calendarGrid.innerHTML = "";

  for (let i = 0; i < firstDayOffset; i++) {
    const empty = document.createElement("div");
    empty.className = "cal-day empty";
    calendarGrid.appendChild(empty);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = formatDateKey(year, monthIndex, day);
    const colIndex = (firstDayOffset + day - 1) % 7;

    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "cal-day";
    if (dateKey === todayKey) cell.classList.add("today");
    if (dateKey === state.selectedDate) cell.classList.add("selected");

    const num = document.createElement("span");
    num.textContent = String(day);
    cell.appendChild(num);

    if (maxLanes > 0) {
      const tripSlot = document.createElement("div");
      tripSlot.className = "cal-trip-slot" + (maxLanes >= 2 ? " two-lanes" : "");
      for (let lane = 0; lane < maxLanes; lane++) {
        const trip = tripsByDate[dateKey]?.[lane];
        const seg = document.createElement("span");
        seg.className = "cal-trip-seg";
        if (!trip) {
          seg.classList.add("spacer");
        } else {
          if (lane === 1) seg.classList.add("lane-alt");
          if (dateKey === trip.start_date) seg.classList.add("start");
          if (dateKey === trip.end_date) seg.classList.add("end");
          if (colIndex === 0) seg.classList.add("row-start");
          if (colIndex === 6) seg.classList.add("row-end");
        }
        tripSlot.appendChild(seg);
      }
      cell.appendChild(tripSlot);
    }

    const dotsWrap = document.createElement("div");
    dotsWrap.className = "cal-dots";
    if (dotsByDate[dateKey]) {
      const catList = Array.from(dotsByDate[dateKey]).sort((a, b) => {
        if (a === "achievement") return -1;
        if (b === "achievement") return 1;
        return 0;
      });
      for (const catKey of catList.slice(0, 4)) {
        const dot = document.createElement("span");
        dot.className = "cal-dot";
        dot.style.backgroundColor = getCategoryConfig(catKey).color;
        dotsWrap.appendChild(dot);
      }
    }
    cell.appendChild(dotsWrap);

    cell.addEventListener("click", () => {
      state.selectedDate = dateKey;
      state.selectedWeekKey = getISOWeekInfo(dateKey).key;
      renderCalendar();
      renderDayEntries();
    });

    calendarGrid.appendChild(cell);
  }
}

function renderDayEntries() {
  selectedDateLabel.textContent = formatLongDate(state.selectedDate);
  dayEntriesList.innerHTML = "";

  const dayEntries = getFilteredEntries().filter((e) => e.entry_date === state.selectedDate);
  const dayTrips = getTripsForDate(state.selectedDate);

  if (dayEntries.length === 0 && dayTrips.length === 0) {
    const empty = document.createElement("p");
    empty.className = "diary-empty";
    empty.textContent = state.calFilter === "all" ? "No logs for this day." : "No matching logs for this day.";
    dayEntriesList.appendChild(empty);
    return;
  }

  const achievements = dayEntries.filter((e) => normalizeCategoryKey(e.category) === "achievement");
  const regularEntries = dayEntries.filter((e) => normalizeCategoryKey(e.category) !== "achievement");

  for (const entry of achievements) {
    dayEntriesList.appendChild(createDiaryRow(entry));
  }
  for (const trip of dayTrips) {
    dayEntriesList.appendChild(createTripBanner(trip));
  }
  for (const entry of regularEntries) {
    dayEntriesList.appendChild(createDiaryRow(entry));
  }
}

// --- Calendar tab: Collapsed Weeks view ---
function getMonthWeeks(year, monthIndex) {
  const firstKey = formatDateKey(year, monthIndex, 1);
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  const lastKey = formatDateKey(year, monthIndex, lastDay);

  const weeks = [];
  let cursor = getISOWeekInfo(firstKey).weekStart;

  while (cursor <= lastKey) {
    const info = getISOWeekInfo(cursor);
    const [y, m, d] = info.weekStart.split("-").map(Number);
    const days = [];

    for (let i = 0; i < 7; i++) {
      const dt = new Date(Date.UTC(y, m - 1, d + i));
      days.push({
        key: dt.toISOString().slice(0, 10),
        dayNum: dt.getUTCDate(),
        inMonth: dt.getUTCFullYear() === year && dt.getUTCMonth() === monthIndex,
      });
    }

    weeks.push({ ...info, days });
    const next = new Date(Date.UTC(y, m - 1, d + 7));
    cursor = next.toISOString().slice(0, 10);
  }

  return weeks;
}

function summarizeWeekEntries(entries, catKey = null) {
  const countLabel = `${entries.length} ${entries.length === 1 ? "log" : "logs"}`;
  const parts = [countLabel];

  if (catKey === "travel") {
    const materialsMap = new Map(state.materials.map((m) => [m.id, m]));
    const spent = entries.reduce((s, e) => s + getMuseumEntryPrice(e, materialsMap), 0);
    if (spent > 0) parts.push(formatPLN(spent));
  }

  const totalMin = entries.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
  const totalPages = entries.reduce((s, e) => s + (Number(e.details?.pages) || 0), 0);
  const totalKm = entries.reduce((s, e) => s + (Number(e.details?.distance_km) || 0), 0);

  if (totalPages > 0) parts.push(`${Math.round(totalPages)} pages`);
  if (totalKm > 0) parts.push(`${totalKm.toFixed(1)} km`);
  if (totalMin > 0) parts.push(`${Math.round(totalMin)} min`);

  const ratings = entries
    .filter((e) => normalizeCategoryKey(e.category) !== "achievement")
    .map((e) => e.rating ?? e.details?.rating)
    .filter((r) => r !== null && r !== undefined && r !== "")
    .map(Number);
  if (ratings.length > 0) {
    const avg = ratings.reduce((s, v) => s + v, 0) / ratings.length;
    parts.push(`★ ${avg.toFixed(1)}`);
  }

  return parts.join(" · ");
}

function syncSelectedWeekToMonth() {
  const weeks = getMonthWeeks(state.currentMonth.getFullYear(), state.currentMonth.getMonth());
  if (!weeks.some((w) => w.key === state.selectedWeekKey)) {
    const todayWeekKey = getISOWeekInfo(getTodayLocal()).key;
    state.selectedWeekKey = weeks.some((w) => w.key === todayWeekKey) ? todayWeekKey : weeks[0].key;
    state.selectedWeekCategory = null;
  }
}

function renderWeeks() {
  const year = state.currentMonth.getFullYear();
  const monthIndex = state.currentMonth.getMonth();
  const todayKey = getTodayLocal();
  const todayWeekKey = getISOWeekInfo(todayKey).key;
  const monthWeeks = getMonthWeeks(year, monthIndex);

  if (!monthWeeks.some((w) => w.key === state.selectedWeekKey)) {
    state.selectedWeekKey = monthWeeks.some((w) => w.key === todayWeekKey)
      ? todayWeekKey
      : monthWeeks[0].key;
    state.selectedWeekCategory = null;
  }

  const entriesByDate = new Map();
  for (const entry of state.entries) {
    if (!entriesByDate.has(entry.entry_date)) entriesByDate.set(entry.entry_date, []);
    entriesByDate.get(entry.entry_date).push(entry);
  }

  weeksPickerEl.innerHTML = "";
  for (const week of monthWeeks) {
    const weekEntries = [];
    for (const d of week.days) {
      if (entriesByDate.has(d.key)) weekEntries.push(...entriesByDate.get(d.key));
    }
    const weekTrips = getTripsForRange(week.weekStart, week.weekEnd);

    const row = document.createElement("button");
    row.type = "button";
    row.className = "week-row";
    if (week.key === todayWeekKey) row.classList.add("current");
    if (week.key === state.selectedWeekKey) row.classList.add("selected");
    if (weekEntries.length > 0 || weekTrips.length > 0) row.classList.add("has-logs");

    const badge = document.createElement("span");
    badge.className = "week-badge";
    badge.textContent = `W${week.isoWeek}`;

    const center = document.createElement("div");
    center.className = "week-row-center";

    const rangeEl = document.createElement("span");
    rangeEl.className = "week-range-label";
    rangeEl.textContent = `${formatShortDate(week.weekStart)} – ${formatShortDate(week.weekEnd)}`;
    center.appendChild(rangeEl);

    const miniDays = document.createElement("div");
    miniDays.className = "week-mini-days";
    for (const d of week.days) {
      const mini = document.createElement("span");
      mini.className = "week-mini-day";
      if (!d.inMonth) mini.classList.add("outside");
      if (d.key === todayKey) mini.classList.add("is-today");
      const hasTripHere = weekTrips.some((t) => t.start_date <= d.key && t.end_date >= d.key);
      if (entriesByDate.has(d.key) || hasTripHere) mini.classList.add("has-entry");

      const num = document.createElement("span");
      num.textContent = String(d.dayNum);
      const dot = document.createElement("span");
      dot.className = "week-mini-dot";

      mini.appendChild(num);
      mini.appendChild(dot);
      miniDays.appendChild(mini);
    }
    center.appendChild(miniDays);

    const right = document.createElement("div");
    right.className = "week-row-right";

    const countEl = document.createElement("span");
    countEl.className = "week-count";
    countEl.textContent = weekEntries.length === 0
      ? (weekTrips.length > 0 ? `${weekTrips.length} ${weekTrips.length === 1 ? "trip" : "trips"}` : "0")
      : `${weekEntries.length} ${weekEntries.length === 1 ? "log" : "logs"}`;
    right.appendChild(countEl);

    const qBadge = getQuotaWeekBadge(week, state);
    if (qBadge) {
      const qPill = document.createElement("span");
      qPill.className = "week-quota-pill";
      if (qBadge.passed === qBadge.total) {
        qPill.classList.add("all-passed");
        qPill.textContent = `${qBadge.passed}/${qBadge.total} ✓`;
      } else if (qBadge.missed > 0) {
        qPill.classList.add("has-missed");
        qPill.textContent = `${qBadge.passed}/${qBadge.total} goals`;
      } else {
        qPill.classList.add("in-progress");
        qPill.textContent = `${qBadge.passed}/${qBadge.total} goals`;
      }
      right.appendChild(qPill);
    }

    const catSet = new Set(weekEntries.map((e) => normalizeCategoryKey(e.category)));
    if (weekTrips.length > 0) catSet.add("travel");
    const uniqueCats = Array.from(catSet).slice(0, 5);
    if (uniqueCats.length > 0) {
      const dots = document.createElement("div");
      dots.className = "week-dots";
      for (const catKey of uniqueCats) {
        const dot = document.createElement("span");
        dot.className = "chip-dot";
        dot.style.backgroundColor = getCategoryConfig(catKey).color;
        dots.appendChild(dot);
      }
      right.appendChild(dots);
    }

    row.appendChild(badge);
    row.appendChild(center);
    row.appendChild(right);
    row.addEventListener("click", () => {
      if (state.selectedWeekKey !== week.key) {
        state.selectedWeekKey = week.key;
        state.selectedWeekCategory = null;
      }
      renderWeeks();
    });

    weeksPickerEl.appendChild(row);
  }

  const selectedWeek = monthWeeks.find((w) => w.key === state.selectedWeekKey) || monthWeeks[0];
  renderWeekDetail(selectedWeek, entriesByDate);
}

function createChevronSvg() {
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
  return svg;
}

function buildWeekQuotasSection(week) {
  const result = evaluateQuotasForWeek(week, state);
  const allItems = [
    ...result.weeklyItems.map((item) => ({ ...item, isMilestone: false })),
    ...result.milestoneItems.map((item) => ({ ...item, isMilestone: true })),
  ];
  if (allItems.length === 0) return null;

  const section = document.createElement("div");
  section.className = "section-block";

  const head = document.createElement("div");
  head.className = "week-detail-header";
  const lbl = document.createElement("span");
  lbl.className = "section-label";
  lbl.style.margin = "0 0 0 4px";
  lbl.textContent = `Quotas · W${week.isoWeek}`;

  const summaryBits = [];
  if (result.passedCount > 0) summaryBits.push(`${result.passedCount} passed`);
  if (result.missedCount > 0) summaryBits.push(`${result.missedCount} missed`);
  if (result.inProgressCount > 0) summaryBits.push(`${result.inProgressCount} active`);
  if (result.upcomingCount > 0) summaryBits.push(`${result.upcomingCount} upcoming`);

  const sub = document.createElement("span");
  sub.className = "week-detail-sub";
  sub.textContent = summaryBits.length > 0
    ? summaryBits.join(" · ")
    : `${result.milestoneItems.length} milestone${result.milestoneItems.length === 1 ? "" : "s"}`;

  head.appendChild(lbl);
  head.appendChild(sub);
  section.appendChild(head);

  const card = document.createElement("div");
  card.className = "diary-group";

  for (const item of allItems) {
    const row = document.createElement("div");
    row.className = "week-quota-item";

    const top = document.createElement("div");
    top.className = "week-quota-top";

    const titleWrap = document.createElement("div");
    titleWrap.className = "week-quota-titles";
    const titleEl = document.createElement("span");
    titleEl.className = "week-quota-title";
    titleEl.textContent = item.quota.title;
    titleWrap.appendChild(titleEl);
    if (item.isMilestone) {
      const mTag = document.createElement("span");
      mTag.className = "diary-sub";
      mTag.textContent = "One-off milestone";
      titleWrap.appendChild(mTag);
    }

    const badge = document.createElement("span");
    badge.className = `quota-badge ${item.status}`;
    badge.textContent = item.status === "passed"
      ? "Passed"
      : item.status === "missed"
        ? "Missed"
        : item.status === "upcoming"
          ? "Upcoming"
          : "Active";

    top.appendChild(titleWrap);
    top.appendChild(badge);
    row.appendChild(top);

    const progRow = document.createElement("div");
    progRow.className = "quota-prog-row";
    const sumEl = document.createElement("span");
    sumEl.className = "week-quota-sub";
    sumEl.textContent = item.summaryText;
    progRow.appendChild(sumEl);

    if (item.deltaText) {
      const dEl = document.createElement("span");
      dEl.className = `quota-delta ${item.status}`;
      dEl.textContent = item.deltaText;
      progRow.appendChild(dEl);
    }
    row.appendChild(progRow);

    if (item.quota.metric !== "checklist") {
      const track = document.createElement("div");
      track.className = "progress-track";
      const fill = document.createElement("div");
      fill.className = "progress-fill";
      fill.style.width = `${item.pct}%`;
      fill.style.backgroundColor = item.status === "passed"
        ? "var(--success)"
        : item.status === "missed"
          ? "var(--danger)"
          : "var(--accent)";
      track.appendChild(fill);
      row.appendChild(track);
    }

    card.appendChild(row);
  }

  section.appendChild(card);
  return section;
}

function renderWeekDetail(week, entriesByDate) {
  weekDetailEl.innerHTML = "";
  if (!week) return;

  const weekEntries = [];
  for (const d of week.days) {
    if (entriesByDate.has(d.key)) weekEntries.push(...entriesByDate.get(d.key));
  }
  weekEntries.sort((a, b) => {
    const dateCmp = b.entry_date.localeCompare(a.entry_date);
    if (dateCmp !== 0) return dateCmp;
    const aAch = normalizeCategoryKey(a.category) === "achievement" ? 1 : 0;
    const bAch = normalizeCategoryKey(b.category) === "achievement" ? 1 : 0;
    if (aAch !== bAch) return bAch - aAch;
    return (b.created_at || "").localeCompare(a.created_at || "");
  });
  const weekTrips = getTripsForRange(week.weekStart, week.weekEnd);

  if (state.selectedWeekCategory !== null) {
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="15 18 9 12 15 6"></polyline>
      </svg>
      <span>Week ${week.isoWeek} categories</span>`;
    backBtn.addEventListener("click", () => {
      state.selectedWeekCategory = null;
      renderWeeks();
    });
    weekDetailEl.appendChild(backBtn);

    const catEntries = state.selectedWeekCategory === "all"
      ? weekEntries
      : weekEntries.filter((e) => normalizeCategoryKey(e.category) === state.selectedWeekCategory);
    const showTripsHere = state.selectedWeekCategory === "all" || state.selectedWeekCategory === "travel";

    const header = document.createElement("div");
    header.className = "week-detail-header";
    const title = document.createElement("h3");
    title.className = "week-detail-title";
    title.textContent = state.selectedWeekCategory === "all"
      ? `All logs · W${week.isoWeek}`
      : `${getCategoryConfig(state.selectedWeekCategory).label} · W${week.isoWeek}`;
    const sub = document.createElement("span");
    sub.className = "week-detail-sub";
    sub.textContent = `${catEntries.length} ${catEntries.length === 1 ? "log" : "logs"}`;
    header.appendChild(title);
    header.appendChild(sub);
    weekDetailEl.appendChild(header);

    const group = document.createElement("div");
    group.className = "diary-group";

    if (showTripsHere && weekTrips.length > 0) {
      for (const trip of weekTrips) {
        group.appendChild(createTripBanner(trip));
      }
    }

    if (catEntries.length === 0 && !(showTripsHere && weekTrips.length > 0)) {
      const empty = document.createElement("p");
      empty.className = "diary-empty";
      empty.textContent = "No logs in this category for this week.";
      group.appendChild(empty);
    } else {
      for (const entry of catEntries) {
        group.appendChild(createDiaryRow(entry, { showDate: true }));
      }
    }

    weekDetailEl.appendChild(group);
    return;
  }

  const header = document.createElement("div");
  header.className = "week-detail-header";

  const title = document.createElement("h3");
  title.className = "week-detail-title";
  title.textContent = `Week ${week.isoWeek} · ${week.isoYear}`;

  const totalMin = weekEntries.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
  const sub = document.createElement("span");
  sub.className = "week-detail-sub";
  sub.textContent = weekEntries.length === 0
    ? `${formatShortDate(week.weekStart)} – ${formatShortDate(week.weekEnd)}`
    : `${weekEntries.length} ${weekEntries.length === 1 ? "log" : "logs"}${totalMin ? ` · ${Math.round(totalMin)} min` : ""}`;

  header.appendChild(title);
  header.appendChild(sub);
  weekDetailEl.appendChild(header);

  if (weekTrips.length > 0) {
    const tripGroup = document.createElement("div");
    tripGroup.className = "diary-group";
    tripGroup.style.marginBottom = "12px";
    for (const trip of weekTrips) {
      tripGroup.appendChild(createTripBanner(trip));
    }
    weekDetailEl.appendChild(tripGroup);
  }

  const group = document.createElement("div");
  group.className = "diary-group";

  if (weekEntries.length === 0) {
    const empty = document.createElement("p");
    empty.className = "diary-empty";
    empty.textContent = `No logs recorded in Week ${week.isoWeek}.`;
    group.appendChild(empty);
    weekDetailEl.appendChild(group);
    const quotasSec = buildWeekQuotasSection(week);
    if (quotasSec) weekDetailEl.appendChild(quotasSec);
    return;
  }

  const byCat = new Map();
  for (const entry of weekEntries) {
    const key = normalizeCategoryKey(entry.category);
    if (!byCat.has(key)) byCat.set(key, []);
    byCat.get(key).push(entry);
  }

  const orderedCatKeys = Object.keys(CATEGORIES).filter((key) => byCat.has(key));
  for (const catKey of orderedCatKeys) {
    const catCfg = getCategoryConfig(catKey);
    const catEntries = byCat.get(catKey);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "week-cat-row";

    const left = document.createElement("div");
    left.className = "week-cat-left";

    const dot = document.createElement("span");
    dot.className = "week-cat-dot";
    dot.style.backgroundColor = catCfg.color;

    const info = document.createElement("div");
    info.className = "week-cat-info";

    const name = document.createElement("span");
    name.className = "week-cat-name";
    name.textContent = catCfg.label;

    const meta = document.createElement("span");
    meta.className = "week-cat-meta";
    meta.textContent = summarizeWeekEntries(catEntries, catKey);

    info.appendChild(name);
    info.appendChild(meta);
    left.appendChild(dot);
    left.appendChild(info);

    btn.appendChild(left);
    btn.appendChild(createChevronSvg());
    btn.addEventListener("click", () => {
      state.selectedWeekCategory = catKey;
      renderWeeks();
    });

    group.appendChild(btn);
  }

  if (orderedCatKeys.length > 1) {
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "week-cat-row";

    const left = document.createElement("div");
    left.className = "week-cat-left";

    const dot = document.createElement("span");
    dot.className = "week-cat-dot";
    dot.style.backgroundColor = "var(--text)";

    const info = document.createElement("div");
    info.className = "week-cat-info";

    const name = document.createElement("span");
    name.className = "week-cat-name";
    name.textContent = "All categories";

    const meta = document.createElement("span");
    meta.className = "week-cat-meta";
    meta.textContent = summarizeWeekEntries(weekEntries);

    info.appendChild(name);
    info.appendChild(meta);
    left.appendChild(dot);
    left.appendChild(info);

    allBtn.appendChild(left);
    allBtn.appendChild(createChevronSvg());
    allBtn.addEventListener("click", () => {
      state.selectedWeekCategory = "all";
      renderWeeks();
    });

    group.appendChild(allBtn);
  }

  weekDetailEl.appendChild(group);
  const quotasSec = buildWeekQuotasSection(week);
  if (quotasSec) weekDetailEl.appendChild(quotasSec);
}

async function deleteEntry(entryId) {
  if (!confirm("Delete this log?")) return;
  const { error } = await sb.from("entries").delete().eq("id", entryId);
  if (error) {
    showToast("Could not delete: " + error.message, "error");
    return;
  }
  state.entries = state.entries.filter((e) => e.id !== entryId);
  if (state.editingEntryId === entryId) {
    exitEditMode({ resetDate: true });
  }
  renderCalendar();
  renderDayEntries();
  renderWeeks();
  stats.render();
  library.refreshIfSafe();
  goals.refreshIfSafe();
  showToast("Log deleted", "success");
}

function setCalendarMode(mode) {
  state.calMode = mode;
  calModeDaysBtn.classList.toggle("active", mode === "days");
  calModeWeeksBtn.classList.toggle("active", mode === "weeks");
  calModeDaysBtn.setAttribute("aria-selected", String(mode === "days"));
  calModeWeeksBtn.setAttribute("aria-selected", String(mode === "weeks"));
  calDaysPane.classList.toggle("hidden", mode !== "days");
  calWeeksPane.classList.toggle("hidden", mode !== "weeks");
}

calModeDaysBtn.addEventListener("click", () => setCalendarMode("days"));
calModeWeeksBtn.addEventListener("click", () => setCalendarMode("weeks"));

prevMonthBtn.addEventListener("click", () => {
  state.currentMonth = new Date(state.currentMonth.getFullYear(), state.currentMonth.getMonth() - 1, 1);
  syncSelectedWeekToMonth();
  renderCalendar();
  renderWeeks();
});

nextMonthBtn.addEventListener("click", () => {
  state.currentMonth = new Date(state.currentMonth.getFullYear(), state.currentMonth.getMonth() + 1, 1);
  syncSelectedWeekToMonth();
  renderCalendar();
  renderWeeks();
});

todayBtn.addEventListener("click", () => {
  const today = getTodayLocal();
  state.selectedDate = today;
  state.selectedWeekKey = getISOWeekInfo(today).key;
  state.selectedWeekCategory = null;
  const [y, m] = today.split("-").map(Number);
  state.currentMonth = new Date(y, m - 1, 1);
  renderCalendar();
  renderDayEntries();
  renderWeeks();
});

// --- Log activity tab (+) ---
function getActiveLogConfig() {
  const catCfg = CATEGORIES[state.logCategory];
  if (catCfg.subcategories && state.logSubcategory) {
    return catCfg.subcategories[state.logSubcategory];
  }
  return catCfg;
}

function getMatchingMaterials() {
  const catCfg = CATEGORIES[state.logCategory];
  if (!catCfg?.hasMaterials) return [];
  return state.materials.filter(
    (m) => m.category === state.logCategory && m.subcategory === state.logSubcategory
  );
}

function createToggleRow({ id, title, subtitle, checked = false }) {
  const label = document.createElement("label");
  label.className = "toggle-check-row";
  label.htmlFor = id;

  const textWrap = document.createElement("div");
  textWrap.className = "toggle-check-label";
  const t = document.createElement("span");
  t.textContent = title;
  textWrap.appendChild(t);
  if (subtitle) {
    const s = document.createElement("span");
    s.className = "toggle-check-sub";
    s.textContent = subtitle;
    textWrap.appendChild(s);
  }

  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.id = id;
  cb.checked = checked;

  label.appendChild(textWrap);
  label.appendChild(cb);
  return { row: label, checkbox: cb };
}

function populateTripOptions(selectEl, dateKey) {
  const trips = [...(state.trips || [])];
  if (state.logTripId && !trips.some((t) => t.id === state.logTripId)) {
    state.logTripId = null;
  }

  selectEl.innerHTML = "";
  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent = "— No trip —";
  selectEl.appendChild(noneOpt);

  trips.sort((a, b) => {
    const aMatch = dateKey && a.start_date <= dateKey && a.end_date >= dateKey ? 1 : 0;
    const bMatch = dateKey && b.start_date <= dateKey && b.end_date >= dateKey ? 1 : 0;
    if (aMatch !== bMatch) return bMatch - aMatch;
    return (b.start_date || "").localeCompare(a.start_date || "");
  });

  for (const trip of trips) {
    const opt = document.createElement("option");
    opt.value = trip.id;
    const matches = dateKey && trip.start_date <= dateKey && trip.end_date >= dateKey;
    const range = trip.start_date === trip.end_date
      ? formatShortDate(trip.start_date)
      : `${formatShortDate(trip.start_date)}–${formatShortDate(trip.end_date)}`;
    opt.textContent = `${trip.title} (${range})${matches ? " · matches date" : ""}`;
    if (state.logTripId === trip.id) opt.selected = true;
    selectEl.appendChild(opt);
  }
}

function refreshTripSelectOptions() {
  const sel = document.getElementById("log-trip-select");
  if (!sel) return;
  populateTripOptions(sel, logDateInput.value);
}

logDateInput.addEventListener("change", () => {
  syncDateBoundsForTrip({ clamp: true, announce: true });
  refreshTripSelectOptions();
});

function renderTripSelector(parent) {
  const wrap = document.createElement("div");
  wrap.className = "field-stack";

  const top = document.createElement("div");
  top.className = "rating-header";

  const lbl = document.createElement("label");
  lbl.className = "field-label";
  lbl.htmlFor = "log-trip-select";
  lbl.textContent = "Link to trip (optional)";

  const newTripBtn = document.createElement("button");
  newTripBtn.type = "button";
  newTripBtn.className = "text-pill";
  newTripBtn.textContent = "+ New trip";
  newTripBtn.addEventListener("click", () => {
    switchTab("library");
    library.openTripForm(null);
  });

  top.appendChild(lbl);
  top.appendChild(newTripBtn);
  wrap.appendChild(top);

  if ((state.trips || []).length === 0) {
    const hint = document.createElement("span");
    hint.className = "field-hint";
    hint.textContent = "No trips yet — tap + New trip to create one.";
    wrap.appendChild(hint);
    parent.appendChild(wrap);
    return;
  }

  const select = document.createElement("select");
  select.id = "log-trip-select";
  select.className = "bare-select";
  populateTripOptions(select, logDateInput.value);
  select.addEventListener("change", () => {
    state.logTripId = select.value || null;
    syncDateBoundsForTrip({ clamp: true, announce: true });
    refreshTripSelectOptions();
  });

  wrap.appendChild(select);
  parent.appendChild(wrap);
}

function renderLogCategoryPills() {
  logCategoryPills.innerHTML = "";

  for (const [key, cfg] of Object.entries(CATEGORIES)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip" + (state.logCategory === key ? " active" : "");

    const dot = document.createElement("span");
    dot.className = "chip-dot";
    dot.style.backgroundColor = cfg.color;

    const text = document.createElement("span");
    text.textContent = cfg.label;

    btn.appendChild(dot);
    btn.appendChild(text);
    btn.addEventListener("click", () => {
      state.logCategory = key;
      const subKeys = cfg.subcategories ? Object.keys(cfg.subcategories) : [];
      state.logSubcategory = subKeys.length > 0 ? subKeys[0] : null;
      state.logMaterialId = null;
      state.logSeasonId = null;
      state.logEpisodeIds = [];
      state.logStageId = null;
      state.logTripId = null;
      currentGymExercises = [];
      renderLogCategoryPills();
      renderLogSubcategoryPills();
      renderLogDynamicFields();
    });
    logCategoryPills.appendChild(btn);
  }
}

function renderLogSubcategoryPills() {
  const catCfg = CATEGORIES[state.logCategory];
  const subKeys = catCfg.subcategories ? Object.keys(catCfg.subcategories) : [];

  if (subKeys.length <= 1) {
    logSubcategoryWrap.classList.add("hidden");
    logSubcategoryPills.innerHTML = "";
    return;
  }

  logSubcategoryWrap.classList.remove("hidden");
  logSubcategoryPills.innerHTML = "";

  for (const subKey of subKeys) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip" + (state.logSubcategory === subKey ? " active" : "");
    btn.textContent = catCfg.subcategories[subKey].label;
    btn.addEventListener("click", () => {
      state.logSubcategory = subKey;
      state.logMaterialId = null;
      state.logSeasonId = null;
      state.logEpisodeIds = [];
      state.logStageId = null;
      state.logTripId = null;
      renderLogSubcategoryPills();
      renderLogDynamicFields();
    });
    logSubcategoryPills.appendChild(btn);
  }
}

function appendFieldInput(parent, field, { defaultValue = "", idPrefix = "log-field", onChipToggle = null } = {}) {
  const wrap = document.createElement("div");
  wrap.className = "field-stack";

  const label = document.createElement("label");
  label.className = "field-label";
  label.textContent = field.label;
  wrap.appendChild(label);

  if (field.type === "chips") {
    const chipsDiv = document.createElement("div");
    chipsDiv.className = "wrap-chips";
    chipsDiv.dataset.key = field.key;

    for (const optText of field.options) {
      const chipBtn = document.createElement("button");
      chipBtn.type = "button";
      chipBtn.className = "chip";
      chipBtn.textContent = optText;
      chipBtn.dataset.value = optText;
      chipBtn.addEventListener("click", () => {
        chipBtn.classList.toggle("active");
        if (onChipToggle) onChipToggle();
      });
      chipsDiv.appendChild(chipBtn);
    }
    wrap.appendChild(chipsDiv);
    parent.appendChild(wrap);
    return null;
  }

  const input = document.createElement("input");
  input.type = field.type;
  input.className = "bare-input";
  input.id = `${idPrefix}-${field.key}`;
  input.dataset.key = field.key;
  label.htmlFor = input.id;
  if (field.required) input.required = true;
  if (field.min !== undefined) input.min = field.min;
  if (field.max !== undefined) input.max = field.max;
  if (field.step !== undefined) input.step = field.step;
  if (field.placeholder) input.placeholder = field.placeholder;
  if (defaultValue !== "") input.value = String(defaultValue);

  wrap.appendChild(input);
  parent.appendChild(wrap);
  return input;
}

function renderSourceSelect(parent, sources) {
  if (!sources || sources.length === 0) return;
  const wrap = document.createElement("div");
  wrap.className = "field-stack";
  const label = document.createElement("label");
  label.className = "field-label";
  label.htmlFor = "log-source";
  label.textContent = "Source";
  const select = document.createElement("select");
  select.id = "log-source";
  select.className = "bare-select";

  const emptyOpt = document.createElement("option");
  emptyOpt.value = "";
  emptyOpt.textContent = "Not specified";
  select.appendChild(emptyOpt);

  for (const s of sources) {
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = s;
    select.appendChild(opt);
  }
  wrap.appendChild(label);
  wrap.appendChild(select);
  parent.appendChild(wrap);
}

function subLabelForFinish(sub) {
  return sub === "audiobook" ? "Finish audiobook" : "Finish book";
}

function getSelectedMuscleGroups() {
  const chipsDiv = logDynamicFields.querySelector('.wrap-chips[data-key="muscles"]');
  if (!chipsDiv) return [];
  return Array.from(chipsDiv.querySelectorAll(".chip.active"), (c) => c.dataset.value);
}

function findExerciseGroup(name) {
  for (const [grp, names] of Object.entries(GYM_EXERCISES)) {
    if (names.includes(name)) return grp;
  }
  return "";
}

function normalizeGymExercises(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((ex) => {
    const group = ex.group || findExerciseGroup(ex.name);
    if (Array.isArray(ex.sets)) {
      return {
        group,
        name: ex.name,
        sets: ex.sets.map((s) => ({
          reps: s.reps ?? null,
          weight_kg: s.weight_kg ?? null,
          is_max: Boolean(s.is_max),
        })),
      };
    }
    // Backward compatibility with flat exercise format
    const count = Math.max(1, Number(ex.sets) || 1);
    const sets = [];
    for (let i = 0; i < count; i++) {
      sets.push({
        reps: ex.reps ?? null,
        weight_kg: ex.weight_kg ?? null,
        is_max: Boolean(ex.is_max) && i === count - 1,
      });
    }
    return { group, name: ex.name, sets };
  });
}

function renderGymExercisesEditor(parent, initialList = []) {
  currentGymExercises = normalizeGymExercises(initialList);

  const wrap = document.createElement("div");
  wrap.className = "field-stack";

  const head = document.createElement("div");
  head.className = "rating-header";
  const lbl = document.createElement("span");
  lbl.className = "field-label";
  lbl.textContent = "Exercises (optional)";
  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "text-pill";
  addBtn.textContent = "+ Add exercise";
  head.appendChild(lbl);
  head.appendChild(addBtn);
  wrap.appendChild(head);

  const listEl = document.createElement("div");
  listEl.className = "gym-ex-list";
  wrap.appendChild(listEl);

  const renderRows = () => {
    const activeGroups = getSelectedMuscleGroups();
    const hasGroups = activeGroups.length > 0;
    addBtn.disabled = !hasGroups;
    addBtn.classList.toggle("hidden", !hasGroups);

    listEl.innerHTML = "";
    if (!hasGroups && currentGymExercises.length === 0) {
      const hint = document.createElement("span");
      hint.className = "field-hint";
      hint.textContent = "Select muscle groups above to add exercises for those muscles.";
      listEl.appendChild(hint);
      return;
    }

    if (currentGymExercises.length === 0) {
      const hint = document.createElement("span");
      hint.className = "field-hint";
      hint.textContent = `Tap + Add exercise to log sets, reps, weight & Maxes (${activeGroups.join(", ")}).`;
      listEl.appendChild(hint);
      return;
    }

    currentGymExercises.forEach((ex, exIdx) => {
      const row = document.createElement("div");
      row.className = "gym-ex-row";

      const top = document.createElement("div");
      top.className = "gym-ex-top";

      const sel = document.createElement("select");
      sel.className = "bare-select compact-select";

      const groupsToShow = activeGroups.length > 0 ? [...activeGroups] : Object.keys(GYM_EXERCISES);
      if (ex.group && !groupsToShow.includes(ex.group) && GYM_EXERCISES[ex.group]) {
        groupsToShow.unshift(ex.group);
      }

      for (const grp of groupsToShow) {
        const names = GYM_EXERCISES[grp] || [];
        const og = document.createElement("optgroup");
        og.label = grp;
        for (const n of names) {
          const o = document.createElement("option");
          o.value = n;
          o.textContent = n;
          if (ex.name === n) o.selected = true;
          og.appendChild(o);
        }
        sel.appendChild(og);
      }

      sel.addEventListener("change", () => {
        ex.name = sel.value;
        ex.group = findExerciseGroup(ex.name);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "trash-btn";
      delBtn.setAttribute("aria-label", "Remove exercise");
      delBtn.textContent = "×";
      delBtn.addEventListener("click", () => {
        currentGymExercises.splice(exIdx, 1);
        renderRows();
      });

      top.appendChild(sel);
      top.appendChild(delBtn);
      row.appendChild(top);

      // Per-set list
      const setsList = document.createElement("div");
      setsList.className = "gym-sets-list";

      if (!Array.isArray(ex.sets) || ex.sets.length === 0) {
        ex.sets = [{ reps: 10, weight_kg: null, is_max: false }];
      }

      ex.sets.forEach((setObj, setIdx) => {
        const sRow = document.createElement("div");
        sRow.className = "gym-set-row";

        const badge = document.createElement("span");
        badge.className = "gym-set-num";
        badge.textContent = `#${setIdx + 1}`;
        sRow.appendChild(badge);

        const repsIn = document.createElement("input");
        repsIn.type = "number";
        repsIn.className = "bare-input compact-input";
        repsIn.placeholder = "Reps";
        repsIn.min = "1";
        repsIn.step = "1";
        repsIn.inputMode = "numeric";
        repsIn.value = setObj.reps !== null && setObj.reps !== undefined ? String(setObj.reps) : "";
        repsIn.addEventListener("input", () => {
          setObj.reps = repsIn.value === "" ? null : Number(repsIn.value);
        });
        sRow.appendChild(repsIn);

        const kgIn = document.createElement("input");
        kgIn.type = "number";
        kgIn.className = "bare-input compact-input";
        kgIn.placeholder = "kg";
        kgIn.min = "0";
        kgIn.step = "0.5";
        kgIn.inputMode = "decimal";
        kgIn.value = setObj.weight_kg !== null && setObj.weight_kg !== undefined ? String(setObj.weight_kg) : "";
        kgIn.addEventListener("input", () => {
          setObj.weight_kg = kgIn.value === "" ? null : Number(kgIn.value);
        });
        sRow.appendChild(kgIn);

        const maxLbl = document.createElement("label");
        maxLbl.className = "gym-max-toggle" + (setObj.is_max ? " active" : "");
        const maxCb = document.createElement("input");
        maxCb.type = "checkbox";
        maxCb.checked = Boolean(setObj.is_max);
        maxCb.addEventListener("change", () => {
          setObj.is_max = maxCb.checked;
          maxLbl.classList.toggle("active", setObj.is_max);
        });
        maxLbl.appendChild(maxCb);
        maxLbl.appendChild(document.createTextNode("Max"));
        sRow.appendChild(maxLbl);

        const rmSetBtn = document.createElement("button");
        rmSetBtn.type = "button";
        rmSetBtn.className = "gym-set-del";
        rmSetBtn.setAttribute("aria-label", "Remove set");
        rmSetBtn.textContent = "×";
        rmSetBtn.disabled = ex.sets.length <= 1;
        rmSetBtn.addEventListener("click", () => {
          if (ex.sets.length <= 1) return;
          ex.sets.splice(setIdx, 1);
          renderRows();
        });
        sRow.appendChild(rmSetBtn);

        setsList.appendChild(sRow);
      });

      row.appendChild(setsList);

      const addSetBtn = document.createElement("button");
      addSetBtn.type = "button";
      addSetBtn.className = "gym-add-set-btn";
      addSetBtn.textContent = "+ Add set";
      addSetBtn.addEventListener("click", () => {
        const last = ex.sets[ex.sets.length - 1] || { reps: 10, weight_kg: null };
        ex.sets.push({
          reps: last.reps ?? 10,
          weight_kg: last.weight_kg ?? null,
          is_max: false,
        });
        renderRows();
      });
      row.appendChild(addSetBtn);

      listEl.appendChild(row);
    });
  };

  addBtn.addEventListener("click", () => {
    const activeGroups = getSelectedMuscleGroups();
    if (activeGroups.length === 0) return;
    const grp = activeGroups[0];
    const firstEx = (GYM_EXERCISES[grp] || [])[0];
    if (!firstEx) return;
    currentGymExercises.push({
      group: grp,
      name: firstEx,
      sets: [{ reps: 10, weight_kg: null, is_max: false }],
    });
    renderRows();
  });

  refreshGymExercisesUI = renderRows;
  renderRows();
  parent.appendChild(wrap);
}

function renderDynamicFieldsInner() {
  refreshGymExercisesUI = null;
  const catCfg = CATEGORIES[state.logCategory];
  const cfg = getActiveLogConfig();
  const sources = cfg.sources || [];

  // 1. Non-material categories
  if (!catCfg.hasMaterials) {
    for (const field of cfg.fields || []) {
      const isGymMuscles = state.logCategory === "gym" && field.key === "muscles";
      appendFieldInput(logDynamicFields, field, {
        onChipToggle: isGymMuscles ? () => refreshGymExercisesUI?.() : null,
      });
      if (isGymMuscles) {
        renderGymExercisesEditor(logDynamicFields, state.editingOriginalEntry?.details?.exercises || []);
      }
    }
    if (state.logCategory === "hiking") {
      renderTripSelector(logDynamicFields);
    }
    return;
  }

  // 2. Travel -> Trip quick-switch banner
  if (state.logCategory === "travel") {
    const tripBanner = document.createElement("div");
    tripBanner.className = "trip-action-banner";
    const info = document.createElement("span");
    info.className = "trip-action-text";
    info.textContent = "Adding a multi-day trip (dates, countries, cities, expenses)?";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini-action-btn primary";
    btn.textContent = "+ New trip";
    btn.addEventListener("click", () => {
      switchTab("library");
      library.openTripForm(null);
    });
    tripBanner.appendChild(info);
    tripBanner.appendChild(btn);
    logDynamicFields.appendChild(tripBanner);
  }

  // 3. Material picker
  const matching = getMatchingMaterials();
  const pickerWrap = document.createElement("div");
  pickerWrap.className = "field-stack";

  const pickerTop = document.createElement("div");
  pickerTop.className = "rating-header";
  const pickerLabel = document.createElement("label");
  pickerLabel.className = "field-label";
  pickerLabel.htmlFor = "log-material-select";
  pickerLabel.textContent = `From Library (${getSubcategoryLabel(state.logCategory, state.logSubcategory)})`;
  const quickAddLink = document.createElement("button");
  quickAddLink.type = "button";
  quickAddLink.className = "text-pill";
  quickAddLink.textContent = "+ New in Library";
  quickAddLink.addEventListener("click", () => {
    switchTab("library");
    library.openCreateForm();
  });
  pickerTop.appendChild(pickerLabel);
  pickerTop.appendChild(quickAddLink);

  const matSelect = document.createElement("select");
  matSelect.id = "log-material-select";
  matSelect.className = "bare-select";

  const manualOpt = document.createElement("option");
  manualOpt.value = "";
  manualOpt.textContent = matching.length > 0 ? "— Manual entry (not in Library) —" : "— Nothing in Library yet (manual) —";
  matSelect.appendChild(manualOpt);

  const statusOrder = ["active", "planned", "completed", "dropped"];
  for (const st of statusOrder) {
    const groupItems = matching.filter((m) => m.status === st);
    if (groupItems.length === 0) continue;
    const og = document.createElement("optgroup");
    og.label = st.charAt(0).toUpperCase() + st.slice(1);
    for (const m of groupItems) {
      const opt = document.createElement("option");
      opt.value = m.id;
      if (m.subcategory === "museum") {
        const loc = [m.meta?.city, m.meta?.country].filter(Boolean).join(", ");
        opt.textContent = loc ? `${m.title} — ${loc}` : m.title;
      } else {
        opt.textContent = m.creator ? `${m.title} — ${m.creator}` : m.title;
      }
      if (state.logMaterialId === m.id) opt.selected = true;
      og.appendChild(opt);
    }
    matSelect.appendChild(og);
  }

  const selectedMat = matching.find((m) => m.id === state.logMaterialId) || null;
  if (!selectedMat) {
    state.logMaterialId = null;
    state.logSeasonId = null;
    state.logEpisodeIds = [];
    state.logStageId = null;
  }

  matSelect.addEventListener("change", () => {
    state.logMaterialId = matSelect.value || null;
    state.logSeasonId = null;
    state.logEpisodeIds = [];
    state.logStageId = null;
    renderLogDynamicFields();
  });

  pickerWrap.appendChild(pickerTop);
  pickerWrap.appendChild(matSelect);
  logDynamicFields.appendChild(pickerWrap);

  if (!selectedMat) {
    if (state.logCategory === "travel") {
      renderTripSelector(logDynamicFields);
    }
    if (state.logCategory !== "books") {
      renderSourceSelect(logDynamicFields, sources);
    }
    for (const field of cfg.fields || []) {
      appendFieldInput(logDynamicFields, field);
    }
    if (state.logCategory === "books") {
      const { row, checkbox } = createToggleRow({
        id: "log-finish-material",
        title: subLabelForFinish(state.logSubcategory),
        subtitle: "Check to unlock rating (1–10)",
      });
      checkbox.addEventListener("change", () => syncRatingVisibility());
      logDynamicFields.appendChild(row);
    }
    return;
  }

  const matStats = computeMaterialProgress(selectedMat, state);
  const sub = state.logSubcategory;

  if (sub === "museum") {
    const addr = [selectedMat.meta?.street, selectedMat.meta?.city, selectedMat.meta?.country]
      .filter((x) => x && String(x).trim())
      .join(", ");
    const basePrice = selectedMat.meta?.ticket_price_pln !== undefined && selectedMat.meta?.ticket_price_pln !== null
      ? Number(selectedMat.meta.ticket_price_pln)
      : 0;
    const hintBits = [];
    if (addr) hintBits.push(addr);
    hintBits.push(basePrice > 0 ? `Default ticket: ${formatPLN(basePrice)}` : "Free entry");
    if (matStats.logs.length > 0) hintBits.push(`Visited ${matStats.logs.length}×`);

    const hint = document.createElement("div");
    hint.className = "mat-hint-box";
    hint.textContent = hintBits.join(" · ");
    logDynamicFields.appendChild(hint);

    renderTripSelector(logDynamicFields);

    const defaultPrice = !state.editingEntryId
      && selectedMat.meta?.ticket_price_pln !== undefined
      && selectedMat.meta?.ticket_price_pln !== null
      ? selectedMat.meta.ticket_price_pln
      : "";

    appendFieldInput(
      logDynamicFields,
      {
        key: "ticket_price_pln",
        label: "Ticket paid (PLN, optional — auto-added to trip)",
        type: "number",
        min: 0,
        step: 0.01,
        placeholder: basePrice > 0 ? `Default ${basePrice} PLN` : "0 or blank = Free",
      },
      { defaultValue: defaultPrice }
    );

    appendFieldInput(logDynamicFields, {
      key: "duration_min",
      label: "Duration (min, optional)",
      type: "number",
      min: 1,
      placeholder: "90",
    });

    const { row } = createToggleRow({
      id: "log-finish-material",
      title: "Mark museum as visited",
      subtitle: selectedMat.status === "completed" ? "Already marked visited (keeps original date)" : "Sets status to Completed",
      checked: !state.editingEntryId,
    });
    logDynamicFields.appendChild(row);
    return;
  }

  if (sub === "book") {
    const otherLogs = state.entries.filter(
      (e) => e.material_id === selectedMat.id && e.id !== state.editingEntryId
    );
    const pagesReadOther = otherLogs.reduce((sum, e) => sum + (Number(e.details?.pages) || 0), 0);
    const minOther = otherLogs.reduce((sum, e) => sum + (Number(e.details?.duration_min) || 0), 0);
    const remaining = matStats.totalPages > 0 ? Math.max(0, matStats.totalPages - pagesReadOther) : null;
    const pctOther = matStats.totalPages > 0 ? Math.min(100, Math.round((pagesReadOther / matStats.totalPages) * 100)) : null;

    const hintBits = [];
    if (selectedMat.meta?.source) hintBits.push(selectedMat.meta.source);
    if (matStats.totalPages > 0) {
      hintBits.push(`Progress: ${pagesReadOther} / ${matStats.totalPages} pages (${pctOther}%) · ${remaining} left`);
    } else {
      hintBits.push(`Progress: ${pagesReadOther} pages read`);
    }
    if (minOther > 0) hintBits.push(formatDuration(minOther));

    const hint = document.createElement("div");
    hint.className = "mat-hint-box";
    hint.textContent = hintBits.join(" · ");
    logDynamicFields.appendChild(hint);

    const pagesInput = appendFieldInput(logDynamicFields, {
      key: "pages",
      label: "Pages read",
      type: "number",
      required: true,
      min: 1,
      placeholder: remaining !== null && remaining > 0 ? String(remaining) : "35",
    });

    appendFieldInput(logDynamicFields, {
      key: "duration_min",
      label: "Duration (min)",
      type: "number",
      required: true,
      min: 1,
      placeholder: "45",
    });

    const { row, checkbox } = createToggleRow({
      id: "log-finish-material",
      title: "Finish book",
      subtitle: state.editingEntryId
        ? "Marks book completed & unlocks rating (1–10)"
        : remaining !== null
          ? (remaining > 0
            ? `Auto-fills remaining ${remaining} ${remaining === 1 ? "page" : "pages"} & unlocks rating`
            : "Marks book completed & unlocks rating (1–10)")
          : "Marks book completed & unlocks rating (1–10)",
    });
    checkbox.addEventListener("change", () => {
      if (!state.editingEntryId) {
        if (checkbox.checked) {
          if (remaining !== null) {
            if (remaining > 0) {
              pagesInput.value = String(remaining);
            } else {
              pagesInput.value = "";
              pagesInput.placeholder = "0 left";
            }
            pagesInput.readOnly = true;
            pagesInput.required = false;
          } else {
            pagesInput.required = false;
          }
        } else {
          pagesInput.readOnly = false;
          pagesInput.required = true;
          pagesInput.placeholder = remaining !== null && remaining > 0 ? String(remaining) : "35";
          if (remaining !== null && remaining > 0 && pagesInput.value === String(remaining)) {
            pagesInput.value = "";
          }
        }
      }
      syncRatingVisibility();
    });
    logDynamicFields.appendChild(row);
    return;
  }

  if (sub === "audiobook") {
    const hintBits = [];
    if (selectedMat.meta?.source) hintBits.push(selectedMat.meta.source);
    hintBits.push(
      matStats.totalDur > 0
        ? `Listened: ${formatDuration(matStats.totalMin) || "0 min"} / ${formatDuration(matStats.totalDur)} (${matStats.pct}%)`
        : `Listened: ${formatDuration(matStats.totalMin) || "0 min"} so far`
    );
    const hint = document.createElement("div");
    hint.className = "mat-hint-box";
    hint.textContent = hintBits.join(" · ");
    logDynamicFields.appendChild(hint);

    appendFieldInput(logDynamicFields, {
      key: "duration_min",
      label: "Duration (min)",
      type: "number",
      required: true,
      min: 1,
      placeholder: "40",
    });

    const { row, checkbox } = createToggleRow({
      id: "log-finish-material",
      title: "Finish audiobook",
      subtitle: "Marks audiobook completed & unlocks rating (1–10)",
    });
    checkbox.addEventListener("change", () => syncRatingVisibility());
    logDynamicFields.appendChild(row);
    return;
  }

  if (sub === "movie" || sub === "short_film") {
    if (matStats.logs.length > 0 || matStats.runtimeMin > 0) {
      const hint = document.createElement("div");
      hint.className = "mat-hint-box";
      const bits = [];
      if (matStats.runtimeMin > 0) bits.push(`Runtime: ${matStats.runtimeMin} min`);
      if (matStats.logs.length > 0) bits.push(`Previously logged ${matStats.logs.length}×`);
      hint.textContent = bits.join(" · ");
      logDynamicFields.appendChild(hint);
    }

    renderSourceSelect(logDynamicFields, sources);

    appendFieldInput(
      logDynamicFields,
      {
        key: "duration_min",
        label: "Duration (min, optional)",
        type: "number",
        min: 1,
        placeholder: sub === "short_film" ? "15" : "109",
      },
      { defaultValue: !state.editingEntryId && matStats.runtimeMin > 0 ? matStats.runtimeMin : "" }
    );

    const { row } = createToggleRow({
      id: "log-finish-material",
      title: "Mark as completed",
      subtitle: selectedMat.status === "completed" ? "Already completed (rewatch keeps original date)" : "Sets status to Completed",
      checked: !state.editingEntryId,
    });
    logDynamicFields.appendChild(row);
    return;
  }

  if (sub === "series") {
    const seasons = state.seasons
      .filter((s) => s.material_id === selectedMat.id)
      .sort((a, b) => a.season_number - b.season_number);

    const hint = document.createElement("div");
    hint.className = "mat-hint-box";
    hint.textContent = matStats.totalEps > 0
      ? `Series progress: ${matStats.watchedCount} / ${matStats.totalEps} ep (${matStats.pct}%)${matStats.totalMin ? ` · ${formatDuration(matStats.totalMin)}` : ""}`
      : "No episodes added yet — you can still log the whole series or add episodes in Library.";
    logDynamicFields.appendChild(hint);

    if (seasons.length > 0) {
      const sWrap = document.createElement("div");
      sWrap.className = "field-stack";
      const sLbl = document.createElement("label");
      sLbl.className = "field-label";
      sLbl.htmlFor = "log-season-select";
      sLbl.textContent = "Scope / Season";
      const sSelect = document.createElement("select");
      sSelect.id = "log-season-select";
      sSelect.className = "bare-select";

      const wholeSeriesOpt = document.createElement("option");
      wholeSeriesOpt.value = "";
      wholeSeriesOpt.textContent = "Entire series";
      sSelect.appendChild(wholeSeriesOpt);

      for (const s of seasons) {
        const opt = document.createElement("option");
        opt.value = s.id;
        opt.textContent = s.title ? `Season ${s.season_number} — ${s.title}` : `Season ${s.season_number}`;
        if (state.logSeasonId === s.id) opt.selected = true;
        sSelect.appendChild(opt);
      }

      if (!seasons.some((s) => s.id === state.logSeasonId)) {
        state.logSeasonId = null;
        state.logEpisodeIds = [];
      }

      sSelect.addEventListener("change", () => {
        state.logSeasonId = sSelect.value || null;
        state.logEpisodeIds = [];
        renderLogDynamicFields();
      });

      sWrap.appendChild(sLbl);
      sWrap.appendChild(sSelect);
      logDynamicFields.appendChild(sWrap);
    }

    const selectedSeason = seasons.find((s) => s.id === state.logSeasonId) || null;
    let seasonEps = [];
    if (selectedSeason) {
      seasonEps = state.episodes
        .filter((ep) => ep.season_id === selectedSeason.id)
        .sort((a, b) => a.episode_number - b.episode_number);

      state.logEpisodeIds = state.logEpisodeIds.filter((id) => seasonEps.some((ep) => ep.id === id));

      if (seasonEps.length > 0) {
        const epWrap = document.createElement("div");
        epWrap.className = "field-stack";
        const epLbl = document.createElement("span");
        epLbl.className = "field-label";
        epLbl.textContent = state.logEpisodeIds.length === 0
          ? "Episodes (leave unchecked to log the whole season)"
          : `Selected episodes (${state.logEpisodeIds.length})`;
        epWrap.appendChild(epLbl);

        const epBox = document.createElement("div");
        epBox.className = "ep-check-list";
        for (const ep of seasonEps) {
          const item = document.createElement("label");
          item.className = "ep-check-item";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = state.logEpisodeIds.includes(ep.id);
          cb.addEventListener("change", () => {
            if (state.editingEntryId) {
              state.logEpisodeIds = cb.checked ? [ep.id] : [];
            } else if (cb.checked) {
              if (!state.logEpisodeIds.includes(ep.id)) state.logEpisodeIds.push(ep.id);
            } else {
              state.logEpisodeIds = state.logEpisodeIds.filter((id) => id !== ep.id);
            }
            renderLogDynamicFields();
          });

          const nameSpan = document.createElement("span");
          nameSpan.textContent = ep.title ? `E${ep.episode_number} · ${ep.title}` : `E${ep.episode_number}`;
          item.appendChild(cb);
          item.appendChild(nameSpan);

          if (matStats.watchedIds.has(ep.id)) {
            const wTag = document.createElement("span");
            wTag.className = "ep-check-watched";
            wTag.textContent = "✓";
            item.appendChild(wTag);
          }

          if (ep.duration_min != null) {
            const mSpan = document.createElement("span");
            mSpan.className = "ep-check-meta";
            mSpan.textContent = `${ep.duration_min} min`;
            item.appendChild(mSpan);
          }

          epBox.appendChild(item);
        }
        epWrap.appendChild(epBox);
        logDynamicFields.appendChild(epWrap);
      }
    }

    renderSourceSelect(logDynamicFields, sources);

    if (!state.editingEntryId && state.logEpisodeIds.length > 1) {
      const picked = seasonEps.filter((ep) => state.logEpisodeIds.includes(ep.id));
      const sumDur = picked.reduce((s, ep) => s + (Number(ep.duration_min) || 0), 0);
      const multiInfo = document.createElement("div");
      multiInfo.className = "field-hint";
      multiInfo.textContent = `Saves ${picked.length} separate episode logs${sumDur > 0 ? ` (${sumDur} min total)` : ""} with the same date, source, rating and note.`;
      logDynamicFields.appendChild(multiInfo);
    } else {
      let defaultDur = "";
      if (!state.editingEntryId) {
        if (state.logEpisodeIds.length === 1) {
          const ep = seasonEps.find((e) => e.id === state.logEpisodeIds[0]);
          if (ep?.duration_min != null && ep.duration_min > 0) defaultDur = ep.duration_min;
        } else if (selectedSeason && seasonEps.length > 0) {
          const sDur = seasonEps.reduce((s, ep) => s + (Number(ep.duration_min) || 0), 0);
          if (sDur > 0) defaultDur = sDur;
        }
      }
      appendFieldInput(
        logDynamicFields,
        {
          key: "duration_min",
          label: "Duration (min, optional)",
          type: "number",
          min: 1,
          placeholder: "e.g. 45",
        },
        { defaultValue: defaultDur }
      );
    }

    const { row } = createToggleRow({
      id: "log-finish-material",
      title: "Mark series as completed",
      subtitle: "Only check when you finished the whole show",
    });
    logDynamicFields.appendChild(row);
    return;
  }

  if (sub === "project") {
    const stages = (state.projectStages || [])
      .filter((s) => s.material_id === selectedMat.id)
      .sort((a, b) => (a.sort_order - b.sort_order) || (a.created_at || "").localeCompare(b.created_at || ""));

    const hintBits = [];
    if (selectedMat.meta?.environment) hintBits.push(selectedMat.meta.environment);
    hintBits.push(
      matStats.logs.length > 0
        ? `Total logged: ${matStats.logs.length} ${matStats.logs.length === 1 ? "session" : "sessions"} · ${formatDuration(matStats.totalMin) || "0 min"}`
        : "First session for this project"
    );
    const hint = document.createElement("div");
    hint.className = "mat-hint-box";
    hint.textContent = hintBits.join(" · ");
    logDynamicFields.appendChild(hint);

    if (stages.length > 0) {
      const stWrap = document.createElement("div");
      stWrap.className = "field-stack";
      const stLbl = document.createElement("label");
      stLbl.className = "field-label";
      stLbl.htmlFor = "log-stage-select";
      stLbl.textContent = "Stage (optional)";
      const stSelect = document.createElement("select");
      stSelect.id = "log-stage-select";
      stSelect.className = "bare-select";

      const noneOpt = document.createElement("option");
      noneOpt.value = "";
      noneOpt.textContent = "— Whole project (no stage) —";
      stSelect.appendChild(noneOpt);

      if (!stages.some((s) => s.id === state.logStageId)) {
        state.logStageId = null;
      }

      for (const st of stages) {
        const opt = document.createElement("option");
        opt.value = st.id;
        opt.textContent = st.title;
        if (state.logStageId === st.id) opt.selected = true;
        stSelect.appendChild(opt);
      }

      stSelect.addEventListener("change", () => {
        state.logStageId = stSelect.value || null;
      });

      stWrap.appendChild(stLbl);
      stWrap.appendChild(stSelect);
      logDynamicFields.appendChild(stWrap);
    } else {
      state.logStageId = null;
    }

    appendFieldInput(logDynamicFields, {
      key: "duration_min",
      label: "Duration (min)",
      type: "number",
      required: true,
      min: 1,
      placeholder: "60",
    });

    appendFieldInput(logDynamicFields, {
      key: "topic",
      label: "Task / note title (optional)",
      type: "text",
      placeholder: "e.g. Schematic review, Save system",
    });

    const { row } = createToggleRow({
      id: "log-finish-material",
      title: "Mark project as completed",
      subtitle: "Sets status to Completed",
    });
    logDynamicFields.appendChild(row);
  }
}

function renderLogDynamicFields() {
  logDynamicFields.innerHTML = "";
  renderDynamicFieldsInner();
  syncDateBoundsForTrip({ clamp: false });
  syncRatingVisibility();
}

function collectLogDetails() {
  const details = {};
  for (const chipsDiv of logDynamicFields.querySelectorAll(".wrap-chips[data-key]")) {
    const active = chipsDiv.querySelectorAll(".chip.active");
    if (active.length > 0) {
      details[chipsDiv.dataset.key] = Array.from(active, (c) => c.dataset.value);
    }
  }
  for (const input of logDynamicFields.querySelectorAll("input[data-key]")) {
    const val = input.value.trim();
    if (val !== "") {
      details[input.dataset.key] = input.type === "number" ? Number(val) : val;
    }
  }
  if (state.logCategory === "gym") {
    if (Array.isArray(currentGymExercises) && currentGymExercises.length > 0) {
      details.exercises = currentGymExercises.map((ex) => ({
        group: ex.group || findExerciseGroup(ex.name),
        name: ex.name,
        sets: (ex.sets || []).map((s) => ({
          reps: s.reps ?? null,
          weight_kg: s.weight_kg ?? null,
          is_max: Boolean(s.is_max),
        })),
      }));
    } else if (state.editingEntryId && hasVal(state.editingOriginalEntry?.details?.top_weight_kg)) {
      details.top_weight_kg = Number(state.editingOriginalEntry.details.top_weight_kg);
    }
  }
  return details;
}

function renderRatingPills() {
  logRatingPills.innerHTML = "";
  for (let i = 1; i <= 10; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.dataset.rating = String(i);
    btn.textContent = String(i);
    btn.addEventListener("click", () => {
      const current = logRatingInput.value.trim();
      logRatingInput.value = current === String(i) ? "" : String(i);
      syncRatingUI();
    });
    logRatingPills.appendChild(btn);
  }
}

function syncRatingUI() {
  const val = logRatingInput.value.trim();
  logRatingClear.classList.toggle("hidden", val === "");
  for (const btn of logRatingPills.querySelectorAll(".chip")) {
    btn.classList.toggle("active", val !== "" && Number(btn.dataset.rating) === Number(val));
  }
}

function syncRatingVisibility() {
  if (state.logCategory === "achievement") {
    logRatingCard.classList.add("hidden");
    logRatingInput.value = "";
    syncRatingUI();
    return;
  }
  if (state.logCategory === "books") {
    const finishCb = document.getElementById("log-finish-material");
    const show = Boolean(finishCb?.checked);
    logRatingCard.classList.toggle("hidden", !show);
    if (!show) {
      logRatingInput.value = "";
      syncRatingUI();
    }
    return;
  }
  logRatingCard.classList.remove("hidden");
}

function startEditEntry(entry) {
  const normCat = normalizeCategoryKey(entry.category);
  const catCfg = CATEGORIES[normCat];
  if (!catCfg) {
    showToast("Cannot edit this entry type", "error");
    return;
  }

  state.editingEntryId = entry.id;
  state.editingOriginalEntry = entry;
  logPageTitle.textContent = "Edit log";
  logSaveBtn.textContent = "Update log";
  logCancelEditBtn.classList.remove("hidden");

  logDateInput.value = entry.entry_date;
  state.logCategory = normCat;
  const subKeys = catCfg.subcategories ? Object.keys(catCfg.subcategories) : [];
  const rawSub = getEffectiveSubcategory(entry);
  state.logSubcategory = rawSub && subKeys.includes(rawSub)
    ? rawSub
    : (subKeys.length > 0 ? subKeys[0] : null);
  state.logMaterialId = entry.material_id || null;
  state.logSeasonId = entry.season_id || null;
  state.logEpisodeIds = entry.episode_id ? [entry.episode_id] : [];
  state.logStageId = entry.stage_id || null;
  state.logTripId = entry.trip_id || null;
  logNoteInput.value = entry.note || "";

  const d = entry.details || {};
  const rawR = normCat === "achievement" ? null : (entry.rating ?? d.rating ?? null);
  const savedRating = rawR !== null && rawR !== undefined && rawR !== ""
    ? String(Math.round(Number(rawR)))
    : "";

  renderLogCategoryPills();
  renderLogSubcategoryPills();
  renderLogDynamicFields();

  for (const chipsDiv of logDynamicFields.querySelectorAll(".wrap-chips[data-key]")) {
    const vals = Array.isArray(d[chipsDiv.dataset.key]) ? d[chipsDiv.dataset.key] : [];
    for (const chip of chipsDiv.querySelectorAll(".chip")) {
      chip.classList.toggle("active", vals.includes(chip.dataset.value));
    }
  }
  if (normCat === "gym") {
    refreshGymExercisesUI?.();
  }
  for (const input of logDynamicFields.querySelectorAll("input[data-key]")) {
    const val = d[input.dataset.key];
    if (val !== undefined && val !== null) {
      input.value = String(val);
    }
  }
  const sourceEl = document.getElementById("log-source");
  if (sourceEl && entry.source) {
    sourceEl.value = entry.source;
  }
  const finishCb = document.getElementById("log-finish-material");
  if (finishCb && normCat === "books" && (d.finished_book === true || savedRating !== "")) {
    finishCb.checked = true;
  }

  logRatingInput.value = savedRating;
  syncDateBoundsForTrip({ clamp: false });
  syncRatingVisibility();
  syncRatingUI();
  switchTab("log");
}

logRatingInput.addEventListener("input", syncRatingUI);
logRatingClear.addEventListener("click", () => {
  logRatingInput.value = "";
  syncRatingUI();
});

logForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  logSaveBtn.disabled = true;

  const isEditing = Boolean(state.editingEntryId);
  const sourceEl = document.getElementById("log-source");
  const finishEl = document.getElementById("log-finish-material");
  const shouldFinish = Boolean(finishEl?.checked);
  const rawRating = logRatingInput.value.trim();
  let rating = null;

  if (state.logCategory === "achievement" || (state.logCategory === "books" && !shouldFinish)) {
    rating = null;
  } else if (rawRating !== "") {
    const num = Number(rawRating);
    if (Number.isNaN(num) || !Number.isInteger(num) || num < 1 || num > 10) {
      showToast("Rating must be a whole number (1–10)", "error");
      logSaveBtn.disabled = false;
      return;
    }
    rating = num;
  }

  const entryDate = logDateInput.value;
  const note = logNoteInput.value.trim();
  const source = state.logCategory === "books"
    ? (isEditing ? (state.editingOriginalEntry?.source || null) : null)
    : (sourceEl && sourceEl.value ? sourceEl.value : null);

  const catCfg = CATEGORIES[state.logCategory];
  const selectedMat = catCfg.hasMaterials && state.logMaterialId
    ? state.materials.find((m) => m.id === state.logMaterialId) || null
    : null;
  const supportsTrip = state.logCategory === "hiking" || state.logCategory === "travel";
  const tripId = supportsTrip ? (state.logTripId || null) : null;

  if (tripId) {
    const linkedTrip = (state.trips || []).find((t) => t.id === tripId);
    if (linkedTrip && (entryDate < linkedTrip.start_date || entryDate > linkedTrip.end_date)) {
      const rangeStr = linkedTrip.start_date === linkedTrip.end_date
        ? formatShortDate(linkedTrip.start_date)
        : `${formatShortDate(linkedTrip.start_date)} – ${formatShortDate(linkedTrip.end_date)}`;
      showToast(`Date must be within trip (${rangeStr})`, "error");
      logSaveBtn.disabled = false;
      return;
    }
  }

  try {
    let savedCount = 1;

    if (isEditing) {
      const details = collectLogDetails();
      if (state.logCategory === "books" && shouldFinish) {
        details.finished_book = true;
      }

      const seasonId = selectedMat && selectedMat.subcategory === "series" && state.logSeasonId
        ? state.logSeasonId
        : null;
      const episodeId = seasonId && state.logEpisodeIds.length === 1
        ? state.logEpisodeIds[0]
        : null;
      const stageId = selectedMat && selectedMat.subcategory === "project"
        ? (state.logStageId || null)
        : null;

      const { error } = await sb
        .from("entries")
        .update({
          entry_date: entryDate,
          category: state.logCategory,
          subcategory: state.logSubcategory,
          material_id: selectedMat ? selectedMat.id : null,
          season_id: seasonId,
          episode_id: episodeId,
          stage_id: stageId,
          trip_id: tripId,
          source,
          rating,
          details,
          note,
        })
        .eq("id", state.editingEntryId);

      if (error) {
        showToast(error.message, "error");
        return;
      }
    } else {
      let rowsToInsert = [];

      if (selectedMat && selectedMat.subcategory === "series" && state.logSeasonId && state.logEpisodeIds.length > 1) {
        const pickedEps = state.episodes.filter(
          (ep) => ep.season_id === state.logSeasonId && state.logEpisodeIds.includes(ep.id)
        );
        rowsToInsert = pickedEps.map((ep) => ({
          entry_date: entryDate,
          category: "film",
          subcategory: "series",
          material_id: selectedMat.id,
          season_id: state.logSeasonId,
          episode_id: ep.id,
          stage_id: null,
          trip_id: null,
          source,
          rating,
          details: ep.duration_min != null && ep.duration_min > 0 ? { duration_min: Number(ep.duration_min) } : {},
          note,
        }));
      } else {
        const details = collectLogDetails();

        if (selectedMat && selectedMat.subcategory === "book" && shouldFinish) {
          const matStats = computeMaterialProgress(selectedMat, state);
          if (matStats.totalPages > 0) {
            const remaining = Math.max(0, matStats.totalPages - matStats.pagesRead);
            if (remaining > 0) details.pages = remaining;
            else delete details.pages;
          }
          details.finished_book = true;
        } else if (state.logCategory === "books" && shouldFinish) {
          details.finished_book = true;
        }

        const seasonId = selectedMat && selectedMat.subcategory === "series" && state.logSeasonId
          ? state.logSeasonId
          : null;
        const episodeId = seasonId && state.logEpisodeIds.length === 1
          ? state.logEpisodeIds[0]
          : null;
        const stageId = selectedMat && selectedMat.subcategory === "project"
          ? (state.logStageId || null)
          : null;

        rowsToInsert = [{
          entry_date: entryDate,
          category: state.logCategory,
          subcategory: state.logSubcategory,
          material_id: selectedMat ? selectedMat.id : null,
          season_id: seasonId,
          episode_id: episodeId,
          stage_id: stageId,
          trip_id: tripId,
          source,
          rating,
          details,
          note,
        }];
      }

      savedCount = rowsToInsert.length;
      const { error } = await sb.from("entries").insert(rowsToInsert);
      if (error) {
        showToast(error.message, "error");
        return;
      }
    }

    if (selectedMat && shouldFinish && selectedMat.status !== "completed") {
      const { error: upErr } = await sb
        .from("materials")
        .update({
          status: "completed",
          completed_at: selectedMat.completed_at || entryDate,
        })
        .eq("id", selectedMat.id);
      if (upErr) showToast("Saved log, but status update failed: " + upErr.message, "error");
    }

    state.selectedDate = entryDate;
    state.selectedWeekKey = getISOWeekInfo(entryDate).key;
    state.selectedWeekCategory = null;
    const [y, m] = entryDate.split("-").map(Number);
    state.currentMonth = new Date(y, m - 1, 1);

    await loadAllData();
    exitEditMode({ resetDate: true });
    setCalendarMode("days");
    switchTab("calendar");
    showToast(
      isEditing
        ? "Log updated"
        : savedCount > 1
          ? `Saved ${savedCount} episodes`
          : "Log saved",
      "success"
    );
  } catch (err) {
    showToast(err.message || "Connection error", "error");
  } finally {
    logSaveBtn.disabled = false;
  }
});

// --- Tab navigation ---
for (const btn of tabButtons) {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
}

// --- Init ---
logDateInput.value = initialToday;
renderCalendarFilters();
renderLogCategoryPills();
renderLogSubcategoryPills();
renderLogDynamicFields();
renderRatingPills();
syncRatingUI();

sb.auth.onAuthStateChange((_event, session) => {
  updateAuthUI(session ? session.user : null);
});

async function init() {
  const { data } = await sb.auth.getSession();
  updateAuthUI(data.session ? data.session.user : null);
}

init();