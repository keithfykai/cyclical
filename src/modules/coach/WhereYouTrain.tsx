// My profile's indoor/outdoor choices, one for bike and one for run. They save as soon as they're
// tapped and sit near the top of the tab, not in the long form below.
import type { CoachEngine } from "./coachEngine.ts";

const CHOICES = [["", "Either"], ["outdoor", "Outdoors"], ["indoor", "Indoors"]] as const;
// Short, so the row keeps its height whichever is chosen.
const ABOUT = {
  ride: { "": "Weather decides", outdoor: "Roads and paths", indoor: "Trainer or Zwift" },
  run: { "": "Weather decides", outdoor: "Roads and paths", indoor: "Treadmill" },
};

export function WhereYouTrain({ engine }: { engine: CoachEngine }) {
  const p = engine.s.profile || {};
  return (
    <section className="pf-section">
      <div className="pf-head"><h3>Indoors or outdoors</h3></div>
      {(["ride", "run"] as const).map((sport) => {
        const key = `${sport}_setting` as const;
        const now = p[key] ?? "";
        return (
          <div className="pf-where" key={sport}>
            <div className="pf-where-name"><b>{sport === "ride" ? "🚴 Bike" : "🏃 Run"}</b><small>{ABOUT[sport][now]}</small></div>
            <div className="race-seg" role="group" aria-label={sport === "ride" ? "Bike sessions" : "Run sessions"}>
              {CHOICES.map(([v, label]) => <button key={v} type="button" aria-pressed={now === v} onClick={() => engine.setSettings({ [key]: v })}>{label}</button>)}
            </div>
          </div>
        );
      })}
      <label className="pf-check"><input type="checkbox" checked={!!p.indoor_trainer} onChange={(e) => engine.setSettings({ indoor_trainer: e.target.checked })} /> I have an indoor bike trainer</label>
      {engine.settingChanged ? (
        <div className="pf-where-update"><span>Your saved plan still uses the old setting.</span><button type="button" className="secondary small-btn" disabled={!!engine.busy} onClick={() => engine.applySettings()}>Update my plan</button></div>
      ) : null}
    </section>
  );
}
