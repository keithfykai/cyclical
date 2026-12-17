// Pure helpers for the Telegram coach: dates in Singapore time, link codes, weather lines and the
// message text. No network, no env. Messages use Telegram's HTML parse mode, so everything that
// came from the plan (written by the model) is escaped.

export const MAX_MESSAGE = 4096; // Telegram's limit for one message

const SGT_MS = 8 * 3600e3;
const DAY_MS = 24 * 3600e3;

/** The Singapore calendar date (YYYY-MM-DD) at `ms`, plus `addDays`. */
export function sgtDate(ms, addDays = 0) {
  return new Date(ms + SGT_MS + addDays * DAY_MS).toISOString().slice(0, 10);
}

/** "Thu 3 Dec" for a YYYY-MM-DD date. */
export function dayLabel(date) {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export const escapeHtml = (s) => String(s == null ? "" : s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

// ---------- Link codes ----------
// The /start parameter is "<uid>_<code>". Telegram allows up to 64 characters from [A-Za-z0-9_-].
// Firebase uids are 28 alphanumeric characters; the code is 22 base64url characters (16 random bytes).
const START_PARAM = /^([A-Za-z0-9]{1,40})_([A-Za-z0-9_-]{16,40})$/;

/** Split "/start <uid>_<code>" (or the bare parameter). Returns { uid, code } or null. */
export function parseStartParam(text) {
  const m = String(text || "").trim().match(/^(?:\/start(?:@\w+)?\s+)?(\S+)$/);
  if (!m) return null;
  const p = m[1].match(START_PARAM);
  return p && m[1].length <= 64 ? { uid: p[1], code: p[2] } : null;
}

/** The command in a message, e.g. "/today@MyBot extra" → "today". Null when it isn't a command. */
export function commandOf(text) {
  const m = String(text || "").trim().match(/^\/([a-z]+)(?:@\w+)?(?:\s|$)/i);
  return m ? m[1].toLowerCase() : null;
}

/** Compare two strings without returning early on the first difference. */
export function sameSecret(a, b) {
  a = String(a || ""); b = String(b || "");
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0 && a.length > 0;
}

// ---------- Weather ----------

/** The newest record's forecasts from data.gov.sg four-day-outlook data → [{ date, summary, temp }]. */
export function outlookDays(data) {
  const recs = (data && data.records) || [];
  const rec = recs.reduce((a, r) => (!a || new Date(r.updatedTimestamp || r.timestamp) > new Date(a.updatedTimestamp || a.timestamp) ? r : a), null);
  return ((rec && rec.forecasts) || []).map((f) => ({
    date: String(f.timestamp || "").slice(0, 10),
    summary: (f.forecast && (f.forecast.summary || f.forecast.text)) || "",
    temp: f.temperature && f.temperature.low != null ? `${f.temperature.low}–${f.temperature.high}°C` : "",
  }));
}

/** One line for `date` from outlookDays(), or "" when the outlook doesn't cover it. */
export function outlookLine(days, date) {
  const d = (days || []).find((x) => x.date === date);
  if (!d || !d.summary) return "";
  return `${weatherEmoji(d.summary)} ${d.summary}${d.temp ? `, ${d.temp}` : ""}`;
}

/** Island-wide lightning strikes in the newest data.gov.sg lightning record → { total, ground, at }. */
export function lightningNow(data) {
  const recs = (data && data.records) || [];
  const rec = recs.reduce((a, r) => (!a || new Date(r.datetime) > new Date(a.datetime) ? r : a), null);
  const readings = (rec && rec.item && rec.item.readings) || [];
  let ground = 0;
  for (const r of readings) if (String(r.type || r.text || "") === "G" || /ground/i.test(String(r.text || ""))) ground++;
  return { total: readings.length, ground, at: rec ? rec.datetime : null };
}

/** Same mapping as lib.js weatherEmoji, kept here so the Worker doesn't import the browser bundle. */
export function weatherEmoji(text) {
  const t = (text || "").toLowerCase();
  if (!t) return "❔";
  if (/thunder|storm/.test(t)) return "⛈️";
  if (/heavy (rain|showers)/.test(t)) return "🌧️";
  if (/shower|light rain|drizzle|passing/.test(t)) return "🌦️";
  if (/rain/.test(t)) return "🌧️";
  if (/haz|mist|fog/.test(t)) return "🌫️";
  if (/wind/.test(t)) return "💨";
  if (/partly cloudy/.test(t)) return "⛅";
  if (/cloudy|overcast/.test(t)) return "☁️";
  if (/fair|sunny|clear|warm/.test(t)) return "☀️";
  return "🌤️";
}

// ---------- Sessions ----------

const SPORT = { ride: ["🚴", "Ride"], run: ["🏃", "Run"], swim: ["🏊", "Swim"], brick: ["🚴🏃", "Brick"], strength: ["🏋️", "Strength"], rest: ["😴", "Rest"] };
const WHEN = { early_morning: "early morning", morning: "morning", evening: "evening" };

/** "60 km, 300 m climbing · 2 h 15 min · moderate · early morning" for one session. */
export function sessionSummary(s) {
  const parts = [];
  if ((s.sport === "ride" || s.sport === "run") && s.distance_km) parts.push(`${s.distance_km} km${s.sport === "ride" && s.elevation_m ? `, ${s.elevation_m} m climbing` : ""}`);
  if (s.sport === "brick") {
    const legs = [s.ride_km && `ride ${s.ride_km} km`, s.run_km && `run ${s.run_km} km`].filter(Boolean);
    if (legs.length) parts.push(legs.join(" + "));
  }
  if (s.sport === "swim" && s.swim_m) parts.push(`${s.swim_m} m`);
  if (s.duration_min) parts.push(duration(s.duration_min));
  const rideIn = s.indoor_ride === true && (s.sport === "ride" || s.sport === "brick");
  const runIn = s.indoor_run === true && (s.sport === "run" || s.sport === "brick");
  if (s.sport === "brick" && rideIn !== runIn) parts.push(rideIn ? "ride indoors" : "run indoors");
  else if (rideIn || runIn) parts.push("indoors");
  if (s.intensity) parts.push(String(s.intensity));
  if (WHEN[s.time_of_day]) parts.push(WHEN[s.time_of_day]);
  return parts.join(" · ");
}

function duration(min) {
  const m = Math.round(min), h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
}

/**
 * What the plan says for `date`: { kind: "sessions", sessions } for training, { kind: "rest" } when
 * the plan marks it as rest (or the plan's week covers the day but has nothing on it),
 * { kind: "stale" } when the plan has ended before `date`, or { kind: "none" } with no plan.
 */
export function dayPlan(plan, date) {
  // A plan with stored weeks (the app's plan history): use the week holding `date`, if any.
  if (plan && Array.isArray(plan.weeks)) {
    const week = plan.weeks.find((w) => {
      const dates = (w && Array.isArray(w.sessions) ? w.sessions : []).map((s) => s && s.date).filter(Boolean).sort();
      return dates.length && dates[0] <= date && date <= dates[dates.length - 1];
    });
    if (week) return dayPlan({ ...week, weeks: undefined }, date);
  }
  const all = (plan && Array.isArray(plan.sessions) ? plan.sessions : []).filter((s) => s && s.date && s.sport);
  if (!all.length) return { kind: "none" };
  const today = all.filter((s) => s.date === date);
  const training = today.filter((s) => s.sport !== "rest");
  if (training.length) return { kind: "sessions", sessions: training };
  if (today.length) return { kind: "rest" };
  const last = all.map((s) => s.date).sort().pop();
  const first = (plan.week_start && /^\d{4}-\d{2}-\d{2}$/.test(plan.week_start) ? plan.week_start : all.map((s) => s.date).sort()[0]);
  if (date > last) return { kind: "stale" };
  if (date < first) return { kind: "none" };
  return { kind: "rest" };
}

/**
 * The Telegram message (HTML) for one day. `when` is "Today" or "Tomorrow".
 * Returns null when there's nothing to say (no plan, or a stale plan when `quietIfStale`).
 */
export function dayMessage({ plan, date, when = "Today", outlook = "", lightning = null, appUrl = "" }) {
  const day = dayPlan(plan, date);
  const head = `<b>${escapeHtml(when)}, ${escapeHtml(dayLabel(date))}</b>`;
  const link = appUrl ? `\n\n<a href="${escapeHtml(appUrl)}">Open Cyclical</a>` : "";
  if (day.kind === "none") return `${head}\nThere's no session in your plan for this day. Ask the AI Coach for a plan in the app.${link}`;
  if (day.kind === "stale") return `${head}\nYour training plan has ended. Ask the AI Coach for next week's plan.${link}`;
  if (day.kind === "rest") return `${head}\n😴 Rest day. Easy walking, stretching and sleep count as training today.${outlook ? `\n\n${escapeHtml(outlook)}` : ""}${link}`;

  const blocks = day.sessions.map((s) => {
    const [icon, name] = SPORT[s.sport] || ["•", s.sport];
    const title = s.title && s.title.toLowerCase() !== s.sport ? s.title : name;
    const sum = sessionSummary(s);
    return `${icon} <b>${escapeHtml(title)}</b>${sum ? `\n${escapeHtml(sum)}` : ""}${s.details ? `\n${escapeHtml(s.details)}` : ""}`;
  });
  const wx = [];
  const inside = day.sessions.every((s) => (s.sport === "ride" && s.indoor_ride) || (s.sport === "run" && s.indoor_run) || (s.sport === "brick" && s.indoor_ride && s.indoor_run));
  if (inside) { outlook = ""; lightning = null; } // the weather doesn't matter
  if (outlook) wx.push(escapeHtml(outlook));
  if (lightning && lightning.total > 0) wx.push(`⚡ Lightning right now: ${lightning.total} strike${lightning.total === 1 ? "" : "s"} across Singapore. Wait for it to clear before heading out.`);
  const tail = (wx.length ? `\n\n${wx.join("\n")}` : "") + link;
  let body = blocks.join("\n\n");
  const room = MAX_MESSAGE - head.length - tail.length - 4;
  if (body.length > room) body = body.slice(0, room - 1).replace(/&[a-z]*$/i, "") + "…";
  return `${head}\n${body}${tail}`;
}

export const HELP_TEXT =
  "I'm your Cyclical coach. Every morning at about 5:30 I send the day's session from your plan.\n\n" +
  "/today: today's session\n/tomorrow: tomorrow's session\n/stop: stop the messages and unlink this chat";

export const NOT_LINKED_TEXT =
  "This chat isn't linked to an account yet. In the app, sign in, open your account and tap Connect Telegram.";
