import {
  SUPABASE_URL,
  SUPABASE_KEY,
  CATEGORIES,
  normalizeCategoryKey,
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
import { initLibrary, computeMaterialProgress, formatDuration } from "./js/library.js";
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
  entries: [],
  materials: [],
  seasons: [],
  episodes: [],
  quotas: [],
};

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

const logForm = document.getElementById("log-form");
const logDateInput = document.getElementById("log-date");
const logCategoryPills = document.getElementById("log-category-pills");
const logSubcategoryWrap = document.getElementById("log-subcategory-wrap");
const logSubcategoryPills = document.getElementById("log-subcategory-pills");
const logDynamicFields = document.getElementById("log-dynamic-fields");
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

function switchTab(tabName) {
  if (!tabViews[tabName]) return;
  state.activeTab = tabName;

  for (const [key, view] of Object.entries(tabViews)) {
    view.classList.toggle("hidden", key !== tabName);
  }
  for (const btn of tabButtons) {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  }
  if (tabName === "library") {
    library.refreshIfSafe();
  } else if (tabName === "stats") {
    stats.render();
  } else if (tabName === "goals") {
    goals.refreshIfSafe();
  }
  window.scrollTo({ top: 0 });
}

function openLogWithPreset({ category, subcategory = null, materialId = null, seasonId = null, episodeId = null }) {
  state.logCategory = category;
  const catCfg = CATEGORIES[category];
  const subKeys = catCfg?.subcategories ? Object.keys(catCfg.subcategories) : [];
  state.logSubcategory = subcategory || (subKeys.length > 0 ? subKeys[0] : null);
  state.logMaterialId = materialId || null;
  state.logSeasonId = seasonId || null;
  state.logEpisodeIds = episodeId ? [episodeId] : [];
  renderLogCategoryPills();
  renderLogSubcategoryPills();
  renderLogDynamicFields();
  switchTab("log");
}

const stats = initStats({ state });
const goals = initGoals({
  sb,
  state,
  onDataChanged: async () => {
    await loadAllData();
  },
  showToast,
});

// --- Initialize Library module ---
const library = initLibrary({
  sb,
  state,
  onDataChanged: async () => {
    await loadAllData();
  },
  onLogPreset: openLogWithPreset,
  showToast,
});

// --- Data loading ---
async function loadAllData() {
  const [entriesRes, materialsRes, seasonsRes, episodesRes, quotasRes] = await Promise.all([
    sb.from("entries").select("*").order("entry_date", { ascending: false }).order("created_at", { ascending: false }),
    sb.from("materials").select("*").order("created_at", { ascending: false }),
    sb.from("seasons").select("*").order("season_number", { ascending: true }),
    sb.from("episodes").select("*").order("episode_number", { ascending: true }),
    sb.from("quotas").select("*").order("starts_on", { ascending: false }),
  ]);

  const firstErr = [entriesRes, materialsRes, seasonsRes, episodesRes, quotasRes].find((r) => r.error)?.error;
  if (firstErr) {
    showToast("Load error: " + firstErr.message, "error");
  }

  state.entries = entriesRes.data || [];
  state.materials = materialsRes.data || [];
  state.seasons = seasonsRes.data || [];
  state.episodes = episodesRes.data || [];
  state.quotas = quotasRes.data || [];

  renderCalendar();
  renderDayEntries();
  renderWeeks();
  stats.render();
  library.refreshIfSafe();
  goals.refreshIfSafe();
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
function getEntryTitle(entry) {
  const details = entry.details || {};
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
  return getCategoryConfig(entry.category).label;
}

function getEntryMeta(entry) {
  const details = entry.details || {};
  const parts = [];

  if (entry.episode_id) {
    const ep = state.episodes.find((e) => e.id === entry.episode_id);
    if (ep?.title) parts.push(ep.title);
  }
  if (entry.material_id && details.topic) parts.push(details.topic);
  if (details.language_name) parts.push(details.language_name);
  if (details.duration_min !== undefined) parts.push(`${details.duration_min} min`);
  if (details.pages !== undefined) parts.push(`${details.pages} pages`);
  if (details.distance_km !== undefined) parts.push(`${details.distance_km} km`);
  if (Array.isArray(details.muscles) && details.muscles.length > 0) {
    parts.push(details.muscles.join(", "));
  }
  if (details.top_weight_kg !== undefined) parts.push(`Top ${details.top_weight_kg} kg`);
  if (entry.source) parts.push(entry.source);
  if (details.finished_book === true) parts.push("Finished");

  return parts.join(" · ");
}

function createDiaryRow(entry, { showDate = false } = {}) {
  const catCfg = getCategoryConfig(entry.category);
  const titleText = getEntryTitle(entry);
  const subLabel = entry.subcategory
    ? getSubcategoryLabel(entry.category, entry.subcategory)
    : (titleText !== catCfg.label ? catCfg.label : "");
  const metaText = getEntryMeta(entry);
  const ratingValue = entry.rating ?? entry.details?.rating ?? null;

  const row = document.createElement("article");
  row.className = "diary-row";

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

  if (metaText) {
    const metaEl = document.createElement("div");
    metaEl.className = "diary-meta";
    metaEl.textContent = metaText;
    content.appendChild(metaEl);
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

// --- Calendar tab: Days view ---
function getFilteredEntries() {
  if (state.calFilter === "all") return state.entries;
  return state.entries.filter((e) => normalizeCategoryKey(e.category) === state.calFilter);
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

  calendarGrid.innerHTML = "";
  const firstDayOffset = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

  for (let i = 0; i < firstDayOffset; i++) {
    const empty = document.createElement("div");
    empty.className = "cal-day empty";
    calendarGrid.appendChild(empty);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = formatDateKey(year, monthIndex, day);
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "cal-day";
    if (dateKey === todayKey) cell.classList.add("today");
    if (dateKey === state.selectedDate) cell.classList.add("selected");

    const num = document.createElement("span");
    num.textContent = String(day);
    cell.appendChild(num);

    const dotsWrap = document.createElement("div");
    dotsWrap.className = "cal-dots";
    if (dotsByDate[dateKey]) {
      for (const catKey of Array.from(dotsByDate[dateKey]).slice(0, 4)) {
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
  if (dayEntries.length === 0) {
    const empty = document.createElement("p");
    empty.className = "diary-empty";
    empty.textContent = state.calFilter === "all" ? "No logs for this day." : "No matching logs for this day.";
    dayEntriesList.appendChild(empty);
    return;
  }

  for (const entry of dayEntries) {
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

function summarizeWeekEntries(entries) {
  const countLabel = `${entries.length} ${entries.length === 1 ? "log" : "logs"}`;
  const parts = [countLabel];

  const totalMin = entries.reduce((s, e) => s + (Number(e.details?.duration_min) || 0), 0);
  const totalPages = entries.reduce((s, e) => s + (Number(e.details?.pages) || 0), 0);
  const totalKm = entries.reduce((s, e) => s + (Number(e.details?.distance_km) || 0), 0);

  if (totalPages > 0) parts.push(`${Math.round(totalPages)} pages`);
  if (totalKm > 0) parts.push(`${totalKm.toFixed(1)} km`);
  if (totalMin > 0) parts.push(`${Math.round(totalMin)} min`);

  const ratings = entries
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

    const row = document.createElement("button");
    row.type = "button";
    row.className = "week-row";
    if (week.key === todayWeekKey) row.classList.add("current");
    if (week.key === state.selectedWeekKey) row.classList.add("selected");
    if (weekEntries.length > 0) row.classList.add("has-logs");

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
      if (entriesByDate.has(d.key)) mini.classList.add("has-entry");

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
    countEl.textContent = weekEntries.length === 0 ? "0" : `${weekEntries.length} ${weekEntries.length === 1 ? "log" : "logs"}`;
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

    const uniqueCats = Array.from(new Set(weekEntries.map((e) => normalizeCategoryKey(e.category)))).slice(0, 5);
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
  weekEntries.sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.created_at.localeCompare(a.created_at));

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

    if (catEntries.length === 0) {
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
    meta.textContent = summarizeWeekEntries(catEntries);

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
      renderLogSubcategoryPills();
      renderLogDynamicFields();
    });
    logSubcategoryPills.appendChild(btn);
  }
}

function appendFieldInput(parent, field, { defaultValue = "", idPrefix = "log-field" } = {}) {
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
      chipBtn.addEventListener("click", () => chipBtn.classList.toggle("active"));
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

function renderLogDynamicFields() {
  logDynamicFields.innerHTML = "";
  const catCfg = CATEGORIES[state.logCategory];
  const cfg = getActiveLogConfig();
  const sources = cfg.sources || [];

  // 1. Non-material categories (Gym, Running, Hiking, Language)
  if (!catCfg.hasMaterials) {
    for (const field of cfg.fields || []) {
      appendFieldInput(logDynamicFields, field);
    }
    return;
  }

  // 2. Material picker for Books, Film, Projects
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
      opt.textContent = m.creator ? `${m.title} — ${m.creator}` : m.title;
      if (state.logMaterialId === m.id) opt.selected = true;
      og.appendChild(opt);
    }
    matSelect.appendChild(og);
  }

  // Clear stale materialId if it no longer exists
  const selectedMat = matching.find((m) => m.id === state.logMaterialId) || null;
  if (!selectedMat) {
    state.logMaterialId = null;
    state.logSeasonId = null;
    state.logEpisodeIds = [];
  }

  matSelect.addEventListener("change", () => {
    state.logMaterialId = matSelect.value || null;
    state.logSeasonId = null;
    state.logEpisodeIds = [];
    renderLogDynamicFields();
  });

  pickerWrap.appendChild(pickerTop);
  pickerWrap.appendChild(matSelect);
  logDynamicFields.appendChild(pickerWrap);

  // Manual fallback when no library item selected
  if (!selectedMat) {
    renderSourceSelect(logDynamicFields, sources);
    for (const field of cfg.fields || []) {
      appendFieldInput(logDynamicFields, field);
    }
    return;
  }

  // Progress hint for selected material
  const stats = computeMaterialProgress(selectedMat, state);
  const sub = state.logSubcategory;

  if (sub === "book") {
    const remaining = stats.totalPages > 0 ? Math.max(0, stats.totalPages - stats.pagesRead) : null;
    const hint = document.createElement("div");
    hint.className = "mat-hint-box";
    hint.textContent = stats.totalPages > 0
      ? `Progress: ${stats.pagesRead} / ${stats.totalPages} pages (${stats.pct}%) · ${remaining} left${stats.totalMin ? ` · ${formatDuration(stats.totalMin)}` : ""}`
      : `Progress: ${stats.pagesRead} pages read${stats.totalMin ? ` · ${formatDuration(stats.totalMin)}` : ""}`;
    logDynamicFields.appendChild(hint);

    renderSourceSelect(logDynamicFields, sources);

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
      subtitle: remaining !== null
        ? `Auto-fills remaining ${remaining} ${remaining === 1 ? "page" : "pages"} & marks completed`
        : "Marks book as completed",
    });
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        if (remaining !== null) {
          pagesInput.value = String(remaining);
          pagesInput.readOnly = true;
          pagesInput.required = false;
        } else {
          pagesInput.required = false;
        }
      } else {
        pagesInput.readOnly = false;
        pagesInput.required = true;
        if (remaining !== null && pagesInput.value === String(remaining)) {
          pagesInput.value = "";
        }
      }
    });
    logDynamicFields.appendChild(row);
    return;
  }

  if (sub === "audiobook") {
    const hint = document.createElement("div");
    hint.className = "mat-hint-box";
    hint.textContent = stats.totalDur > 0
      ? `Listened: ${formatDuration(stats.totalMin) || "0 min"} / ${formatDuration(stats.totalDur)} (${stats.pct}%)`
      : `Listened: ${formatDuration(stats.totalMin) || "0 min"} so far`;
    logDynamicFields.appendChild(hint);

    renderSourceSelect(logDynamicFields, sources);

    appendFieldInput(logDynamicFields, {
      key: "duration_min",
      label: "Duration (min)",
      type: "number",
      required: true,
      min: 1,
      placeholder: "40",
    });

    const { row } = createToggleRow({
      id: "log-finish-material",
      title: "Finish audiobook",
      subtitle: "Marks audiobook as completed",
    });
    logDynamicFields.appendChild(row);
    return;
  }

  if (sub === "movie" || sub === "short_film") {
    if (stats.logs.length > 0 || stats.runtimeMin > 0) {
      const hint = document.createElement("div");
      hint.className = "mat-hint-box";
      const bits = [];
      if (stats.runtimeMin > 0) bits.push(`Runtime: ${stats.runtimeMin} min`);
      if (stats.logs.length > 0) bits.push(`Previously logged ${stats.logs.length}×`);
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
      { defaultValue: stats.runtimeMin > 0 ? stats.runtimeMin : "" }
    );

    const { row } = createToggleRow({
      id: "log-finish-material",
      title: "Mark as completed",
      subtitle: selectedMat.status === "completed" ? "Already completed (rewatch keeps original date)" : "Sets status to Completed",
      checked: true,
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
    hint.textContent = stats.totalEps > 0
      ? `Series progress: ${stats.watchedCount} / ${stats.totalEps} ep (${stats.pct}%)${stats.totalMin ? ` · ${formatDuration(stats.totalMin)}` : ""}`
      : "No episodes added yet — you can still log the whole series or add episodes in Library.";
    logDynamicFields.appendChild(hint);

    // Season picker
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

    // Episode checklist when a season is selected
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
            if (cb.checked) {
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

          if (stats.watchedIds.has(ep.id)) {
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

    if (state.logEpisodeIds.length > 1) {
      const picked = seasonEps.filter((ep) => state.logEpisodeIds.includes(ep.id));
      const sumDur = picked.reduce((s, ep) => s + (Number(ep.duration_min) || 0), 0);
      const multiInfo = document.createElement("div");
      multiInfo.className = "field-hint";
      multiInfo.textContent = `Saves ${picked.length} separate episode logs${sumDur > 0 ? ` (${sumDur} min total)` : ""} with the same date, source, rating and note.`;
      logDynamicFields.appendChild(multiInfo);
    } else {
      let defaultDur = "";
      if (state.logEpisodeIds.length === 1) {
        const ep = seasonEps.find((e) => e.id === state.logEpisodeIds[0]);
        if (ep?.duration_min != null && ep.duration_min > 0) defaultDur = ep.duration_min;
      } else if (selectedSeason && seasonEps.length > 0) {
        const sDur = seasonEps.reduce((s, ep) => s + (Number(ep.duration_min) || 0), 0);
        if (sDur > 0) defaultDur = sDur;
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
    const hint = document.createElement("div");
    hint.className = "mat-hint-box";
    hint.textContent = stats.logs.length > 0
      ? `Total logged: ${stats.logs.length} ${stats.logs.length === 1 ? "session" : "sessions"} · ${formatDuration(stats.totalMin) || "0 min"}`
      : "First session for this project";
    logDynamicFields.appendChild(hint);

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
      label: "Task / milestone (optional)",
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

logRatingInput.addEventListener("input", syncRatingUI);
logRatingClear.addEventListener("click", () => {
  logRatingInput.value = "";
  syncRatingUI();
});

logForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  logSaveBtn.disabled = true;

  const sourceEl = document.getElementById("log-source");
  const finishEl = document.getElementById("log-finish-material");
  const shouldFinish = Boolean(finishEl?.checked);
  const rawRating = logRatingInput.value.trim();
  let rating = null;

  if (rawRating !== "") {
    const num = Number(rawRating);
    if (Number.isNaN(num) || num < 1 || num > 10) {
      showToast("Rating must be between 1 and 10", "error");
      logSaveBtn.disabled = false;
      return;
    }
    rating = num;
  }

  const entryDate = logDateInput.value;
  const note = logNoteInput.value.trim();
  const source = sourceEl && sourceEl.value ? sourceEl.value : null;
  const catCfg = CATEGORIES[state.logCategory];
  const selectedMat = catCfg.hasMaterials && state.logMaterialId
    ? state.materials.find((m) => m.id === state.logMaterialId) || null
    : null;

  try {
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
        source,
        rating,
        details: ep.duration_min != null && ep.duration_min > 0 ? { duration_min: Number(ep.duration_min) } : {},
        note,
      }));
    } else {
      const details = collectLogDetails();

      if (selectedMat && selectedMat.subcategory === "book" && shouldFinish) {
        const stats = computeMaterialProgress(selectedMat, state);
        if (stats.totalPages > 0) {
          const remaining = Math.max(0, stats.totalPages - stats.pagesRead);
          if (remaining > 0) details.pages = remaining;
          else delete details.pages;
        }
        details.finished_book = true;
      }

      if (selectedMat && selectedMat.subcategory === "audiobook" && shouldFinish) {
        details.finished_book = true;
      }

      const seasonId = selectedMat && selectedMat.subcategory === "series" && state.logSeasonId
        ? state.logSeasonId
        : null;
      const episodeId = seasonId && state.logEpisodeIds.length === 1
        ? state.logEpisodeIds[0]
        : null;

      rowsToInsert = [{
        entry_date: entryDate,
        category: state.logCategory,
        subcategory: state.logSubcategory,
        material_id: selectedMat ? selectedMat.id : null,
        season_id: seasonId,
        episode_id: episodeId,
        source,
        rating,
        details,
        note,
      }];
    }

    const { error } = await sb.from("entries").insert(rowsToInsert);
    if (error) {
      showToast(error.message, "error");
      return;
    }

    if (selectedMat && shouldFinish && selectedMat.status !== "completed") {
      const { error: upErr } = await sb
        .from("materials")
        .update({ status: "completed", completed_at: entryDate })
        .eq("id", selectedMat.id);
      if (upErr) showToast("Saved log, but status update failed: " + upErr.message, "error");
    }

    logNoteInput.value = "";
    logRatingInput.value = "";
    state.logEpisodeIds = [];
    syncRatingUI();

    state.selectedDate = entryDate;
    state.selectedWeekKey = getISOWeekInfo(entryDate).key;
    state.selectedWeekCategory = null;
    const [y, m] = entryDate.split("-").map(Number);
    state.currentMonth = new Date(y, m - 1, 1);

    await loadAllData();
    renderLogDynamicFields();
    setCalendarMode("days");
    switchTab("calendar");
    showToast(rowsToInsert.length > 1 ? `Saved ${rowsToInsert.length} episodes` : "Log saved", "success");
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