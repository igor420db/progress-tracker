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

init();