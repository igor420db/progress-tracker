// 1. Supabase connection (public key only — protected by RLS)
const SUPABASE_URL = "https://fzqekpjnkhhdsacdxwhk.supabase.co";
const SUPABASE_KEY = "sb_publishable_T6aErfEdaKPEM-IpudnUCw_b-eLfi7J";

// Named "sb" so we don't overwrite the global "window.supabase" library object
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// 2. Grab HTML elements we want to read or update
const authView = document.getElementById("auth-view");
const appView = document.getElementById("app-view");
const authForm = document.getElementById("auth-form");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const loginBtn = document.getElementById("login-btn");
const signupBtn = document.getElementById("signup-btn");
const logoutBtn = document.getElementById("logout-btn");
const authMessage = document.getElementById("auth-message");
const userEmailEl = document.getElementById("user-email");

// 3. Small helper functions
function showMessage(text, type = "success") {
  authMessage.textContent = text;
  authMessage.className = "message";

  if (!text) {
    authMessage.classList.add("hidden");
    return;
  }

  authMessage.classList.add(type === "error" ? "message-error" : "message-success");
}

function setLoading(isLoading) {
  loginBtn.disabled = isLoading;
  signupBtn.disabled = isLoading;
  logoutBtn.disabled = isLoading;
}

function updateUI(user) {
  if (user) {
    authView.classList.add("hidden");
    appView.classList.remove("hidden");
    userEmailEl.textContent = user.email;
    passwordInput.value = "";
    showMessage("");
    loadEntries();
  } else {
    appView.classList.add("hidden");
    authView.classList.remove("hidden");
    userEmailEl.textContent = "";
    allEntries = [];
    renderCalendar();
    renderDayEntries();
    renderStats();
  }
}

// 4. Button & form handlers
authForm.addEventListener("submit", async (event) => {
  event.preventDefault(); // Stop page reload
  showMessage("");
  setLoading(true);

  try {
    const { error } = await sb.auth.signInWithPassword({
      email: emailInput.value.trim(),
      password: passwordInput.value,
    });

    if (error) {
      showMessage(error.message, "error");
    }
  } catch (err) {
    showMessage(err.message || "Connection error.", "error");
  } finally {
    setLoading(false);
  }
});

signupBtn.addEventListener("click", async () => {
  // Reuses native browser validation for email format & min. 6 characters
  if (!authForm.reportValidity()) return;

  showMessage("");
  setLoading(true);

  try {
    const { data, error } = await sb.auth.signUp({
      email: emailInput.value.trim(),
      password: passwordInput.value,
    });

    if (error) {
      showMessage(error.message, "error");
      return;
    }

    // If Supabase requires email confirmation, session will be null until confirmed
    if (!data.session) {
      showMessage("Account created! Check your email to confirm, then log in.", "success");
    }
  } catch (err) {
    showMessage(err.message || "Connection error.", "error");
  } finally {
    setLoading(false);
  }
});

logoutBtn.addEventListener("click", async () => {
  setLoading(true);

  try {
    const { error } = await sb.auth.signOut();
    if (error) {
      alert(error.message);
    }
  } finally {
    setLoading(false);
  }
});

// 5. Single listener reacting to login, logout and session changes
sb.auth.onAuthStateChange((_event, session) => {
  updateUI(session ? session.user : null);
});

// Restore session immediately if already logged in
async function init() {
  const { data } = await sb.auth.getSession();
  updateUI(data.session ? data.session.user : null);
}

// --- Day 2: Category config & dynamic entry form ---
const CATEGORIES = {
  gym: {
    label: "Gym",
    color: "#ef4444",
    fields: [
      { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "90" },
      {
        key: "muscles",
        label: "Muscle groups",
        type: "chips",
        options: ["Chest", "Back", "Legs", "Shoulders", "Biceps", "Triceps", "Core", "Cardio"],
      },
      { key: "top_weight_kg", label: "Top weight (kg, optional)", type: "number", min: 0, step: 0.5, placeholder: "e.g. 80" },
    ],
  },
  reading: {
    label: "Reading",
    color: "#3b82f6",
    fields: [
      { key: "pages", label: "Pages read", type: "number", required: true, min: 1, placeholder: "40" },
      { key: "finished_book", label: "Finished a book", type: "checkbox" },
    ],
  },
  running: {
    label: "Running",
    color: "#22c55e",
    fields: [
      { key: "distance_km", label: "Distance (km)", type: "number", required: true, min: 0.1, step: 0.1, placeholder: "5.0" },
      { key: "duration_min", label: "Duration (min, optional)", type: "number", min: 1, placeholder: "30" },
    ],
  },
  hiking: {
    label: "Hiking",
    color: "#f59e0b",
    fields: [
      { key: "summit", label: "Summit / peak (optional)", type: "text", placeholder: "e.g. Babia Gora" },
      { key: "distance_km", label: "Distance (km, optional)", type: "number", min: 0.1, step: 0.1, placeholder: "12.5" },
    ],
  },
  projects: {
    label: "Projects & Study",
    color: "#a855f7",
    fields: [
      { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "60" },
      { key: "topic", label: "Topic (optional)", type: "text", placeholder: "e.g. PCB design, C++" },
    ],
  },
  language: {
    label: "Language",
    color: "#06b6d4",
    fields: [
      { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "15" },
      { key: "language_name", label: "Language (optional)", type: "text", placeholder: "e.g. Russian, German" },
    ],
  },
  movies: {
    label: "Movies",
    color: "#ec4899",
    fields: [
      { key: "title", label: "Title", type: "text", required: true, placeholder: "e.g. Psycho" },
      { key: "rating", label: "Rating (1-10, optional)", type: "number", min: 1, max: 10, step: 0.5, placeholder: "8" },
    ],
  },
};

const entryForm = document.getElementById("entry-form");
const entryDateInput = document.getElementById("entry-date");
const entryCategorySelect = document.getElementById("entry-category");
const dynamicFieldsContainer = document.getElementById("dynamic-fields");
const entryNoteInput = document.getElementById("entry-note");
const saveEntryBtn = document.getElementById("save-entry-btn");
const entryMessage = document.getElementById("entry-message");

function getTodayLocal() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function showEntryMessage(text, type = "success") {
  entryMessage.textContent = text;
  entryMessage.className = "message";

  if (!text) {
    entryMessage.classList.add("hidden");
    return;
  }

  entryMessage.classList.add(type === "error" ? "message-error" : "message-success");
}

function populateCategories() {
  entryCategorySelect.innerHTML = "";

  for (const [key, config] of Object.entries(CATEGORIES)) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = config.label;
    entryCategorySelect.appendChild(option);
  }
}

function renderDynamicFields() {
  dynamicFieldsContainer.innerHTML = "";
  const categoryConfig = CATEGORIES[entryCategorySelect.value];
  if (!categoryConfig) return;

  for (const field of categoryConfig.fields) {
    if (field.type === "checkbox") {
      const label = document.createElement("label");
      label.className = "checkbox-row";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.key = field.key;

      const text = document.createElement("span");
      text.textContent = field.label;

      label.appendChild(checkbox);
      label.appendChild(text);
      dynamicFieldsContainer.appendChild(label);
      continue;
    }

    const wrapper = document.createElement("div");
    wrapper.className = "field";

    const label = document.createElement("label");
    label.textContent = field.label;
    wrapper.appendChild(label);

    if (field.type === "chips") {
      const chipsDiv = document.createElement("div");
      chipsDiv.className = "chips";
      chipsDiv.dataset.key = field.key;

      for (const optionText of field.options) {
        const chipBtn = document.createElement("button");
        chipBtn.type = "button";
        chipBtn.className = "chip";
        chipBtn.textContent = optionText;
        chipBtn.dataset.value = optionText;

        chipBtn.addEventListener("click", () => {
          chipBtn.classList.toggle("active");
        });

        chipsDiv.appendChild(chipBtn);
      }

      wrapper.appendChild(chipsDiv);
    } else {
      const input = document.createElement("input");
      input.type = field.type;
      input.dataset.key = field.key;
      input.id = `field-${field.key}`;
      label.htmlFor = input.id;

      if (field.required) input.required = true;
      if (field.min !== undefined) input.min = field.min;
      if (field.max !== undefined) input.max = field.max;
      if (field.step !== undefined) input.step = field.step;
      if (field.placeholder) input.placeholder = field.placeholder;

      wrapper.appendChild(input);
    }

    dynamicFieldsContainer.appendChild(wrapper);
  }
}

function collectDetails() {
  const details = {};
  const categoryConfig = CATEGORIES[entryCategorySelect.value];
  if (!categoryConfig) return details;

  for (const field of categoryConfig.fields) {
    if (field.type === "chips") {
      const chipsDiv = dynamicFieldsContainer.querySelector(`[data-key="${field.key}"]`);
      const activeChips = chipsDiv.querySelectorAll(".chip.active");
      details[field.key] = Array.from(activeChips, (chip) => chip.dataset.value);
    } else if (field.type === "checkbox") {
      const checkbox = dynamicFieldsContainer.querySelector(`input[data-key="${field.key}"]`);
      details[field.key] = checkbox.checked;
    } else {
      const input = dynamicFieldsContainer.querySelector(`input[data-key="${field.key}"]`);
      const value = input.value.trim();
      if (value !== "") {
        details[field.key] = field.type === "number" ? Number(value) : value;
      }
    }
  }

  return details;
}

entryCategorySelect.addEventListener("change", () => {
  showEntryMessage("");
  renderDynamicFields();
});

entryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showEntryMessage("");
  saveEntryBtn.disabled = true;

  const newEntry = {
    entry_date: entryDateInput.value,
    category: entryCategorySelect.value,
    details: collectDetails(),
    note: entryNoteInput.value.trim(),
  };

  try {
    const { error } = await sb.from("entries").insert(newEntry);

    if (error) {
      showEntryMessage(error.message, "error");
      return;
    }

    showEntryMessage("Entry saved!", "success");
    entryNoteInput.value = "";
    renderDynamicFields();
    selectedDate = newEntry.entry_date;
    const [y, m] = newEntry.entry_date.split("-").map(Number);
    currentMonth = new Date(y, m - 1, 1);
    await loadEntries();
  } catch (err) {
    showEntryMessage(err.message || "Connection error.", "error");
  } finally {
    saveEntryBtn.disabled = false;
  }
});

// Initialize form controls on load
entryDateInput.value = getTodayLocal();
populateCategories();
renderDynamicFields();

// --- Day 2 (part 2): Fetch entries, calendar, filters & delete ---
const prevMonthBtn = document.getElementById("prev-month-btn");
const nextMonthBtn = document.getElementById("next-month-btn");
const monthLabel = document.getElementById("month-label");
const categoryFiltersEl = document.getElementById("category-filters");
const calendarGrid = document.getElementById("calendar-grid");
const selectedDateLabel = document.getElementById("selected-date-label");
const dayEntriesList = document.getElementById("day-entries-list");

let allEntries = [];
let activeFilter = "all";
let selectedDate = getTodayLocal();
let currentMonth = new Date();
currentMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1);

function formatDateKey(year, monthIndex, day) {
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

function getFilteredEntries() {
  if (activeFilter === "all") return allEntries;
  return allEntries.filter((entry) => entry.category === activeFilter);
}

function formatDetails(details) {
  if (!details || typeof details !== "object") return "";
  const parts = [];

  if (details.title) parts.push(details.title);
  if (details.summit) parts.push(details.summit);
  if (details.topic) parts.push(details.topic);
  if (details.language_name) parts.push(details.language_name);
  if (details.duration_min !== undefined) parts.push(`${details.duration_min} min`);
  if (details.pages !== undefined) parts.push(`${details.pages} pages`);
  if (details.distance_km !== undefined) parts.push(`${details.distance_km} km`);
  if (Array.isArray(details.muscles) && details.muscles.length > 0) {
    parts.push(details.muscles.join(", "));
  }
  if (details.top_weight_kg !== undefined) parts.push(`Top: ${details.top_weight_kg} kg`);
  if (details.rating !== undefined) parts.push(`${details.rating}/10`);
  if (details.finished_book === true) parts.push("Finished a book");

  return parts.join(" • ");
}

function renderFilterChips() {
  categoryFiltersEl.innerHTML = "";

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "chip filter-chip" + (activeFilter === "all" ? " active" : "");
  allBtn.textContent = "All";
  allBtn.addEventListener("click", () => {
    activeFilter = "all";
    renderFilterChips();
    renderCalendar();
    renderDayEntries();
    renderStats();
  });
  categoryFiltersEl.appendChild(allBtn);

  for (const [key, config] of Object.entries(CATEGORIES)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip filter-chip" + (activeFilter === key ? " active" : "");

    const dot = document.createElement("span");
    dot.className = "chip-dot";
    dot.style.backgroundColor = config.color;

    const label = document.createElement("span");
    label.textContent = config.label;

    btn.appendChild(dot);
    btn.appendChild(label);
    btn.addEventListener("click", () => {
      activeFilter = key;
      renderFilterChips();
      renderCalendar();
      renderDayEntries();
      renderStats();
    });

    categoryFiltersEl.appendChild(btn);
  }
}

function renderCalendar() {
  const year = currentMonth.getFullYear();
  const monthIndex = currentMonth.getMonth();
  const todayKey = getTodayLocal();

  monthLabel.textContent = currentMonth.toLocaleString("en-US", {
    month: "long",
    year: "numeric",
  });

  // Group filtered entries by date (YYYY-MM-DD)
  const categoriesByDate = {};
  for (const entry of getFilteredEntries()) {
    if (!categoriesByDate[entry.entry_date]) {
      categoriesByDate[entry.entry_date] = new Set();
    }
    categoriesByDate[entry.entry_date].add(entry.category);
  }

  calendarGrid.innerHTML = "";

  // Convert JS weekday (Sun=0..Sat=6) to Mon=0..Sun=6
  const firstDayOffset = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

  for (let i = 0; i < firstDayOffset; i++) {
    const emptyCell = document.createElement("div");
    emptyCell.className = "calendar-day empty";
    calendarGrid.appendChild(emptyCell);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = formatDateKey(year, monthIndex, day);
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "calendar-day";

    if (dateKey === todayKey) cell.classList.add("today");
    if (dateKey === selectedDate) cell.classList.add("selected");

    const dayNumber = document.createElement("span");
    dayNumber.textContent = String(day);
    cell.appendChild(dayNumber);

    const dotsDiv = document.createElement("div");
    dotsDiv.className = "dots";

    if (categoriesByDate[dateKey]) {
      const cats = Array.from(categoriesByDate[dateKey]).slice(0, 4);
      for (const cat of cats) {
        const dot = document.createElement("span");
        dot.className = "dot";
        dot.style.backgroundColor = CATEGORIES[cat]?.color || "#8b949e";
        dotsDiv.appendChild(dot);
      }
    }

    cell.appendChild(dotsDiv);
    cell.addEventListener("click", () => {
      selectedDate = dateKey;
      renderCalendar();
      renderDayEntries();
    });

    calendarGrid.appendChild(cell);
  }
}

function renderDayEntries() {
  const [y, m, d] = selectedDate.split("-").map(Number);
  const dateObj = new Date(y, m - 1, d);
  selectedDateLabel.textContent = dateObj.toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  dayEntriesList.innerHTML = "";
  const dayEntries = getFilteredEntries().filter((entry) => entry.entry_date === selectedDate);

  if (dayEntries.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = activeFilter === "all"
      ? "No entries for this day."
      : "No matching entries for this day.";
    dayEntriesList.appendChild(empty);
    return;
  }

  for (const entry of dayEntries) {
    const catConfig = CATEGORIES[entry.category];

    const item = document.createElement("article");
    item.className = "entry-item";

    const content = document.createElement("div");
    content.className = "entry-content";

    const titleRow = document.createElement("div");
    titleRow.className = "entry-category-row";

    const dot = document.createElement("span");
    dot.className = "chip-dot";
    dot.style.backgroundColor = catConfig?.color || "#8b949e";

    const catName = document.createElement("span");
    catName.textContent = catConfig?.label || entry.category;

    titleRow.appendChild(dot);
    titleRow.appendChild(catName);
    content.appendChild(titleRow);

    const metaText = formatDetails(entry.details);
    if (metaText) {
      const meta = document.createElement("div");
      meta.className = "entry-meta";
      meta.textContent = metaText;
      content.appendChild(meta);
    }

    if (entry.note) {
      const noteEl = document.createElement("div");
      noteEl.className = "entry-note-text";
      noteEl.textContent = entry.note;
      content.appendChild(noteEl);
    }

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-secondary btn-small btn-danger";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", () => deleteEntry(entry.id));

    item.appendChild(content);
    item.appendChild(deleteBtn);
    dayEntriesList.appendChild(item);
  }
}

async function loadEntries() {
  const { data, error } = await sb
    .from("entries")
    .select("*")
    .order("entry_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    showEntryMessage("Could not load entries: " + error.message, "error");
    return;
  }

  allEntries = data || [];
  renderCalendar();
  renderDayEntries();
  renderStats();
}

async function deleteEntry(entryId) {
  if (!confirm("Delete this entry?")) return;

  const { error } = await sb.from("entries").delete().eq("id", entryId);

  if (error) {
    showEntryMessage("Could not delete: " + error.message, "error");
    return;
  }

  allEntries = allEntries.filter((item) => item.id !== entryId);
  renderCalendar();
  renderDayEntries();
  renderStats();
}

prevMonthBtn.addEventListener("click", () => {
  currentMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1);
  renderCalendar();
  renderStats();
});

nextMonthBtn.addEventListener("click", () => {
  currentMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1);
  renderCalendar();
  renderStats();
});

renderFilterChips();

// --- Day 3 (part 1): Statistics & Chart.js ---
const statsPeriodButtons = document.querySelectorAll("#stats-period .chip");
const statEntriesEl = document.getElementById("stat-entries");
const statDaysEl = document.getElementById("stat-days");
const statMetricEl = document.getElementById("stat-metric");
const statMetricLabelEl = document.getElementById("stat-metric-label");
const statsChartTitle = document.getElementById("stats-chart-title");
const chartWrapper = document.getElementById("chart-wrapper");
const statsCanvas = document.getElementById("stats-chart");
const statsEmpty = document.getElementById("stats-empty");

let statsPeriod = "month";
let statsChart = null;

function getPeriodLabel() {
  if (statsPeriod === "all") return "All time";
  if (statsPeriod === "year") return String(currentMonth.getFullYear());
  return currentMonth.toLocaleString("en-US", { month: "long", year: "numeric" });
}

function getStatsPeriodEntries() {
  const filtered = getFilteredEntries();
  if (statsPeriod === "all") return filtered;

  const year = currentMonth.getFullYear();
  if (statsPeriod === "year") {
    return filtered.filter((entry) => entry.entry_date.startsWith(`${year}-`));
  }

  const month = String(currentMonth.getMonth() + 1).padStart(2, "0");
  return filtered.filter((entry) => entry.entry_date.startsWith(`${year}-${month}-`));
}

function getCategoryMetricConfig(categoryKey, entries) {
  if (categoryKey === "reading") {
    return { field: "pages", unit: "pages", label: "Pages read", isInt: true };
  }
  if (categoryKey === "running") {
    return { field: "distance_km", unit: "km", label: "Distance (km)", isInt: false };
  }
  if (categoryKey === "hiking") {
    const hasDistance = entries.some((entry) => entry.details?.distance_km !== undefined);
    if (hasDistance) {
      return { field: "distance_km", unit: "km", label: "Distance (km)", isInt: false };
    }
    return { field: null, unit: "hikes", label: "Hikes", isInt: true };
  }
  if (categoryKey === "movies") {
    return { field: null, unit: "movies", label: "Movies watched", isInt: true };
  }
  return { field: "duration_min", unit: "min", label: "Minutes", isInt: true };
}

function updateSummaryCards(entries) {
  statEntriesEl.textContent = String(entries.length);

  const uniqueDays = new Set(entries.map((entry) => entry.entry_date));
  statDaysEl.textContent = String(uniqueDays.size);

  if (activeFilter === "reading") {
    const totalPages = entries.reduce((sum, entry) => sum + (Number(entry.details?.pages) || 0), 0);
    statMetricLabelEl.textContent = "Pages";
    statMetricEl.textContent = String(Math.round(totalPages));
    return;
  }

  if (activeFilter === "running" || activeFilter === "hiking") {
    const totalKm = entries.reduce((sum, entry) => sum + (Number(entry.details?.distance_km) || 0), 0);
    statMetricLabelEl.textContent = "Distance";
    statMetricEl.textContent = `${totalKm.toFixed(1)} km`;
    return;
  }

  if (activeFilter === "movies") {
    const rated = entries.filter((entry) => entry.details?.rating !== undefined);
    statMetricLabelEl.textContent = "Avg rating";
    if (rated.length === 0) {
      statMetricEl.textContent = "—";
    } else {
      const avg = rated.reduce((sum, entry) => sum + Number(entry.details.rating), 0) / rated.length;
      statMetricEl.textContent = `${avg.toFixed(1)}/10`;
    }
    return;
  }

  const totalMin = entries.reduce((sum, entry) => sum + (Number(entry.details?.duration_min) || 0), 0);
  statMetricLabelEl.textContent = "Total min";
  statMetricEl.textContent = `${Math.round(totalMin)} min`;
}

function buildChartConfig(entries) {
  const periodLabel = getPeriodLabel();

  if (activeFilter === "all") {
    const counts = {};
    for (const entry of entries) {
      counts[entry.category] = (counts[entry.category] || 0) + 1;
    }

    const keys = Object.keys(CATEGORIES).filter((key) => counts[key] > 0);
    return {
      title: `Entries by category (${periodLabel})`,
      labels: keys.map((key) => CATEGORIES[key].label),
      values: keys.map((key) => counts[key]),
      colors: keys.map((key) => CATEGORIES[key].color),
      unit: "",
      isInt: true,
    };
  }

  const catConfig = CATEGORIES[activeFilter];
  const metric = getCategoryMetricConfig(activeFilter, entries);
  const extract = (entry) => (metric.field ? Number(entry.details?.[metric.field]) || 0 : 1);
  const roundValue = (val) => (metric.isInt ? Math.round(val) : Number(val.toFixed(1)));

  let labels = [];
  let values = [];

  if (statsPeriod === "month") {
    const year = currentMonth.getFullYear();
    const monthIndex = currentMonth.getMonth();
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

    labels = Array.from({ length: daysInMonth }, (_, i) => String(i + 1));
    values = new Array(daysInMonth).fill(0);

    for (const entry of entries) {
      const day = Number(entry.entry_date.split("-")[2]);
      values[day - 1] += extract(entry);
    }
  } else if (statsPeriod === "year") {
    labels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    values = new Array(12).fill(0);

    for (const entry of entries) {
      const month = Number(entry.entry_date.split("-")[1]);
      values[month - 1] += extract(entry);
    }
  } else {
    const byMonth = {};
    for (const entry of entries) {
      const monthKey = entry.entry_date.slice(0, 7);
      byMonth[monthKey] = (byMonth[monthKey] || 0) + extract(entry);
    }
    labels = Object.keys(byMonth).sort();
    values = labels.map((key) => byMonth[key]);
  }

  return {
    title: `${catConfig?.label || activeFilter} — ${metric.label} (${periodLabel})`,
    labels,
    values: values.map(roundValue),
    colors: catConfig?.color || "#3b82f6",
    unit: metric.unit,
    isInt: metric.isInt,
  };
}

function renderStats() {
  const entries = getStatsPeriodEntries();
  updateSummaryCards(entries);

  // Destroy previous chart instance before redrawing on the same canvas
  if (statsChart) {
    statsChart.destroy();
    statsChart = null;
  }

  if (entries.length === 0 || !window.Chart) {
    statsChartTitle.textContent = getPeriodLabel();
    chartWrapper.classList.add("hidden");
    statsEmpty.classList.remove("hidden");
    return;
  }

  const chartData = buildChartConfig(entries);
  statsChartTitle.textContent = chartData.title;
  chartWrapper.classList.remove("hidden");
  statsEmpty.classList.add("hidden");

  statsChart = new window.Chart(statsCanvas, {
    type: "bar",
    data: {
      labels: chartData.labels,
      datasets: [
        {
          data: chartData.values,
          backgroundColor: chartData.colors,
          borderRadius: 6,
          maxBarThickness: 36,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 200 },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => (chartData.unit ? `${ctx.parsed.y} ${chartData.unit}` : String(ctx.parsed.y)),
          },
        },
      },
      scales: {
        x: {
          ticks: { color: "#8b949e", maxRotation: 0, autoSkip: true },
          grid: { display: false },
        },
        y: {
          beginAtZero: true,
          ticks: {
            color: "#8b949e",
            precision: chartData.isInt ? 0 : undefined,
          },
          grid: { color: "rgba(48, 54, 61, 0.7)" },
        },
      },
    },
  });
}

for (const btn of statsPeriodButtons) {
  btn.addEventListener("click", () => {
    statsPeriod = btn.dataset.period;
    for (const other of statsPeriodButtons) {
      other.classList.toggle("active", other === btn);
    }
    renderStats();
  });
}

init();