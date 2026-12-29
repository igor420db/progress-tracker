export function getTodayLocal() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatDateKey(year, monthIndex, day) {
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

export function parseDateKey(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function formatLongDate(dateKey) {
  return parseDateKey(dateKey).toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function formatShortDate(dateKey) {
  return parseDateKey(dateKey).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export function formatRating(rating) {
  if (rating === null || rating === undefined || rating === "") return "";
  const num = Number(rating);
  if (Number.isNaN(num)) return "";
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}

// ISO-8601 week (Monday-Sunday) using UTC midnight to avoid DST shifts
export function getISOWeekInfo(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  const thursday = new Date(dt);
  thursday.setUTCDate(dt.getUTCDate() + 4 - dayNum);

  const isoYear = thursday.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const isoWeek = Math.ceil(((thursday - yearStart) / 86400000 + 1) / 7);

  const monday = new Date(dt);
  monday.setUTCDate(dt.getUTCDate() - (dayNum - 1));
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  const toKey = (obj) => obj.toISOString().slice(0, 10);
  return {
    isoYear,
    isoWeek,
    weekStart: toKey(monday),
    weekEnd: toKey(sunday),
    key: `${isoYear}-W${String(isoWeek).padStart(2, "0")}`,
  };
}