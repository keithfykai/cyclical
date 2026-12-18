// Saving routes to the account: the Save button by the selected route's GPX download, and the
// "Saved routes" card in Routes (open on the map, rename, delete). Logic: savedRoutes.ts.
import { useEffect, useState } from "react";
import { getService, useAppState, selectedRoute } from "../../app/store.ts";
import { InSlot } from "../../app/slots.tsx";
import * as L from "../../lib/index.ts";
import { Card } from "../../shared/Card.tsx";
import { MAX_NAME, MAX_SAVED, defaultName, deleteRoute, openSaved, renameRoute, routeKey, saveRoute, syncSavedRoutes, useSavedRoutes } from "./savedRoutes.ts";
import type { SavedRoute } from "./savedRoutes.ts";

const day = (t: number) => (t ? new Date(t).toLocaleDateString("en-SG", { day: "numeric", month: "short" }) : "");

/** By the selected route: name it and save it to the account. */
function SaveRoute() {
  const route = useAppState(selectedRoute);
  const start = useAppState((s) => s.start?.label ?? null);
  const user = useAppState((s) => s.user);
  const { list, busy, uid } = useSavedRoutes();
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  const key = route ? routeKey(route.mode, L.encodePolyline(route.coords)) : "";
  const saved = route ? list.find((x) => routeKey(x.mode, x.coords) === key) : undefined;
  useEffect(() => { setName(route ? defaultName(route, start) : ""); setMsg(null); }, [key, start]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!route) return null;
  if (!user) return <p className="hint save-route"><button type="button" className="link-btn" onClick={() => getService("account")?.open()}>Sign in</button> to save routes to your account.</p>;
  if (saved) return <p className="hint save-route">✓ Saved as “{saved.name}”.</p>;
  const full = list.length >= MAX_SAVED;
  const submit = async () => {
    const err = await saveRoute(route, name);
    setMsg(err ? { text: err, error: true } : { text: "Saved to your account.", error: false });
  };
  return (
    <form className="save-route" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label htmlFor="saveName">Save this route</label>
      <div className="save-row">
        <input id="saveName" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} disabled={full || !uid} />
        <button type="submit" className="primary" disabled={full || !!busy || !uid || !name.trim()}>{busy ? "Saving…" : "Save"}</button>
      </div>
      <small className={msg?.error ? "save-error" : "hint"} role="status">
        {msg ? msg.text : full ? `You have ${MAX_SAVED} saved routes, the most an account can keep. Delete one to save this.` : `${list.length} of ${MAX_SAVED} saved.`}
      </small>
    </form>
  );
}

function Row({ s }: { s: SavedRoute }) {
  const { busy } = useSavedRoutes();
  const [mode, setMode] = useState<"view" | "rename" | "delete">("view");
  const [name, setName] = useState(s.name);
  const [error, setError] = useState("");
  const km = s.distance / 1000;
  const facts = [`${km.toFixed(km < 10 ? 1 : 0)} km`, s.gain ? `↑${s.gain} m` : "", s.laps && s.laps > 1 ? `${s.laps} laps` : "", day(s.createdAt)].filter(Boolean).join(" · ");
  const run = async (p: Promise<string | null>) => { const e = await p; if (e) setError(e); else { setError(""); setMode("view"); } };
  return (
    <li className="saved-row">
      {mode === "rename" ? (
        <form className="save-row" onSubmit={(e) => { e.preventDefault(); void run(renameRoute(s.id, name)); }}>
          <input aria-label="Route name" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} autoFocus />
          <button type="submit" className="primary small-btn" disabled={busy === s.id || !name.trim()}>Save</button>
          <button type="button" className="link-btn" onClick={() => { setName(s.name); setMode("view"); }}>Cancel</button>
        </form>
      ) : (
        <button type="button" className="saved-open" onClick={() => void openSaved(s)} title="Show on the map">
          <span aria-hidden="true">{s.mode === "run" ? "🏃" : "🚴"}</span>
          <span className="saved-main"><b>{s.name}</b><small>{facts}</small></span>
        </button>
      )}
      {mode === "view" ? (
        <span className="saved-acts">
          <button type="button" className="link-btn" onClick={() => setMode("rename")}>Rename</button>
          <button type="button" className="link-btn" onClick={() => setMode("delete")}>Delete</button>
        </span>
      ) : mode === "delete" ? (
        <span className="saved-acts">
          <span>Delete for good?</span>
          <button type="button" className="secondary small-btn danger" disabled={busy === s.id} onClick={() => void run(deleteRoute(s.id))}>Delete</button>
          <button type="button" className="link-btn" onClick={() => setMode("view")}>Keep</button>
        </span>
      ) : null}
      {error ? <small className="save-error" role="alert">{error}</small> : null}
    </li>
  );
}

/** The "Saved routes" card in Routes. */
function SavedList() {
  const user = useAppState((s) => s.user);
  const { list, loading, error } = useSavedRoutes();
  return (
    <Card collapseKey="savedCard" id="savedCard" headingId="h-saved" title="Saved routes" step="★" meta={user ? `${list.length} of ${MAX_SAVED}` : undefined}>
      {!user ? (
        <p className="hint">Sign in to save routes to your account and use them on any device. <button type="button" className="link-btn" onClick={() => getService("account")?.open()}>Sign in</button></p>
      ) : loading ? <p className="hint">Loading your routes…</p>
        : error ? <p className="save-error" role="alert">{error}</p>
        : !list.length ? <p className="hint">No saved routes yet. Build one, then press Save under its elevation profile.</p>
        : <ul className="saved-list">{list.map((s) => <Row key={s.id} s={s} />)}</ul>}
    </Card>
  );
}

export function SavedRouteSlots() {
  const uid = useAppState((s) => s.user?.uid ?? null);
  useEffect(() => { void syncSavedRoutes(uid); }, [uid]);
  return (
    <>
      <InSlot name="planner.save"><SaveRoute /></InSlot>
      <InSlot name="planner.saved"><SavedList /></InSlot>
    </>
  );
}
