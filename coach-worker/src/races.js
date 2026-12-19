// Every item: { id, name, date, sport ("triathlon" | "duathlon" | "aquathlon" | "run" | "ride" |
// "swim" | "other"), race_type (the profile's enum, or null when unclear), distance_km (or null),
// location, country (ISO 3166-1 alpha-2, e.g. "SG", "JP", or ""), url, source }. Curated items
// may also carry course_notes (<= 300 chars) and bike_elevation_m (0-5000).
//
// Upcoming races (today in Singapore up to a year ahead) for the profile's race list, rebuilt
// every day at Singapore midnight by the cron and kept in KV.
//
// Sources:
// - Triathlon Singapore's calendar of events (robots.txt allows it), read through its WordPress
//   REST API and parsed from the calendar table.
// - races-curated.json: races added by hand from official race pages, e.g. IRONMAN and 70.3
//   events, and running, cycling and open-water races checked on the organiser's own page. IRONMAN's terms don't allow automated copying of its race listings, so those are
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

/** Sport from a format like "Swim – Bike – Run" (or a single sport: "Run", "Bike", "Swim"). */
export function formatSport(text) {
  const t = String(text).toLowerCase();
  const swim = t.includes("swim"), bike = /bike|cycl|ride/.test(t), run = t.includes("run");
  if (swim && bike && run) return "triathlon";
  if (bike && run) return "duathlon";
  if (swim && run) return "aquathlon";
  if (run && !swim && !bike) return "run";
  if (bike && !swim && !run) return "ride";
  if (swim && !bike && !run) return "swim";
  return "other";
}

const MULTISPORT = new Set(["triathlon", "duathlon", "aquathlon"]);
/** Every race item's sport is one of these. */
export const SPORTS = new Set([...MULTISPORT, "run", "ride", "swim", "other"]);
// Fixed distances (km) for the running race types.
export const RACE_KM = { "5k": 5, "10k": 10, half_marathon: 21.0975, marathon: 42.195 };
const RUN_TYPES = new Set(["5k", "10k", "half_marathon", "marathon", "ultra"]);
const TRI_TYPES = new Set(["sprint", "olympic", "70.3", "ironman"]);
const RACE_TYPES = new Set([...TRI_TYPES, ...RUN_TYPES, "ride", "swim"]);

/** The race sport for a profile race_type (see the app's contract), or null. */
export function sportForRaceType(type) {
  if (TRI_TYPES.has(type)) return "triathlon";
  if (RUN_TYPES.has(type)) return "run";
  if (type === "ride" || type === "swim") return type;
  return null;
}

/** A distance in km within the profile's limits (0.4–400), or null. */
export function cleanKm(v) {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0.4 || n > 400) return null;
  return Math.round(n * 1000) / 1000;
}

/** Triathlon race_type from a name (multisport only). */
function triTypeFor(n) {
  if (/70\.3|half ironman/.test(n)) return "70.3";
  if (/\bironman\b/.test(n)) return "ironman";
  if (/\bsprint\b/.test(n)) return "sprint";
  if (/\bolympic\b|\bstandard\b(?!\s+chartered)/.test(n)) return "olympic";
  return null;
}

/** Running race_type from a name, or null. Ultra first: "ultra marathon" contains "marathon". */
function runTypeFor(n) {
  if (/\bultra|\b(50|56|60|75|80|100|160)\s?k(m)?\b|\b(50|100)\s?mi(le)?s?\b/.test(n)) return "ultra";
  if (/half[\s-]?marathon|\b21(\.1|\.0975)?\s?k(m)?\b/.test(n)) return "half_marathon";
  if (/marathon|\b42(\.2|\.195)?\s?k(m)?\b/.test(n)) return "marathon";
  if (/\b10\s?k(m)?\b/.test(n)) return "10k";
  if (/\b5\s?k(m)?\b/.test(n)) return "5k";
  return null;
}

const RIDE_WORDS = /gran\s?fondo|granfondo|medio\s?fondo|sportive|cyclosportive|time trial|\bcycl(e|ing)\b|\bbike ride\b|\bride\b|\bvelo\b|tour de/;
const SWIM_WORDS = /open[\s-]?water|\bows\b|\bswim\b|\bswimming\b|\bmarathon swim/;

/** "160 km" / "100K" / "1500 m" in a name → km (metres only for swims), or null. */
function nameKm(n, sport) {
  const km = n.match(/(?<![\d.t])(\d{1,3}(?:\.\d+)?)\s?(km|k)\b/);
  if (km) return cleanKm(Number(km[1]));
  if (sport === "swim") {
    const m = n.match(/(?<![\d.])(\d{3,5})\s?m\b/);
    if (m) return cleanKm(Number(m[1]) / 1000);
  }
  return null;
}

/**
 * Sport, race_type and distance from a race's name and (optional) format, when they're clear.
 * Multisport races keep their triathlon race_type rules; running, cycling and swim events get
 * the contract's race types. Unknown parts are null.
 */
export function inferRace(name, format = "") {
  const n = String(name || "").toLowerCase();
  let sport = format ? formatSport(format) : "other";
  if (sport === "other") {
    if (/swim\s?run/.test(n)) sport = "other";
    else if (/triathlon|ironman|70\.3|\bt100\b/.test(n)) sport = "triathlon";
    else if (/duathlon/.test(n)) sport = "duathlon";
    else if (/aquathlon/.test(n)) sport = "aquathlon";
    else if (SWIM_WORDS.test(n) && !/\brun/.test(n)) sport = "swim";
    else if (RIDE_WORDS.test(n) && !/\brun/.test(n)) sport = "ride";
    else if (runTypeFor(n) || /\brun\b|\brunning\b|\btrail\b/.test(n)) sport = "run";
  }
  if (MULTISPORT.has(sport)) return { sport, race_type: sport === "triathlon" ? triTypeFor(n) : null, distance_km: null };
  if (sport === "run") {
    const race_type = runTypeFor(n);
    const distance_km = race_type && RACE_KM[race_type] ? RACE_KM[race_type] : nameKm(n, sport);
    return { sport, race_type, distance_km };
  }
  if (sport === "ride" || sport === "swim") return { sport, race_type: sport, distance_km: nameKm(n, sport) };
  return { sport, race_type: null, distance_km: null };
}

/** The profile's race_type for a race, when its name makes the distance clear. */
export function raceTypeFor(name) {
  const n = String(name).toLowerCase();
  return triTypeFor(n) || inferRace(name).race_type;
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
    const fmt = strip(cells[2] || "");
    const inf = inferRace(name, fmt);
    out.push({
      id: `tsg-${date}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`.slice(0, 90),
      name, date, sport: inf.sport, race_type: MULTISPORT.has(inf.sport) ? triTypeFor(name.toLowerCase()) : inf.race_type,
      distance_km: inf.distance_km, location: "Singapore", country: "SG", url: link, source: "Triathlon Singapore",
    });
  }
  return out;
}

/** How far ahead the race list reaches, in days. */
export const WINDOW_DAYS = 365;

/** A YYYY-MM-DD date plus n days. */
export function addDays(date, n) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

/** Whether a race falls between today and WINDOW_DAYS ahead (both inclusive). */
export function inWindow(r, today) {
  return !!r && typeof r.date === "string" && r.date >= today && r.date <= addDays(today, WINDOW_DAYS);
}

/** An ISO 3166-1 alpha-2 country code ("jp" → "JP"), or "". */
export function cleanCountry(v) {
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{2}$/.test(c) ? c : "";
}

/** Course notes: trimmed, at most 300 characters, or "". */
export function cleanCourseNotes(v) {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 300).trim() : "";
}

/** Bike elevation gain in metres (0-5000, rounded), or null. */
export function cleanElevation(v) {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 5000) return null;
  return Math.round(v);
}

/** Curated entries that are well formed and within the window (today to a year ahead). */
export function upcomingCurated(list, today) {
  return (Array.isArray(list) ? list : [])
    .filter((r) => r && typeof r.name === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date || "") && inWindow(r, today))
    .map((r) => {
      const race_type = RACE_TYPES.has(r.race_type) ? r.race_type
        : MULTISPORT.has(r.sport) ? triTypeFor(r.name.toLowerCase()) : raceTypeFor(r.name);
      const sport = SPORTS.has(r.sport) ? r.sport : sportForRaceType(race_type) || "triathlon";
      return {
        id: String(r.id || `cur-${r.date}-${r.name}`).slice(0, 90),
        name: r.name.slice(0, 120), date: r.date, sport, race_type,
        distance_km: cleanKm(r.distance_km) ?? (RACE_KM[race_type] || null),
        location: typeof r.location === "string" ? r.location.slice(0, 120) : "", country: cleanCountry(r.country),
        url: typeof r.url === "string" && r.url.startsWith("https://") ? r.url : null, source: r.source || "Official race page",
        course_notes: cleanCourseNotes(r.course_notes), bike_elevation_m: cleanElevation(r.bike_elevation_m),
      };
    });
}

export const sgToday = (now = Date.now()) => new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });

const SGT_OFFSET_S = 8 * 3600; // Singapore has no daylight saving

/** Seconds from now until the next 00:00 in Singapore (1 to 86400). */
export function secondsToSgMidnight(now = Date.now()) {
  const intoDay = Math.floor(now / 1000 + SGT_OFFSET_S) % 86400;
  return 86400 - intoDay;
}

/** Cache lifetime for GET /races: an hour at most, and never past Singapore midnight. */
export function racesMaxAge(now = Date.now()) {
  return Math.min(3600, secondsToSgMidnight(now));
}

/** Fetch every source and merge, nearest race first. A failing source is noted, not fatal. */
export async function buildRaceList(now = Date.now(), fetchImpl = fetch, curatedList = curated) {
  const today = sgToday(now);
  const notes = [];
  let tsg = [];
  try {
    const r = await fetchImpl(TSG_URL, { headers: { "user-agent": "cyclical-race-list/1.0 (+https://cyclical-ten.vercel.app)" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const pages = await r.json();
    tsg = parseTsgCalendar((pages[0] && pages[0].content && pages[0].content.rendered) || "", today);
  } catch (err) {
    notes.push(`Triathlon Singapore calendar unavailable: ${err.message}`);
  }
  const races = [...upcomingCurated(curatedList, today), ...tsg.filter((r) => inWindow(r, today))].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return { updated: new Date(now).toISOString(), today, races, notes, sources: ["Triathlon Singapore calendar of events", "Curated official race pages"] };
}

/**
 * Cron: rebuild and store. When the Triathlon Singapore calendar fails, its upcoming races from
 * the stored list are kept (the curated list is always available, so it can't stand in for them).
 */
export async function refreshRaces(env, now = Date.now(), fetchImpl = fetch) {
  if (!env.RACES) return null;
  const list = await buildRaceList(now, fetchImpl);
  if (list.notes.length) {
    const old = await env.RACES.get(KV_KEY, "json");
    const keep = ((old && old.races) || []).filter((r) => r.source === "Triathlon Singapore" && inWindow(r, list.today));
    if (old && !keep.length && !list.races.length) return old;
    list.races = [...list.races, ...keep].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  }
  await env.RACES.put(KV_KEY, JSON.stringify(list));
  return list;
}

/**
 * Backup run (the morning cron): rebuild only when the stored list wasn't built today in
 * Singapore, e.g. because the midnight run failed. Returns the new list, or null when skipped.
 */
export async function refreshRacesIfStale(env, now = Date.now(), fetchImpl = fetch) {
  if (!env.RACES) return null;
  const old = await env.RACES.get(KV_KEY, "json");
  // Rebuild unless today's list is already stored and complete (a midnight run whose Triathlon
  // Singapore fetch failed left notes: try again).
  if (old && old.today === sgToday(now) && !(old.notes && old.notes.length)) return null;
  return refreshRaces(env, now, fetchImpl);
}

/**
 * GET /races: the stored list (built on first use), trimmed to today up to a year ahead (a stored
 * list ages during the day). Cached for an hour at most, and never past Singapore midnight.
 */
export async function racesResponse(env, headers, now = Date.now()) {
  let list = env.RACES ? await env.RACES.get(KV_KEY, "json") : null;
  // With storage, only the crons build the list, so public requests can't make the Worker scrape
  // the race sites on demand. Without storage (local tests), build it here.
  if (!list && env.RACES) throw new Error("race list not built yet");
  if (!list) list = await buildRaceList(now);
  const today = sgToday(now);
  const body = { ...list, today, races: (list.races || []).filter((r) => inWindow(r, today)) };
  // A list built on an earlier day (the midnight rebuild is late or still running) is cached only
  // briefly, so the new day's list shows up within a minute rather than an hour.
  const maxAge = list.today && list.today < today ? 60 : racesMaxAge(now);
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "cache-control": `public, max-age=${maxAge}`, ...headers },
  });
}
