// The athlete's profile, shown on the Profile page in sections (personal details, preferences,
// race) and the training plan on the Training page. Each section is its own uncontrolled form,
// read with FormData on submit and saving only its own fields; forms remount (key) when the
// profile changes from elsewhere (the coach, another device), so typing isn't lost otherwise.
import { useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import * as L from "../../lib/index.ts";
import type { Methodology, RaceType } from "../../lib/index.ts";
import type { CoachEngine, Race } from "./coachEngine.ts";
import { todaySG } from "./appContext.ts";
import { EXPERIENCE_LABEL, METHOD_ABOUT, METHOD_LABEL, PHASE_LABEL, RACE_GROUPS, RACE_LABEL, SWIM_LABEL, raceDay, sgDate, shortDay } from "./labels.ts";
import { RACE_FILTER_LABEL, raceCourseFields, raceFields } from "./races.ts";
import type { RaceFilter } from "./races.ts";
import { PlanCard, WeekList } from "./PlanCard.tsx";
import { WhereYouTrain } from "./WhereYouTrain.tsx";
import { ClearPlan, RemoveRace } from "./ClearPlan.tsx";
import { SeasonCard } from "./SeasonCard.tsx";
import { RaceList } from "./RaceList.tsx";
import { sendPlanToIntervals, useIntervals } from "../training/intervalsSync.ts";

/** The race summary at the top of Profile › Race. */
function RaceSummary({ engine }: { engine: CoachEngine }) {
  const p = engine.s.profile || {};
  const ph = L.trainingPhase(p.race_date, todaySG());
  const raceDate = p.race_date ? sgDate(p.race_date, { weekday: "short", day: "numeric", month: "long", year: "numeric" }) : "";
  const raceKm = L.raceDistanceKm(p);
  const raceType = p.race_type
    ? `${RACE_LABEL[p.race_type]}${raceKm != null && (p.race_type === "ultra" || p.race_type === "ride" || p.race_type === "swim" || p.race_distance_km != null) ? ` (${raceKm} km)` : ""}`
    : "";
  return (
    <div className="pf-race">
      <p className="pf-eyebrow">{!L.hasRace(p) ? "Your race" : p.name ? `${p.name} is training for` : "Training for"}</p>
      <h3>{p.race_name || (p.race_type !== "none" && raceType) || (L.hasRace(p) ? "Your goal" : "No race set")}</h3>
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
      {L.hasRace(p) ? <RemoveRace engine={engine} /> : <p className="pf-sub">Pick one below, or train without a race.</p>}
    </div>
  );
}

/** Profile › Race: what you're training for, and the race picker. */
export function RaceSection({ engine }: { engine: CoachEngine }) {
  return (
    <>
      <RaceSummary engine={engine} />
      <RaceForm key={engine.profileKey} engine={engine} />
    </>
  );
}

/** Profile › Personal details: name and age (the coach reads them). */
export function PersonalSection({ engine }: { engine: CoachEngine }) {
  return <PersonalForm key={engine.profileKey} engine={engine} />;
}

/** Profile › Preferences: where you train, how you train, your numbers and health notes. */
export function PreferencesSection({ engine }: { engine: CoachEngine }) {
  return (
    <>
      <WhereYouTrain engine={engine} />
      <PreferencesForm key={engine.profileKey} engine={engine} />
    </>
  );
}

/** Training › Your plan: the season to your race, this week, and the plan buttons. */
export function PlanSection({ engine }: { engine: CoachEngine }) {
  const p = engine.s.profile || {};
  const plan = engine.currentPlan;
  const pr = plan && plan.sessions.length ? L.planProgress(plan) : null;
  const pct = pr && pr.total ? Math.round((pr.done / pr.total) * 100) : 0;
  return (
    <section className="card tr-plan" aria-labelledby="tr-plan-h">
      <div className="pf-head"><h3 id="tr-plan-h">Your training plan</h3>{plan && pr ? <span>{plan.week_start && plan.week_start > todaySG() ? "Starts " + shortDay(plan.week_start) + " · " : ""}{pr.done} of {pr.total} sessions done</span> : null}</div>
      <SeasonCard engine={engine} />
      {plan && pr ? (
        <>
          <div className="pf-bar" role="progressbar" aria-valuemin={0} aria-valuemax={pr.total} aria-valuenow={pr.done} aria-label="Sessions done"><i style={{ width: `${pct}%` }} /></div>
          <ClearPlan engine={engine} title={plan.title} />
          <PlanCard engine={engine} plan={plan} source="current" />
          <WeekList engine={engine} current={plan} />
          <div className="pf-plan-acts">
            <button type="button" className="secondary pf-ask" disabled={!!engine.busy} onClick={() => { engine.setOpen(true); engine.planTraining(); }}>Plan my next week</button>
            <SendToIntervals sessions={L.allPlanSessions(plan)} />
          </div>
        </>
      ) : (
        <>
          <p className="pf-empty">{p.race_date && !engine.season ? "No plan yet. The coach maps out the weeks to your race, then plans your first week day by day." : "No plan yet. The coach plans your week day by day."}</p>
          <button type="button" className="primary pf-ask" disabled={!!engine.busy} onClick={() => { engine.setOpen(true); engine.planTraining(); }}>Plan my training</button>
        </>
      )}
    </section>
  );
}

/** With Intervals.icu connected: send the coming rides and runs to its calendar (and on to devices). */
function SendToIntervals({ sessions }: { sessions: L.PlanSession[] }) {
  const iv = useIntervals();
  if (!iv.status?.connected) return null;
  return (
    <span className="pf-send">
      <button type="button" className="secondary pf-ask" disabled={!!iv.busy} onClick={() => void sendPlanToIntervals(sessions, todaySG())}>
        {iv.busy === "sending" ? "Sending…" : "Send to Intervals.icu"}
      </button>
      {iv.note ? <span className="hint" role="status">{iv.note}</span> : null}
      {iv.error ? <span className="ch-error" role="alert">{iv.error}</span> : null}
    </span>
  );
}

/** A section form's Save button and its message. */
function SaveRow({ msg, label = "Save" }: { msg: string; label?: string }) {
  return <div className="pf-save"><button type="submit" className="primary">{label}</button><span className="pf-msg" role="status">{msg}</span></div>;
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

/** Number input with the saved value. */
function useNum(p: L.Profile) {
  return (id: keyof L.Profile, min: number, max: number, step = 1) => (
    <input id={`pf-${id}`} name={id} type="number" inputMode="decimal" min={min} max={max} step={step} defaultValue={(p[id] as number | undefined) ?? ""} />
  );
}
const formVal = (f: FormData) => {
  const val = (k: string) => (f.get(k) ?? "").toString().trim();
  return { val, numOrClear: (k: string) => (val(k) === "" ? "" : +val(k)) };
};

function PersonalForm({ engine }: { engine: CoachEngine }) {
  const p = engine.s.profile || {};
  const num = useNum(p);
  const [msg, setMsg] = useState("");
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { val, numOrClear } = formVal(new FormData(e.currentTarget));
    setMsg(engine.saveProfile({ name: val("name"), age: numOrClear("age") }));
  };
  return (
    <form className="pf-form" noValidate onSubmit={onSubmit} aria-label="Personal details">
      <fieldset>
        <legend>Personal details</legend>
        <Field id="name" label="Your first name"><input id="pf-name" name="name" defaultValue={p.name ?? ""} maxLength={60} autoComplete="given-name" /></Field>
        <Field id="age" label="Age" hint="For heart-rate targets">{num("age", 14, 90)}</Field>
      </fieldset>
      <SaveRow msg={msg} />
    </form>
  );
}

function PreferencesForm({ engine }: { engine: CoachEngine }) {
  const p = engine.s.profile || {};
  const [method, setMethod] = useState<"" | Methodology>(p.methodology || "");
  const raceSport = L.raceSport(p.race_type || "");
  const longDays = new Set(p.long_days || []);
  const num = useNum(p);
  const [msg, setMsg] = useState("");
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const { val, numOrClear } = formVal(f);
    setMsg(engine.saveProfile({
      methodology: val("methodology"), experience: val("experience"), weekly_hours: numOrClear("weekly_hours"), long_ride_km: numOrClear("long_ride_km"),
      long_run_km: numOrClear("long_run_km"), swim_level: val("swim_level"), rest_day: val("rest_day"), long_days: f.getAll("long_days"),
      ftp_w: numOrClear("ftp_w"), run_threshold_pace: val("run_threshold_pace"), swim_css_per_100m: val("swim_css_per_100m"),
      max_hr: numOrClear("max_hr"), injuries: val("injuries"), notes: val("notes"),
    }));
  };
  return (
    <form id="pfForm" className="pf-form" noValidate onSubmit={onSubmit} aria-label="Training preferences">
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
      </fieldset>
      <fieldset>
        <legend>Health and notes</legend>
        <div className="pf-field pf-wide"><label htmlFor="pf-injuries">Injuries or niggles</label><textarea id="pf-injuries" name="injuries" rows={2} maxLength={300} defaultValue={p.injuries || ""} /></div>
        <div className="pf-field pf-wide"><label htmlFor="pf-notes">Anything else the coach should know</label><textarea id="pf-notes" name="notes" rows={2} maxLength={400} defaultValue={p.notes || ""} /></div>
      </fieldset>
      <SaveRow msg={msg} label="Save preferences" />
    </form>
  );
}

function RaceForm({ engine }: { engine: CoachEngine }) {
  const p = engine.s.profile || {};
  const formRef = useRef<HTMLFormElement>(null);
  const [raceType, setRaceType] = useState<"" | RaceType>(p.race_type || "");
  const raceSport = L.raceSport(raceType);
  const num = useNum(p);
  const [msg, setMsg] = useState("");
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { val, numOrClear } = formVal(new FormData(e.currentTarget));
    setMsg(engine.saveProfile({
      race_name: val("race_name"), race_type: val("race_type"), race_distance_km: numOrClear("race_distance_km"), race_date: val("race_date"), goal: val("goal"),
      race_location: val("race_location"), race_url: val("race_url"),
      race_course: val("race_course"), race_bike_elevation_m: numOrClear("race_bike_elevation_m"),
    }));
  };
  return (
    <form className="pf-form" noValidate ref={formRef} onSubmit={onSubmit} aria-label="Race">
      <fieldset>
        <legend>Race</legend>
        <RacePicker engine={engine} formRef={formRef} onPick={setRaceType} />
        {/* Filled by the race picker. Not type="hidden": React re-applies a hidden input's defaultValue
            on every render, which wiped a picked race's location and URL when its race type changed. */}
        <input type="text" hidden readOnly tabIndex={-1} aria-hidden="true" name="race_location" defaultValue={p.race_location || ""} />
        <input type="text" hidden readOnly tabIndex={-1} aria-hidden="true" name="race_url" defaultValue={p.race_url || ""} />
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
      <SaveRow msg={msg} label="Save race" />
    </form>
  );
}

const DEFAULT_RACE_NOTE = "Search or scroll the list, then tap your race. Or type it in below.";

/** Find your race: the search box filters the Upcoming races list under it, and picking one fills in the race fields. */
function RacePicker({ engine, formRef, onPick }: { engine: CoachEngine; formRef: RefObject<HTMLFormElement | null>; onPick: (type: "" | RaceType) => void }) {
  const [query, setQuery] = useState("");
  // The picked race's name stays in the box, but doesn't filter the list down to just that race.
  const [picked, setPicked] = useState("");
  const [filter, setFilter] = useState<RaceFilter>("all");
  const [note, setNote] = useState(DEFAULT_RACE_NOTE);

  function choose(r: Race) {
    const form = formRef.current;
    if (!form) return;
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
    setQuery(r.name);
    setPicked(r.name);
    setNote(`Picked ${r.name} on ${raceDay(r.date)}.${f.race_type ? "" : " Choose its race type (and distance) below."} Press Save race to keep it.`);
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.preventDefault(); // don't submit the profile form
    else if (e.key === "Escape" && query) { setQuery(""); e.stopPropagation(); } // clear it, don't close the coach
  };

  return (
    <div className="pf-field pf-wide pf-race-find">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <label htmlFor="pf-race-find">Find your race</label>
        <select
          id="pf-race-sport" aria-label="Race sport" value={filter} style={{ width: "auto", padding: "1px 4px", fontSize: "12px" }}
          onChange={(e) => setFilter(e.target.value as RaceFilter)}
        >
          {(Object.keys(RACE_FILTER_LABEL) as RaceFilter[]).map((k) => <option value={k} key={k}>{RACE_FILTER_LABEL[k]}</option>)}
        </select>
      </div>
      <input
        id="pf-race-find" type="search" autoComplete="off" placeholder="Search upcoming races…"
        value={query} onChange={(e) => setQuery(e.target.value)}
        onFocus={(e) => { if (query && query === picked) e.target.select(); }} // type to search again
        onKeyDown={onKeyDown}
      />
      <small id="pf-race-note" role="status">{note}</small>
      <RaceList engine={engine} sport={filter} query={query === picked ? "" : query.trim()} onChoose={choose} />
    </div>
  );
}
