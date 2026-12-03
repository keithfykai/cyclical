// Upcoming races for the profile's race picker, rebuilt once a day by the cron and kept in KV.
//
// Sources:
// - Triathlon Singapore's calendar of events (robots.txt allows it), read through its WordPress
//   REST API and parsed from the calendar table.
// - races-curated.json: races added by hand from official race pages, e.g. IRONMAN and 70.3
//   events. IRONMAN's terms don't allow automated copying of its race listings, so those are
//   never fetched automatically.
import curated from "./races-curated.json" with { type: "json" };

const TSG_URL = "https://www.triathlonsingapore.org/wp-json/wp/v2/pages?slug=calendar-of-events&_fields=content,link";
const KV_KEY = "races:v1";
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

const strip = (html) => String(html)
  .replace(/<[^>]+>/g, " ")
  .replace(/&#8211;|&ndash;/g, "–").replace(/&amp;/g, "&").replace(/&#8217;|&rsquo;/g, "’").replace(/&nbsp;|&#160;/g, " ")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/\s+/g, " ").trim();

/** "24 January 2027" or "10-11 April 2027" → "2027-01-24" / "2027-04-10"; anything else → null. */
export function parseRaceDate(text) {
  const m = String(text).trim().match(/^(\d{1,2})(?:\s*[-–]\s*\d{1,2})?\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toLowerCase());
  if (month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** Sport from a format like "Swim – Bike – Run". */
export function formatSport(text) {
  const t = String(text).toLowerCase();
  const swim = t.includes("swim"), bike = t.includes("bike"), run = t.includes("run");
  if (swim && bike && run) return "triathlon";
  if (bike && run) return "duathlon";
  if (swim && run) return "aquathlon";
  return "other";
}

/** The profile's race_type for a race, when its name makes the distance clear. */
export function raceTypeFor(name) {
  const n = String(name).toLowerCase();
  if (/70\.3|half ironman/.test(n)) return "70.3";
  if (/\bironman\b/.test(n)) return "ironman";
  if (/\bsprint\b/.test(n)) return "sprint";
  if (/\b(olympic|standard)\b/.test(n)) return "olympic";
  return null;
}

/**
 * Rows of Triathlon Singapore's calendar tables → upcoming races (today or later), without
 * TBC dates or repeated rows.
 */
export function parseTsgCalendar(html, today) {
  const out = [];
  const seen = new Set();
  for (const row of String(html).match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []) {
    const cells = [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => m[1]);
    if (cells.length < 3) continue;
    const date = parseRaceDate(strip(cells[0]));
    if (!date || date < today) continue;
    const name = strip(cells[1]);
    const link = (cells[3] && (cells[3].match(/href="(https:\/\/[^"]+)"/) || [])[1]) || null;
    const key = `${date}|${name.toLowerCase()}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `tsg-${date}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`.slice(0, 90),
      name, date, sport: formatSport(strip(cells[2] || "")), race_type: raceTypeFor(name),
      location: "Singapore", country: "SG", url: link, source: "Triathlon Singapore",
    });
  }
  return out;
}

/** Curated entries that are well formed and upcoming. */
export function upcomingCurated(list, today) {
  return (Array.isArray(list) ? list : [])
    .filter((r) => r && typeof r.name === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date || "") && r.date >= today)
    .map((r) => ({
      id: String(r.id || `cur-${r.date}-${r.name}`).slice(0, 90),
      name: r.name.slice(0, 120), date: r.date, sport: r.sport || "triathlon",
      race_type: r.race_type || raceTypeFor(r.name), location: r.location || "", country: r.country || "",
      url: typeof r.url === "string" && r.url.startsWith("https://") ? r.url : null, source: r.source || "Official race page",
    }));
}

const sgToday = (now = Date.now()) => new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });

/** Fetch every source and merge, nearest race first. A failing source is noted, not fatal. */
export async function buildRaceList(now = Date.now(), fetchImpl = fetch) {
  const today = sgToday(now);
  const notes = [];
  let tsg = [];
  try {
    const r = await fetchImpl(TSG_URL, { headers: { "user-agent": "iloveyou3000man-race-list/1.0 (+https://cyclical-ten.vercel.app)" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const pages = await r.json();
    tsg = parseTsgCalendar((pages[0] && pages[0].content && pages[0].content.rendered) || "", today);
  } catch (err) {
    notes.push(`Triathlon Singapore calendar unavailable: ${err.message}`);
  }
  const races = [...upcomingCurated(curated, today), ...tsg].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return { updated: new Date(now).toISOString(), today, races, notes, sources: ["Triathlon Singapore calendar of events", "Curated official race pages"] };
}

/** Cron: rebuild and store. Keeps yesterday's list if every source failed. */
export async function refreshRaces(env, now = Date.now()) {
  if (!env.RACES) return null;
  const list = await buildRaceList(now);
  if (!list.races.length && list.notes.length) {
    const old = await env.RACES.get(KV_KEY, "json");
    if (old) return old;
  }
  await env.RACES.put(KV_KEY, JSON.stringify(list));
  return list;
}

/** GET /races: the stored list (built on first use), without races that have passed since. */
export async function racesResponse(env, headers) {
  let list = env.RACES ? await env.RACES.get(KV_KEY, "json") : null;
  if (!list) list = env.RACES ? await refreshRaces(env) : await buildRaceList();
  const today = sgToday();
  const body = { ...list, races: (list.races || []).filter((r) => r.date >= today) };
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600", ...headers },
  });
}
