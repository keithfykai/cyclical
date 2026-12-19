// Profile › Gear: bikes, shoes and the rest, with the distance each has done from synced workouts.
// Store and rules: gear.ts.
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { InSlot } from "../../app/slots.tsx";
import { useAppState } from "../../app/store.ts";
import { useTrainingData } from "../training/hooks.ts";
import {
  DEFAULT_LIMIT, KIND_ICON, KIND_LABEL, KIND_SPORT, MAX_GEAR, SPORT_LABEL, gearKm, newGearId, saveGear, syncGear, todaySg, useGear, wear,
} from "./gear.ts";
import type { GearItem, GearKind, GearSport } from "./gear.ts";

export function Gear() {
  const uid = useAppState((s) => s.user?.uid ?? null);
  const authKnown = useAppState((s) => s.accountReady || s.user !== undefined);
  useEffect(() => { if (authKnown) void syncGear(uid); }, [uid, authKnown]);
  return <InSlot name="profile.gear"><GearList /></InSlot>;
}

function GearList() {
  const { items, error } = useGear();
  const { activities } = useTrainingData();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const active = items.filter((g) => !g.retired);
  const retired = items.filter((g) => g.retired);
  const update = (id: string, patch: Partial<GearItem>) => saveGear(items.map((g) => {
    if (g.id === id) return { ...g, ...patch };
    // Only one main item per sport: making one main makes the others of its sport not.
    const target = items.find((x) => x.id === id);
    return patch.primary && target && g.sport === (patch.sport ?? target.sport) ? { ...g, primary: false } : g;
  }));

  const row = (g: GearItem) => {
    const km = gearKm(g, activities);
    const w = wear(km, g.limitKm);
    if (editing === g.id) return <li key={g.id}><GearForm item={g} onDone={() => setEditing(null)} /></li>;
    return (
      <li key={g.id} className={`gear-item${g.retired ? " is-retired" : ""}`}>
        <span className="gear-icon" aria-hidden="true">{KIND_ICON[g.kind]}</span>
        <div className="gear-main">
          <div className="gear-name"><b>{g.name}</b>{g.primary ? <span className="gear-tag">Main for {SPORT_LABEL[g.sport]}</span> : null}</div>
          <div className="gear-km">
            <span>{km.toLocaleString("en-SG")} km{g.limitKm ? ` of ${g.limitKm.toLocaleString("en-SG")}` : ""}</span>
            {w === "replace" ? <span className="gear-warn">Time to replace</span> : w === "soon" ? <span className="gear-soon">Nearly due</span> : null}
          </div>
          {g.limitKm ? <div className={`pg-bar gear-bar ${w ?? ""}`}><i style={{ width: `${Math.min(100, (km / g.limitKm) * 100)}%` }} /></div> : null}
        </div>
        {confirm === g.id ? (
          <div className="gear-acts">
            <span className="hint">Delete for good?</span>
            <button type="button" className="danger small-btn" onClick={() => { setConfirm(null); saveGear(items.filter((x) => x.id !== g.id)); }}>Delete</button>
            <button type="button" className="secondary small-btn" onClick={() => setConfirm(null)}>Keep</button>
          </div>
        ) : (
          <div className="gear-acts">
            {!g.retired && !g.primary ? <button type="button" className="link-btn" onClick={() => update(g.id, { primary: true })}>Make main</button> : null}
            <button type="button" className="link-btn" onClick={() => setEditing(g.id)}>Edit</button>
            <button type="button" className="link-btn" onClick={() => update(g.id, { retired: !g.retired, primary: false })}>{g.retired ? "Bring back" : "Retire"}</button>
            <button type="button" className="link-btn" onClick={() => setConfirm(g.id)}>Delete</button>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="gear">
      <p className="hint">Workouts synced from your devices count towards the <b>main</b> item for their sport, from the day you add it.</p>
      {error ? <p className="ch-error" role="alert">{error}</p> : null}
      {active.length ? <ul className="gear-list">{active.map(row)}</ul> : editing !== "new" ? <p className="ch-empty">No gear yet. Add your bike or running shoes to track their distance.</p> : null}
      {editing === "new" ? <GearForm onDone={() => setEditing(null)} /> : items.length < MAX_GEAR ? (
        <button type="button" className="secondary small-btn gear-add" onClick={() => setEditing("new")}>+ Add gear</button>
      ) : <p className="hint">You have {MAX_GEAR} items, the most you can keep. Delete one to add another.</p>}
      {retired.length ? (
        <details className="gear-retired"><summary>Retired ({retired.length})</summary><ul className="gear-list">{retired.map(row)}</ul></details>
      ) : null}
    </div>
  );
}

/** Add or edit an item. */
function GearForm({ item, onDone }: { item?: GearItem; onDone: () => void }) {
  const { items } = useGear();
  const [kind, setKind] = useState<GearKind>(item?.kind ?? "shoes");
  const [sport, setSport] = useState<GearSport>(item?.sport ?? KIND_SPORT[item?.kind ?? "shoes"]);
  const firstOfSport = !items.some((g) => g.sport === sport && g.primary && g.id !== item?.id);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") || "").trim();
    if (!name) return;
    const num = (k: string) => { const v = Number(String(f.get(k) || "").trim()); return Number.isFinite(v) && v > 0 ? v : 0; };
    const primary = f.get("primary") === "on";
    const next: GearItem = {
      id: item?.id ?? newGearId(), name, kind, sport, startKm: num("startKm"), since: item?.since ?? todaySg(),
      ...(num("limitKm") ? { limitKm: num("limitKm") } : {}), primary, retired: item?.retired ?? false,
    };
    const rest = items.filter((g) => g.id !== next.id).map((g) => (primary && g.sport === sport ? { ...g, primary: false } : g));
    saveGear(item ? items.map((g) => (g.id === next.id ? next : rest.find((r) => r.id === g.id) ?? g)) : [...rest, next]);
    onDone();
  };
  return (
    <form className="pf-form gear-form" onSubmit={onSubmit} aria-label={item ? `Edit ${item.name}` : "Add gear"}>
      <fieldset>
        <legend>{item ? "Edit gear" : "Add gear"}</legend>
        <div className="pf-field pf-wide"><label htmlFor="gear-name">Name</label><input id="gear-name" name="name" required maxLength={60} defaultValue={item?.name ?? ""} placeholder="e.g. Canyon Aeroad or Nike Pegasus 41" /></div>
        <div className="pf-field">
          <label htmlFor="gear-kind">Type</label>
          <select id="gear-kind" value={kind} onChange={(e) => { const k = e.target.value as GearKind; setKind(k); setSport(KIND_SPORT[k]); }}>
            {(Object.keys(KIND_LABEL) as GearKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
        <div className="pf-field">
          <label htmlFor="gear-sport">Used for</label>
          <select id="gear-sport" value={sport} onChange={(e) => setSport(e.target.value as GearSport)}>
            <option value="ride">Rides</option><option value="run">Runs</option><option value="swim">Swims</option>
          </select>
        </div>
        <div className="pf-field"><label htmlFor="gear-start">Distance so far (km)</label><input id="gear-start" name="startKm" type="number" inputMode="decimal" min={0} step={0.1} defaultValue={item?.startKm || ""} placeholder="0" /></div>
        <div className="pf-field">
          <label htmlFor="gear-limit">Replace at (km)</label>
          <input id="gear-limit" name="limitKm" type="number" inputMode="decimal" min={0} step={10} key={kind} defaultValue={item?.limitKm ?? DEFAULT_LIMIT[kind] ?? ""} placeholder="Optional" />
          <small>{kind === "shoes" ? "Running shoes usually last 500-800 km" : "Optional"}</small>
        </div>
        <label className="pf-check pf-wide"><input type="checkbox" name="primary" key={sport} defaultChecked={item && item.sport === sport ? item.primary : firstOfSport} /> Main {KIND_LABEL[kind].toLowerCase()} for {SPORT_LABEL[sport]}: count my synced {SPORT_LABEL[sport]} towards it</label>
      </fieldset>
      <div className="pf-save"><button type="submit" className="primary">{item ? "Save" : "Add"}</button><button type="button" className="secondary" onClick={onDone}>Cancel</button></div>
    </form>
  );
}
