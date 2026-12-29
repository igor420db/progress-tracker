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
  selectedWeekCategory: null, // null = category list, "all" = all logs, or category key
  currentMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  logCategory: "gym",
  logSubcategory: null,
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
const statsEntriesEl = document.getElementById("stats-entries");
const statsDaysEl = document.getElementById("stats-days");
const statsAvgRatingEl = document.getElementById("stats-avg-rating");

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
  window.scrollTo({ top: 0 });
}

// --- Data loading ---
async function loadAllData() {
  const [entriesRes, materialsRes, seasonsRes, episodesRes, quotasRes] = await Promise.all([
    sb.from("entries").select("*").order("entry_date", { ascending: false }).order("created_at", { ascending: false }),
    sb.from("materials").select("*").order("created_at", { ascending: false }),
    sb.from("seasons").select("*").order("season_number", { ascending: true }),
    sb.from("episodes").select("*").order("episode_number", { ascending: true }),
    sb.from("quotas").select("*").order("starts_on", { ascending: false }),
  ]);

  if (entriesRes.error) {
    showToast("Load error: " + entriesRes.error.message, "error");
  }

  state.entries = entriesRes.data || [];
  state.materials = materialsRes.data || [];
  state.seasons = seasonsRes.data || [];
  state.episodes = episodesRes.data || [];
  state.quotas = quotasRes.data || [];

  renderCalendar();
  renderDayEntries();
  renderWeeks();
  renderStatsOverview();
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
    renderStatsOverview();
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
    if (mat) return mat.title;
  }
  if (details.title) return details.title;
  if (details.summit) return details.summit;
  if (details.topic) return details.topic;
  return getCategoryConfig(entry.category).label;
}

function getEntryMeta(entry) {
  const details = entry.details || {};
  const parts = [];

  if (details.language_name) parts.push(details.language_name);
  if (details.duration_min !== undefined) parts.push(`${details.duration_min} min`);
  if (details.pages !== undefined) parts.push(`${details.pages} pages`);
  if (details.distance_km !== undefined) parts.push(`${details.distance_km} km`);
  if (Array.isArray(details.muscles) && details.muscles.length > 0) {
    parts.push(details.muscles.join(", "));
  }
  if (details.top_weight_kg !== undefined) parts.push(`Top ${details.top_weight_kg} kg`);
  if (entry.source) parts.push(entry.source);
  if (details.finished_book === true) parts.push("Finished book");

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

  // Group entries by date for quick lookup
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

function renderWeekDetail(week, entriesByDate) {
  weekDetailEl.innerHTML = "";
  if (!week) return;

  const weekEntries = [];
  for (const d of week.days) {
    if (entriesByDate.has(d.key)) weekEntries.push(...entriesByDate.get(d.key));
  }
  weekEntries.sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.created_at.localeCompare(a.created_at));

  // Level 2: Drilled into a specific category (or "all")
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

  // Level 1: Category breakdown for the selected week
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
    return;
  }

  // Group entries by category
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
  renderStatsOverview();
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
      renderLogSubcategoryPills();
      renderLogDynamicFields();
    });
    logSubcategoryPills.appendChild(btn);
  }
}

function renderLogDynamicFields() {
  logDynamicFields.innerHTML = "";
  const cfg = getActiveLogConfig();
  const sources = cfg.sources || [];

  if (sources.length > 0) {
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
    logDynamicFields.appendChild(wrap);
  }

  for (const field of cfg.fields || []) {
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
    } else {
      const input = document.createElement("input");
      input.type = field.type;
      input.className = "bare-input";
      input.id = `log-field-${field.key}`;
      input.dataset.key = field.key;
      label.htmlFor = input.id;
      if (field.required) input.required = true;
      if (field.min !== undefined) input.min = field.min;
      if (field.max !== undefined) input.max = field.max;
      if (field.step !== undefined) input.step = field.step;
      if (field.placeholder) input.placeholder = field.placeholder;
      wrap.appendChild(input);
    }

    logDynamicFields.appendChild(wrap);
  }
}

function collectLogDetails() {
  const details = {};
  const cfg = getActiveLogConfig();

  for (const field of cfg.fields || []) {
    if (field.type === "chips") {
      const chipsDiv = logDynamicFields.querySelector(`[data-key="${field.key}"]`);
      const active = chipsDiv ? chipsDiv.querySelectorAll(".chip.active") : [];
      if (active.length > 0) {
        details[field.key] = Array.from(active, (c) => c.dataset.value);
      }
    } else {
      const input = logDynamicFields.querySelector(`input[data-key="${field.key}"]`);
      const val = input ? input.value.trim() : "";
      if (val !== "") {
        details[field.key] = field.type === "number" ? Number(val) : val;
      }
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

  const newEntry = {
    entry_date: logDateInput.value,
    category: state.logCategory,
    subcategory: state.logSubcategory,
    source: sourceEl && sourceEl.value ? sourceEl.value : null,
    rating,
    details: collectLogDetails(),
    note: logNoteInput.value.trim(),
  };

  try {
    const { error } = await sb.from("entries").insert(newEntry);
    if (error) {
      showToast(error.message, "error");
      return;
    }

    logNoteInput.value = "";
    logRatingInput.value = "";
    syncRatingUI();
    renderLogDynamicFields();

    state.selectedDate = newEntry.entry_date;
    state.selectedWeekKey = getISOWeekInfo(newEntry.entry_date).key;
    state.selectedWeekCategory = null;
    const [y, m] = newEntry.entry_date.split("-").map(Number);
    state.currentMonth = new Date(y, m - 1, 1);

    await loadAllData();
    setCalendarMode("days");
    switchTab("calendar");
    showToast("Log saved", "success");
  } catch (err) {
    showToast(err.message || "Connection error", "error");
  } finally {
    logSaveBtn.disabled = false;
  }
});

// --- Stats overview (placeholder until Step 3) ---
function renderStatsOverview() {
  statsEntriesEl.textContent = String(state.entries.length);
  statsDaysEl.textContent = String(new Set(state.entries.map((e) => e.entry_date)).size);

  const ratings = state.entries
    .map((e) => e.rating ?? e.details?.rating)
    .filter((r) => r !== null && r !== undefined && r !== "")
    .map(Number);

  if (ratings.length === 0) {
    statsAvgRatingEl.textContent = "—";
  } else {
    const avg = ratings.reduce((sum, v) => sum + v, 0) / ratings.length;
    statsAvgRatingEl.textContent = avg.toFixed(1);
  }
}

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