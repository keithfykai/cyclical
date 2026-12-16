// "Upcoming races" in My profile: a scrollable list of races from today up to a year ahead
// (the coach Worker's /races, rebuilt every day at Singapore midnight). Tapping a race picks it.
import { useEffect, useState } from "react";
import type { CoachEngine, Race } from "./coachEngine.ts";
import { raceDay } from "./labels.ts";
import {
  RACE_FILTER_LABEL, RACE_REGION_LABEL, countryFlag, daysToGo, daysToGoLabel, msToSgMidnight, raceKind, raceWhere, racesForList, sgDay, updatedLabel,
} from "./races.ts";
import type { RaceFilter, RaceRegion } from "./races.ts";

const SOURCE_NOTE = "International races are hand-checked against official race pages; Singapore races come from Triathlon Singapore’s calendar. Refreshed daily at midnight.";

export function RaceList({ engine, sport, query, onChoose }: {
  engine: CoachEngine;
  sport: RaceFilter;
  query: string;
  onChoose: (r: Race) => void;
}) {
  const [races, setRaces] = useState<Race[] | null>(null);
  const [error, setError] = useState("");
  const [region, setRegion] = useState<RaceRegion>("all");
  const [today, setToday] = useState(() => sgDay());

  useEffect(() => {
    let live = true;
    let retry = 0;
    const load = (attempt = 0) => {
      engine.loadRaces()
        .then((list) => { if (live) { setRaces(list); setError(""); } })
        .catch((err: unknown) => {
          if (!live) return;
          setError(err instanceof Error ? err.message : String(err));
          // A failed refresh (say, at midnight while offline) keeps the list already shown; try again soon.
          if (attempt < 5) retry = window.setTimeout(() => load(attempt + 1), 60_000 * (attempt + 1));
        });
    };
    load();
    // At Singapore midnight, drop races that have passed and fetch the new day's list.
    let timer = 0;
    const atMidnight = () => {
      timer = window.setTimeout(() => { setToday(sgDay()); load(); atMidnight(); }, msToSgMidnight() + 2000);
    };
    atMidnight();
    return () => { live = false; window.clearTimeout(timer); window.clearTimeout(retry); };
  }, [engine]);

  const shown = races ? racesForList(races, { region, sport, query, today }) : [];
  const updated = updatedLabel(engine.racesUpdated);
  const kind = `${sport === "all" ? "" : `${RACE_FILTER_LABEL[sport].toLowerCase()} `}${region === "intl" ? "international " : region === "sg" ? "Singapore " : ""}`;

  let empty = "";
  if (error && !races) empty = "Couldn’t load the race list right now. Type your race below, or try again later.";
  else if (!races) empty = "Loading races…";
  else if (!races.length) empty = "No upcoming races listed yet. Type your race below.";
  else if (!shown.length) empty = query.trim() ? "No race matches your search." : `No upcoming ${kind}races listed yet.`;

  return (
    <div className="race-list-wrap">
      <div className="race-list-head">
        <span className="pf-label" id="race-list-title">Upcoming races</span>
        <div className="race-seg" role="group" aria-label="Where">
          {(["sg", "intl", "all"] as RaceRegion[]).map((k) => (
            <button key={k} type="button" aria-pressed={region === k} onClick={() => setRegion(k)}>{RACE_REGION_LABEL[k]}</button>
          ))}
        </div>
      </div>
      {empty ? (
        <p className={`race-list-empty${error ? " is-error" : ""}`} role={error ? "alert" : undefined}>{empty}</p>
      ) : (
        <ul className="race-list" aria-labelledby="race-list-title" tabIndex={-1}>
          {shown.map((r, i) => {
            const days = daysToGo(r.date, today);
            const where = raceWhere(r);
            const flag = countryFlag(r.country);
            const what = raceKind(r);
            return (
              <li key={`${r.name}-${r.date}-${i}`}>
                <button type="button" className="race-row" onClick={() => onChoose(r)} title={`Pick ${r.name}`}>
                  <span className="race-date">
                    <b>{raceDay(r.date)}</b>
                    <small>{daysToGoLabel(days)}</small>
                  </span>
                  <span className="race-main">
                    <span className="race-name">{r.name}</span>
                    <small>{[where ? `${flag ? `${flag} ` : ""}${where}` : "", what].filter(Boolean).join(" · ")}</small>
                    {r.course_notes ? <small className="race-notes">{r.course_notes}</small> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <small className="race-list-foot">
        {shown.length ? `${shown.length} race${shown.length === 1 ? "" : "s"} · ` : ""}
        {updated ? `Updated ${updated}. ` : ""}{SOURCE_NOTE}
      </small>
    </div>
  );
}
