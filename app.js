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
  } else {
    appView.classList.add("hidden");
    authView.classList.remove("hidden");
    userEmailEl.textContent = "";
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

init();