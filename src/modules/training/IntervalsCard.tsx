// Profile › Connected apps › Intervals.icu: connect with a personal API key, sync, disconnect.
// Logic: intervalsSync.ts.
import { useState } from "react";
import { connectIntervals, disconnectIntervals, syncIntervals, useIntervals } from "./intervalsSync.ts";

const DEVICES = ["COROS", "WHOOP", "Polar", "Suunto", "Wahoo", "Zwift", "Oura", "Garmin", "Apple Health*"];

export function IntervalsCard() {
  const iv = useIntervals();
  const [key, setKey] = useState("");
  const [confirm, setConfirm] = useState(false);
  const connected = !!iv.status?.connected;
  const when = iv.lastSync ? new Date(iv.lastSync).toLocaleString("en-SG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
  return (
    <div className="iv-card">
      <div className="iv-head">
        <h3>Intervals.icu</h3>
        <span className={connected ? "iv-state on" : "iv-state"}>{connected ? "Connected" : "Not connected"}</span>
      </div>
      <p className="hint">One connection for many devices: workouts and sleep, HRV and resting heart rate from</p>
      <ul className="iv-devices" aria-label="Devices through Intervals.icu">{DEVICES.map((d) => <li key={d}>{d}</li>)}</ul>
      {connected ? (
        <>
          <p className="iv-who">
            {iv.status?.athlete?.name ? <>Connected as <b>{iv.status.athlete.name}</b></> : "Connected"}
            {iv.status?.last4 ? <> · key ending {iv.status.last4}</> : null}
            {when ? <> · synced {when}</> : null}
          </p>
          <div className="iv-acts">
            <button type="button" className="secondary small-btn" disabled={!!iv.busy} onClick={() => void syncIntervals(true)}>{iv.busy === "syncing" ? "Syncing…" : "Sync now"}</button>
            {confirm ? (
              <>
                <span className="hint">Disconnect and remove its workouts from this device?</span>
                <button type="button" className="danger small-btn" disabled={!!iv.busy} onClick={() => { setConfirm(false); void disconnectIntervals(); }}>Disconnect</button>
                <button type="button" className="secondary small-btn" onClick={() => setConfirm(false)}>Keep</button>
              </>
            ) : <button type="button" className="link-btn" onClick={() => setConfirm(true)}>Disconnect</button>}
          </div>
          <details className="iv-more">
            <summary>Send workouts to your watch</summary>
            <p>Send your plan from <b>Training › Your training plan</b>. It goes to your Intervals.icu calendar; to have Intervals.icu put it on your Garmin, COROS, Wahoo or Zwift, open Intervals.icu › Settings › Connections and turn on <b>Upload planned workouts</b> for that device. Intervals.icu sends about the next 7 days.</p>
          </details>
        </>
      ) : (
        <form className="iv-form" onSubmit={(e) => { e.preventDefault(); void connectIntervals(key).then((ok) => { if (ok) setKey(""); }); }}>
          <ol className="iv-steps">
            <li>Make a free account at <a href="https://intervals.icu" target="_blank" rel="noopener">intervals.icu</a> and connect your devices there (Settings › Connections).</li>
            <li>Copy your API key: Intervals.icu › Settings › <b>Developer settings</b> › API key.</li>
            <li>Paste it here. It’s saved to your account, encrypted on Cyclical’s server, and never shown again.</li>
          </ol>
          <div className="iv-row">
            <label htmlFor="iv-key" className="sr-only">Intervals.icu API key</label>
            <input id="iv-key" type="password" autoComplete="off" spellCheck={false} placeholder="Paste your API key" value={key} onChange={(e) => setKey(e.target.value)} />
            <button type="submit" className="primary" disabled={!key.trim() || !!iv.busy}>{iv.busy === "connecting" ? "Checking…" : "Connect"}</button>
          </div>
          <p className="hint small">*Apple Health has no direct link to Intervals.icu: use an iPhone app such as HealthFit to send your Apple Health workouts and sleep there.</p>
        </form>
      )}
      {iv.error ? <p className="ch-error" role="alert">{iv.error}</p> : null}
      {iv.note ? <p className="hint" role="status">{iv.note}</p> : null}
    </div>
  );
}
