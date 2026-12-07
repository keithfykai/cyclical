// <form id="form">: the mode switch, card 1 "Where you ride" (start, finish, hint), card 2 "Training
// target" (distance, elevation gain, speed or pace, route preferences, shelter) and Build routes.
// Ports app.html 32-122 and app.js 219-253 (hint, pick, locate), 323-374 (ranges, clamp) and the
// preference handlers (449-509).
import { useEffect, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import { MODES } from "../../app/constants.ts";
import type { Mode } from "../../app/types.ts";
import { getAppState, setAppState, updateSlice, useAppState } from "../../app/store.ts";
import { Card } from "../../shared/Card.tsx";
import { PlaceSearch } from "../../shared/PlaceSearch.tsx";
import { STORAGE_KEYS, writeStorage } from "../../shared/storage.ts";
import { buildRoutes, clampDistance, locate, setMode, setPick, setPlace, status as setStatus } from "./actions.ts";
import { errorMessage, loadRoads, loadShelter } from "./data.ts";
import { useLocal } from "./plannerStore.ts";
import { ReadinessHint } from "./ReadinessHint.tsx";

const MODE_BUTTONS: { mode: Mode; emoji: string; label: string }[] = [
  { mode: "ride", emoji: "🚴", label: "Ride" },
  { mode: "run", emoji: "🏃", label: "Run" },
  { mode: "swim", emoji: "🏊", label: "Swim" },
];

/** Text typed in a box, kept in step with a store value that can also change from outside. */
function useSyncedText(value: string, same: (text: string) => boolean): [string, (t: string) => void] {
  const [text, setText] = useState(value);
  useEffect(() => {
    setText((t) => (same(t) ? t : value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return [text, setText];
}

/** The search box text for a start or finish: follows the place's label (and reverse geocoding). */
function usePlaceText(kind: "start" | "end"): [string, (t: string) => void] {
  const place = useAppState((s) => s[kind]);
  const label = place ? place.label : "";
  const [text, setText] = useState(label);
  useEffect(() => { setText(label); }, [label, place]);
  return [text, setText];
}

/** Calls fn on the native "change" event (commit: blur, Enter or slider release), as the original did. */
function useNativeChange(ref: RefObject<HTMLInputElement | null>, fn: () => void): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener("change", fn);
    return () => el.removeEventListener("change", fn);
  }, [ref, fn]);
}

function hintText(mode: Mode, pick: string | null, hasStart: boolean, hasEnd: boolean): string {
  if (mode === "swim") {
    return hasStart
      ? "Pools are sorted by straight-line distance from here. Drag the S marker to move."
      : "Search a place, click the map or use your location to find the nearest pools.";
  }
  if (pick === "end") return "Click the map to set your finish.";
  if (pick === "start" || !hasStart) return "Click the map to set your start.";
  if (!hasEnd) return `Loop ${MODES[mode].verb}: you finish where you start. Drag the S marker to adjust.`;
  return `Point-to-point ${MODES[mode].verb}. Clear the finish box for a loop.`;
}

function saveRidePrefs(): void {
  const { prefs } = getAppState();
  writeStorage(STORAGE_KEYS.ridePrefs, JSON.stringify({ paths: prefs.preferPaths, roads: prefs.preferRoads }));
}

export function PlannerForm() {
  const mode = useAppState((s) => s.mode);
  const pick = useAppState((s) => s.pick);
  const hasStart = useAppState((s) => !!s.start);
  const hasEnd = useAppState((s) => !!s.end);
  const target = useAppState((s) => s.target);
  const prefs = useAppState((s) => s.prefs);
  const minKm = useAppState((s) => s.minDistanceKm);
  const status = useAppState((s) => s.status);
  const building = useAppState((s) => s.building);
  const distNote = useLocal((s) => s.distNote);

  const M = MODES[mode];
  const swim = mode === "swim";

  const [startText, setStartText] = usePlaceText("start");
  const [endText, setEndText] = usePlaceText("end");
  const [distText, setDistText] = useSyncedText(String(target.distanceKm), (t) => +t === target.distanceKm);
  const [gainText, setGainText] = useSyncedText(String(target.gainM), (t) => +t === target.gainM);
  const [speedText, setSpeedText] = useSyncedText(String(prefs.speedKmh), (t) => +t === prefs.speedKmh);

  const distRef = useRef<HTMLInputElement>(null);
  const distRRef = useRef<HTMLInputElement>(null);
  useNativeChange(distRef, clampDistance);
  useNativeChange(distRRef, clampDistance);

  const setDist = (v: string) => { setDistText(v); updateSlice("target", { distanceKm: +v }); };
  const setGain = (v: string) => { setGainText(v); updateSlice("target", { gainM: +v }); };

  // Ranges: the previous route mode's values stay while swimming (the card is hidden then).
  const rangeMin = minKm ?? M.rangeMin ?? MODES.ride.rangeMin;
  const numMin = minKm ?? M.floor ?? MODES.ride.floor;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (getAppState().building) return; // the original's disabled button blocks implicit submission
    void buildRoutes();
  };

  const onLabel = (kind: "start" | "end", t: string) => {
    // The coach reads the box text, as the original read the input's value.
    // Keep the place; only its shown label follows the typing.
    const cur = getAppState()[kind];
    if (cur && cur.label !== t) setAppState({ [kind]: { p: cur.p, label: t } });
  };

  return (
    <form id="form" className="stack" noValidate onSubmit={onSubmit}>
      <div className="mode" role="group" aria-label="Activity">
        {MODE_BUTTONS.map((b) => (
          <button key={b.mode} type="button" className="mode-btn" data-mode={b.mode} aria-pressed={mode === b.mode ? "true" : "false"} onClick={() => setMode(b.mode)}>
            <span aria-hidden="true">{b.emoji}</span> {b.label}
          </button>
        ))}
      </div>

      <Card collapseKey="h-where" headingId="h-where" step="1" title={`Where you ${M.verb}`}>{/* a string, so the chevron reads "Collapse Where you ride" as in app.js makeCollapsible */}
        <div className="field place">
          <label htmlFor="startQ" id="startLabel">{swim ? "Your location" : "Start"}</label>
          <PlaceSearch
            kind="start"
            value={startText}
            onValueChange={(t) => { setStartText(t); onLabel("start", t); }}
            onChoose={(hit) => setPlace("start", hit.p, hit.name)}
            placeholder="Search a place or click the map"
            before={<span className="pin pin-start" aria-hidden="true">S</span>}
            after={
              <button type="button" className="icon-btn" id="locate" title="Use my location" aria-label="Use my location" onClick={locate}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>
              </button>
            }
          />
        </div>
        <div className="field place" id="endField" hidden={swim}>
          <label htmlFor="endQ">Finish <span className="opt">optional</span></label>
          <PlaceSearch
            kind="end"
            value={endText}
            onValueChange={(t) => { setEndText(t); onLabel("end", t); }}
            onChoose={(hit) => setPlace("end", hit.p, hit.name)}
            onClear={() => setPlace("end", null)}
            placeholder="Leave empty to finish at the start"
            before={<span className="pin pin-end" aria-hidden="true">F</span>}
            after={
              <button
                type="button" className="icon-btn" id="pickEnd" title="Pick finish on the map" aria-label="Pick finish on the map"
                aria-pressed={pick === "end" ? "true" : "false"}
                onClick={() => setPick(getAppState().pick === "end" ? null : "end")}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6-5.6-6-11a6 6 0 1 1 12 0c0 5.4-6 11-6 11z" /><circle cx="12" cy="10" r="2" /></svg>
              </button>
            }
          />
        </div>
        <p className="hint" id="pickHint">{hintText(mode, pick, hasStart, hasEnd)}</p>
      </Card>

      <Card collapseKey="targetCard" id="targetCard" headingId="h-target" step="2" title="Training target" hidden={swim}>
        <div className="field">
          <label htmlFor="dist">Distance</label>
          <div className="range-row">
            <input
              id="distR" ref={distRRef} type="range" min={rangeMin} max={target.sliderMaxKm} step="1" value={distText} aria-label="Distance slider"
              onChange={(e) => setDist(e.target.value)}
            />
            <span className="num">
              <input
                id="dist" ref={distRef} type="number" min={numMin} max="200" step="1" value={distText} inputMode="numeric"
                onChange={(e) => setDist(e.target.value)}
              /> km
            </span>
          </div>
          <p className="hint dist-note" id="distNote" hidden={distNote === null}>{distNote ?? ""}</p>
        </div>
        <div className="field">
          <label htmlFor="gain">Elevation gain</label>
          <div className="range-row">
            <input id="gainR" type="range" min="0" max="1000" step="10" value={gainText} aria-label="Elevation gain slider" onChange={(e) => setGain(e.target.value)} />
            <span className="num"><input id="gain" type="number" min="0" max="2000" step="10" value={gainText} inputMode="numeric" onChange={(e) => setGain(e.target.value)} /> m</span>
          </div>
          <p className="hint">0 means any. Singapore is mostly flat, so for more climbing the builder routes through climbs like Mount Faber, South Buona Vista Road and Rifle Range Road.</p>
        </div>
        <ReadinessHint />
        <div className="field" id="speedField" hidden={mode !== "ride"}>
          <label htmlFor="speed">Your average speed</label>
          <span className="num">
            <input
              id="speed" type="number" min="8" max="45" step="1" value={speedText} inputMode="numeric"
              onChange={(e) => { setSpeedText(e.target.value); updateSlice("prefs", { speedKmh: +e.target.value }); }}
            /> km/h
          </span>
        </div>
        <fieldset className="field ride-prefs" id="rideField" hidden={mode !== "ride"}>
          <legend>Route preference</legend>
          <label className="toggle">
            <input
              type="checkbox" id="preferPaths" checked={prefs.preferPaths}
              onChange={(e) => { updateSlice("prefs", { preferPaths: e.target.checked }); saveRidePrefs(); }}
            /> Prefer cycling paths
          </label>
          <label className="toggle">
            <input
              type="checkbox" id="preferRoads" checked={prefs.preferRoads}
              onChange={(e) => {
                const on = e.target.checked;
                updateSlice("prefs", { preferRoads: on });
                saveRidePrefs();
                if (on) {
                  updateSlice("layers", { roads: true });
                  // app.js syncRoadsLayer(): (re)load now, also retrying after an earlier failure.
                  loadRoads().catch((err) => setStatus(`Could not load main roads: ${errorMessage(err)}`, true));
                }
              }}
            /> Prefer main roads
          </label>
          <p className="hint">Main roads are wider, faster arterial roads, with more traffic. Expressways are never used: cycling on them is illegal in Singapore.</p>
        </fieldset>
        <div className="field" id="paceField" hidden={mode !== "run"}>
          <label htmlFor="pace">Your average pace</label>
          <span className="num">
            <input
              id="pace" type="text" value={prefs.paceText} inputMode="decimal" placeholder="6:00" aria-describedby="paceHint"
              onChange={(e) => updateSlice("prefs", { paceText: e.target.value })}
            /> min/km
          </span>
          <p className="hint" id="paceHint">Minutes and seconds per kilometre, for example 5:30.</p>
        </div>
        <div className="field" id="shelterField" hidden={mode !== "run"}>
          <label className="toggle shelter-opt">
            <input
              type="checkbox" id="preferShelter" checked={prefs.preferShelter}
              onChange={(e) => {
                const on = e.target.checked;
                updateSlice("prefs", { preferShelter: on });
                writeStorage(STORAGE_KEYS.preferShelter, on ? "1" : "0");
                if (on) {
                  updateSlice("layers", { shelter: true });
                  writeStorage(STORAGE_KEYS.showShelterLayer, "1");
                }
                // app.js syncShelterLayer(): load whenever the layer is on, also retrying after a failure.
                if (getAppState().layers.shelter) {
                  loadShelter().catch((err) => setStatus(`Could not load sheltered walkways: ${errorMessage(err)}`, true));
                }
              }}
            /> Prefer sheltered walkways
          </label>
          <p className="hint">Steers runs along covered linkways, corridors, void decks and overhead bridges, for rain or midday sun. Shelter data from <a href="https://www.cowaymap.com" target="_blank" rel="noopener">Coway Map</a>.</p>
        </div>
      </Card>

      <div className="build" id="buildBox" hidden={swim}>
        <button type="submit" className="primary" id="build" disabled={building}>Build routes</button>
        <p className={status.error ? "status error" : "status"} id="status" role="status" aria-live="polite">{status.text}</p>
      </div>
    </form>
  );
}
