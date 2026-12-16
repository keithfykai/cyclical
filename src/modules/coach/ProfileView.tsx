// The coach's My profile tab (coach.js renderProfile, the race picker and the profile form).
// The form is uncontrolled, as before: it's read with FormData on submit, and remounted (key)
// wherever the original re-rendered the tab, so typing isn't lost to unrelated re-renders.
import { useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import * as L from "../../lib/index.ts";
import type { Methodology, RaceType } from "../../lib/index.ts";
import type { CoachEngine, Race } from "./coachEngine.ts";
import { todaySG } from "./appContext.ts";
import { EXPERIENCE_LABEL, METHOD_ABOUT, METHOD_LABEL, PHASE_LABEL, RACE_GROUPS, RACE_LABEL, SWIM_LABEL, raceDay, sgDate, shortDay } from "./labels.ts";
import { RACE_FILTER_LABEL, raceCourseFields, raceFields, raceInFilter } from "./races.ts";
import type { RaceFilter } from "./races.ts";
import { PlanCard, WeekList } from "./PlanCard.tsx";
import { SeasonCard } from "./SeasonCard.tsx";
import { RaceList } from "./RaceList.tsx";

export function ProfileView({ engine, hidden }: { engine: CoachEngine; hidden: boolean }) {
  const s = engine.s;
  const p = s.profile || {};
  const ph = L.trainingPhase(p.race_date, todaySG());
  const raceDate = p.race_date ? sgDate(p.race_date, { weekday: "short", day: "numeric", month: "long", year: "numeric" }) : "";
  const raceKm = L.raceDistanceKm(p);
  const raceType = p.race_type
    ? `${RACE_LABEL[p.race_type]}${raceKm != null && (p.race_type === "ultra" || p.race_type === "ride" || p.race_type === "swim" || p.race_distance_km != null) ? ` (${raceKm} km)` : ""}`
    : "";
  const plan = engine.currentPlan;
  const pr = plan && plan.sessions.length ? L.planProgress(plan) : null;
  const pct = pr && pr.total ? Math.round((pr.done / pr.total) * 100) : 0;

  return (
    <div className="coach-view coach-profile" id="coachProfileView" role="tabpanel" aria-labelledby="coachTabProfile" hidden={hidden}>
      {hidden ? null : (
        <>
          <section className="pf-race">
            <p className="pf-eyebrow">{p.name ? `${p.name} is training for` : "Training for"}</p>
            <h3>{p.race_name || raceType || "No race set yet"}</h3>
            <p className="pf-sub">{[raceDate, p.race_name && raceType].filter(Boolean).join(" · ")}</p>
            {ph ? (
              <p className="pf-count">
                {ph.phase === "done" ? "Race done. Well raced!" : <><b>{ph.days < 7 ? ph.days : ph.weeks}</b> {ph.days < 7 ? "days" : "weeks"} to go · {PHASE_LABEL[ph.phase]}</>}
              </p>
            ) : null}
            {p.race_location || p.race_url ? (
              <p className="pf-sub">
                {p.race_location ? `📍 ${p.race_location}` : ""}
                {p.race_url ? <>{p.race_location ? " · " : ""}<a href={p.race_url} target="_blank" rel="noopener">Race website ↗</a></> : null}
              </p>
            ) : null}
            {p.goal ? <p className="pf-goal">🎯 {p.goal}</p> : null}
            {p.methodology ? <p className="pf-goal">📈 {METHOD_LABEL[p.methodology]}</p> : null}
          </section>

          <SeasonCard engine={engine} />

          {plan && pr ? (
            <section className="pf-section">
              <div className="pf-head">
                <h3>Training plan</h3>
                <span>{plan.week_start && plan.week_start > todaySG() ? "Starts " + shortDay(plan.week_start) + " · " : ""}{pr.done} of {pr.total} sessions done</span>
                <button
                  type="button" className="link-btn pf-clear"
                  onClick={() => {
                    if (window.confirm(`Clear "${plan.title || "your training plan"}"${engine.weeks.length > 1 ? ` and ${engine.weeks.length - 1} other stored week${engine.weeks.length > 2 ? "s" : ""}` : ""}? The coach, Today card and calendar will stop using it. You can ask the coach for a new plan any time.`)) engine.clearPlan();
                  }}
                >
                  Clear plan
                </button>
              </div>
              <div className="pf-bar" role="progressbar" aria-valuemin={0} aria-valuemax={pr.total} aria-valuenow={pr.done} aria-label="Sessions done"><i style={{ width: `${pct}%` }} /></div>
              <PlanCard engine={engine} plan={plan} source="current" />
              <WeekList engine={engine} current={plan} />
            </section>
          ) : (
            <section className="pf-section">
              <div className="pf-head"><h3>Training plan</h3></div>
              <p className="pf-empty">No plan yet. The coach will put your week here.</p>
              <button type="button" className="primary pf-ask" data-ask="Plan my training week" onClick={() => engine.ask("Plan my training week")}>Ask the coach for a plan</button>
            </section>
          )}

          <section className="pf-section">
            <div className="pf-head"><h3>About you</h3><span>The coach reads this every chat</span></div>
            <ProfileForm key={engine.profileKey} engine={engine} />
            <p className="coach-note">Saved in this browser, and to your account when you’re signed in.</p>
          </section>
        </>
      )}
    </div>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="pf-field">
      <label htmlFor={`pf-${id}`}>{label}</label>
      {children}
      {hint ? <small>{hint}</small> : null}
    </div>
  );
}

function Options({ labels, blank }: { labels: Record<string, string>; blank?: string }) {
  return (
    <>
      {blank ? <option value="">{blank}</option> : null}
      {Object.entries(labels).map(([k, v]) => <option value={k} key={k}>{v}</option>)}
    </>
  );
}

function ProfileForm({ engine }: { engine: CoachEngine }) {
  const p = engine.s.profile || {};
  const formRef = useRef<HTMLFormElement>(null);
  const [method, setMethod] = useState<"" | Methodology>(p.methodology || "");
  const [raceType, setRaceType] = useState<"" | RaceType>(p.race_type || "");
  const raceSport = L.raceSport(raceType);
  const longDays = new Set(p.long_days || []);
  const num = (id: keyof typeof p, min: number, max: number, step = 1) => (
    <input id={`pf-${id}`} name={id} type="number" inputMode="decimal" min={min} max={max} step={step} defaultValue={(p[id] as number | undefined) ?? ""} />
  );

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const val = (k: string) => (f.get(k) ?? "").toString().trim();
    const numOrClear = (k: string) => (val(k) === "" ? "" : +val(k));
    engine.saveProfile({
      name: val("name"), race_name: val("race_name"), race_type: val("race_type"), race_distance_km: numOrClear("race_distance_km"), race_date: val("race_date"), goal: val("goal"),
      race_location: val("race_location"), race_url: val("race_url"),
      race_course: val("race_course"), race_bike_elevation_m: numOrClear("race_bike_elevation_m"),
      methodology: val("methodology"), age: numOrClear("age"),
      experience: val("experience"), weekly_hours: numOrClear("weekly_hours"), long_ride_km: numOrClear("long_ride_km"),
      long_run_km: numOrClear("long_run_km"), swim_level: val("swim_level"), rest_day: val("rest_day"), long_days: f.getAll("long_days"),
      ftp_w: numOrClear("ftp_w"), run_threshold_pace: val("run_threshold_pace"), swim_css_per_100m: val("swim_css_per_100m"),
      max_hr: numOrClear("max_hr"), indoor_trainer: f.get("indoor_trainer") === "on", injuries: val("injuries"), notes: val("notes"),
    });
  };

  return (
    <form id="pfForm" className="pf-form" noValidate ref={formRef} onSubmit={onSubmit}>
      <fieldset>
        <legend>Race</legend>
        <RacePicker engine={engine} formRef={formRef} onPick={setRaceType} />
        {/* Filled by the race picker. Not type="hidden": React re-applies a hidden input's defaultValue
            on every render, which wiped a picked race's location and URL when its race type changed. */}
        <input type="text" hidden readOnly tabIndex={-1} aria-hidden="true" name="race_location" defaultValue={p.race_location || ""} />
        <input type="text" hidden readOnly tabIndex={-1} aria-hidden="true" name="race_url" defaultValue={p.race_url || ""} />
        <Field id="name" label="Your first name"><input id="pf-name" name="name" defaultValue={p.name ?? ""} maxLength={60} autoComplete="given-name" /></Field>
        <Field id="race_name" label="Race name"><input id="pf-race_name" name="race_name" defaultValue={p.race_name ?? ""} maxLength={80} placeholder="e.g. IRONMAN 70.3 Bintan or Sundown Marathon" /></Field>
        <Field id="race_type" label="Race type">
          <select id="pf-race_type" name="race_type" defaultValue={p.race_type ?? ""} onChange={(e) => setRaceType(e.target.value as "" | RaceType)}>
            <option value="">Choose…</option>
            {RACE_GROUPS.map((g) => (
              <optgroup label={g.label} key={g.label}>
                {g.types.map((t) => <option value={t} key={t}>{RACE_LABEL[t]}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>
        {/* Always rendered (only hidden), so a saved distance isn't cleared and the picker can fill it. */}
        <div className="pf-field" hidden={!raceSport || raceSport === "triathlon"} style={!raceSport || raceSport === "triathlon" ? { display: "none" } : undefined}>
          <label htmlFor="pf-race_distance_km">Race distance (km)</label>
          {num("race_distance_km", 0.4, 400, 0.1)}
          <small>{raceType === "ultra" || raceType === "ride" || raceType === "swim"
            ? `Needed to predict your time${raceType === "ultra" ? " (50 km if blank)" : ""}`
            : raceType && raceType !== "none" ? "Optional: only if it isn’t the standard distance" : ""}</small>
        </div>
        <Field id="race_date" label="Race date"><input id="pf-race_date" name="race_date" type="date" defaultValue={p.race_date || ""} /></Field>
        <div className="pf-field pf-wide">
          <label htmlFor="pf-race_course">Course notes</label>
          <textarea id="pf-race_course" name="race_course" rows={2} maxLength={400} defaultValue={p.race_course || ""} placeholder="e.g. Hilly bike, sea swim around 20°C" />
          <small>The coach uses these facts and never invents course details</small>
        </div>
        <Field id="race_bike_elevation_m" label="Bike climbing (m)" hint="Total on the race course">{num("race_bike_elevation_m", 0, 5000, 10)}</Field>
        <Field id="goal" label="Goal"><input id="pf-goal" name="goal" defaultValue={p.goal ?? ""} maxLength={120} placeholder="e.g. Finish strong, or sub 6 hours" /></Field>
      </fieldset>
      <fieldset>
        <legend>Training</legend>
        <div className="pf-field pf-wide">
          <label htmlFor="pf-methodology">Training approach</label>
          <select id="pf-methodology" name="methodology" defaultValue={p.methodology ?? ""} onChange={(e) => setMethod(e.target.value as "" | Methodology)}>
            <Options labels={METHOD_LABEL} blank="Let the coach decide" />
          </select>
          <small id="pf-method-about">{METHOD_ABOUT[method] || ""}</small>
        </div>
        <Field id="experience" label="Experience"><select id="pf-experience" name="experience" defaultValue={p.experience ?? ""}><Options labels={EXPERIENCE_LABEL} blank="Choose…" /></select></Field>
        <Field id="age" label="Age" hint="For heart-rate targets">{num("age", 14, 90)}</Field>
        <Field id="weekly_hours" label="Hours a week">{num("weekly_hours", 1, 40, 0.5)}</Field>
        <Field id="long_ride_km" label="Longest recent ride (km)">{num("long_ride_km", 0, 400)}</Field>
        <Field id="long_run_km" label="Longest recent run (km)">{num("long_run_km", 0, 60, 0.5)}</Field>
        <Field id="swim_level" label="Swimming" hint={raceSport === "run" || raceSport === "ride" ? "Only matters for swim or triathlon goals" : undefined}><select id="pf-swim_level" name="swim_level" defaultValue={p.swim_level ?? ""}><Options labels={SWIM_LABEL} blank="Choose…" /></select></Field>
        <Field id="rest_day" label="Rest day">
          <select id="pf-rest_day" name="rest_day" defaultValue={p.rest_day ?? ""}>
            <option value="">No preference</option>
            {L.WEEKDAYS.map((d) => <option key={d}>{d}</option>)}
          </select>
        </Field>
        <div className="pf-field pf-wide">
          <span className="pf-label" id="pf-long-label">Days for long sessions</span>
          <div className="pf-days" role="group" aria-labelledby="pf-long-label">
            {L.WEEKDAYS.map((d) => <label key={d}><input type="checkbox" name="long_days" value={d} defaultChecked={longDays.has(d)} /> {d.slice(0, 3)}</label>)}
          </div>
        </div>
      </fieldset>
      <fieldset>
        <legend>Numbers <small>(optional, for training zones)</small></legend>
        <Field id="ftp_w" label="Cycling FTP (watts)">{num("ftp_w", 50, 600)}</Field>
        <Field id="run_threshold_pace" label="Run threshold pace" hint="min:sec per km"><input id="pf-run_threshold_pace" name="run_threshold_pace" defaultValue={p.run_threshold_pace ?? ""} inputMode="numeric" placeholder="5:00" /></Field>
        <Field id="swim_css_per_100m" label="Swim CSS pace" hint="min:sec per 100 m"><input id="pf-swim_css_per_100m" name="swim_css_per_100m" defaultValue={p.swim_css_per_100m ?? ""} inputMode="numeric" placeholder="1:55" /></Field>
        <Field id="max_hr" label="Max heart rate (bpm)">{num("max_hr", 120, 230)}</Field>
        <div className="pf-field pf-wide"><label className="pf-check"><input type="checkbox" name="indoor_trainer" defaultChecked={!!p.indoor_trainer} /> I have an indoor bike trainer</label></div>
      </fieldset>
      <fieldset>
        <legend>Health and notes</legend>
        <div className="pf-field pf-wide"><label htmlFor="pf-injuries">Injuries or niggles</label><textarea id="pf-injuries" name="injuries" rows={2} maxLength={300} defaultValue={p.injuries || ""} /></div>
        <div className="pf-field pf-wide"><label htmlFor="pf-notes">Anything else the coach should know</label><textarea id="pf-notes" name="notes" rows={2} maxLength={400} defaultValue={p.notes || ""} /></div>
      </fieldset>
      <div className="pf-save"><button type="submit" className="primary">Save profile</button><span className="pf-msg" role="status">{engine.profileMsg}</span></div>
    </form>
  );
}

const DEFAULT_RACE_NOTE = "Upcoming races, refreshed daily. Or type your race below.";

/** Find your race: searches the coach Worker's /races list and fills in the race fields. */
/** Short sport tag shown under a listed race (triathlon and unknown sports show none). */
const SPORT_TAG: Record<string, string> = { duathlon: "Duathlon", aquathlon: "Aquathlon", run: "Running", ride: "Cycling", swim: "Swim" };

function RacePicker({ engine, formRef, onPick }: { engine: CoachEngine; formRef: RefObject<HTMLFormElement | null>; onPick: (type: "" | RaceType) => void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<RaceFilter>("all");
  const [matches, setMatches] = useState<Race[]>([]);
  const [active, setActive] = useState(-1);
  const [note, setNote] = useState(DEFAULT_RACE_NOTE);
  const seq = useRef(0);

  async function search(q: string, sport: RaceFilter) {
    const mine = ++seq.current;
    try {
      const all = await engine.loadRaces();
      if (mine !== seq.current) return;
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const pool = all.filter((r) => raceInFilter(r, sport));
      const found = pool.filter((r) => words.every((w) => `${r.name} ${r.location} ${r.sport}`.toLowerCase().includes(w))).slice(0, 8);
      setMatches(found);
      setActive(-1);
      setNote(all.length
        ? (found.length || !q
          ? (pool.length ? `${pool.length} upcoming ${sport === "all" ? "" : `${RACE_FILTER_LABEL[sport].toLowerCase()} `}races, refreshed daily. Or type your race below.` : "No races of this kind listed yet. Type your race below.")
          : "No match. Type your race below instead.")
        : "No upcoming races listed yet. Type your race below.");
    } catch (err) {
      if (mine !== seq.current) return;
      setMatches([]);
      setNote(`Race list unavailable (${err instanceof Error ? err.message : String(err)}). Type your race below.`);
    }
  }

  function choose(r: Race | undefined) {
    const form = formRef.current;
    if (!form || !r) return;
    const set = (name: string, value: string) => {
      const el = form.elements.namedItem(name);
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) el.value = value;
    };
    const nameEl = form.elements.namedItem("race_name");
    const sameRace = nameEl instanceof HTMLInputElement && nameEl.value.trim().toLowerCase() === r.name.trim().toLowerCase();
    set("race_name", r.name);
    set("race_date", r.date);
    const f = raceFields(r); // unknown distance: let the athlete choose
    set("race_type", f.race_type);
    set("race_distance_km", String(f.race_distance_km));
    onPick(f.race_type);
    set("race_location", r.location || "");
    set("race_url", r.url || "");
    // Course facts from the list. Facts typed for another race are cleared; re-picking the same
    // race keeps what the athlete typed when the list has none.
    const c = raceCourseFields(r);
    if (c.race_course || !sameRace) set("race_course", c.race_course);
    if (c.race_bike_elevation_m !== "" || !sameRace) set("race_bike_elevation_m", String(c.race_bike_elevation_m));
    seq.current++;
    setQuery("");
    setMatches([]);
    setNote(`Picked ${r.name} on ${raceDay(r.date)}.${f.race_type ? "" : " Choose its race type (and distance) below."} Press Save profile to keep it.`);
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!matches.length) return;
    if (e.key === "ArrowDown") { setActive(Math.min(matches.length - 1, active + 1)); e.preventDefault(); }
    else if (e.key === "ArrowUp") { setActive(Math.max(0, active - 1)); e.preventDefault(); }
    else if (e.key === "Enter") { e.preventDefault(); choose(matches[Math.max(0, active)]); }
    else if (e.key === "Escape") { setMatches([]); }
  };

  return (
    <div className="pf-field pf-wide pf-race-find">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <label htmlFor="pf-race-find">Find your race</label>
        <select
          id="pf-race-sport" aria-label="Race sport" value={filter} style={{ width: "auto", padding: "1px 4px", fontSize: "12px" }}
          onChange={(e) => { const v = e.target.value as RaceFilter; setFilter(v); void search(query.trim(), v); }}
        >
          {(Object.keys(RACE_FILTER_LABEL) as RaceFilter[]).map((k) => <option value={k} key={k}>{RACE_FILTER_LABEL[k]}</option>)}
        </select>
      </div>
      <input
        id="pf-race-find" type="search" autoComplete="off" placeholder="Search upcoming races…"
        role="combobox" aria-expanded={matches.length ? "true" : "false"} aria-controls="pf-race-list"
        value={query}
        onChange={(e) => { setQuery(e.target.value); void search(e.target.value.trim(), filter); }}
        onFocus={(e) => { if (!e.target.value) void search("", filter); }}
        onKeyDown={onKeyDown}
      />
      <ul className="suggest" id="pf-race-list" role="listbox" hidden={!matches.length} style={{ top: "auto" }}>
        {matches.map((r, i) => (
          <li
            role="option" key={`${r.name}-${r.date}-${i}`} aria-selected={i === active ? "true" : "false"}
            onMouseDown={(e) => { e.preventDefault(); choose(r); }}
          >
            {r.name}
            <small>{[raceDay(r.date), r.location, SPORT_TAG[r.sport || ""] || ""].filter(Boolean).join(" · ")}</small>
          </li>
        ))}
      </ul>
      <small id="pf-race-note">{note}</small>
      <RaceList engine={engine} sport={filter} query={query.trim()} onChoose={choose} />
    </div>
  );
}
