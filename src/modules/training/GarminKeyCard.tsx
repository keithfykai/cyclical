// Garmin Personal API key: paste, verify, masked display, sync and remove. Rendered in the account
// dialog's profile section (signed in only). The key is kept in this browser's localStorage only —
// never Firestore or the coach.
import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { useAppState } from "../../app/store.ts";
import { connectGarmin, disconnectGarmin, initGarmin, lastSyncLabel, syncGarmin } from "./garminSync.ts";
import { useTrainingData } from "./hooks.ts";
import "./training.css";

export const GARMIN_KEY_HELP_URL = "https://connect.garmin.com/app/settings/personalApiToken";

export function GarminKeyCard({ compact = false }: { compact?: boolean }) {
  useEffect(() => { initGarmin(); }, []);
  const connected = useAppState((s) => s.garmin.connected);
  const syncing = useAppState((s) => s.garmin.syncing);
  const error = useAppState((s) => s.garmin.error);
  const lastSync = useAppState((s) => s.garmin.lastSync);
  const { maskedKey, connecting, athleteName, configured, progress } = useTrainingData();
  const [key, setKey] = useState("");
  const inputId = useId();

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!key.trim() || connecting) return;
    const ok = await connectGarmin(key);
    if (ok) setKey("");
  };
  const onRemove = () => {
    if (window.confirm("Remove your Garmin key and the Garmin data synced to this browser?")) disconnectGarmin();
  };

  return (
    <div className="garmin-key">
      {!compact && <h3>Garmin Connect</h3>}
      {!configured ? (
        <p className="hint">Garmin sync isn't configured on this site (it needs the coach server as a Garmin proxy).</p>
      ) : connected ? (
        <>
          <p className="hint">
            Connected{athleteName ? ` as ${athleteName}` : ""}. Key <span className="masked">{maskedKey}</span>.
            {" "}Last sync: {syncing ? `syncing… ${progress ? `(${progress} activities)` : ""}` : lastSyncLabel(lastSync)}.
          </p>
          <div className="row">
            <button type="button" className="secondary" onClick={() => void syncGarmin()} disabled={syncing}>{syncing ? "Syncing…" : "Sync now"}</button>
            <button type="button" className="link-btn" onClick={onRemove}>Remove key</button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => void onSubmit(e)} className="garmin-key">
          <label htmlFor={inputId}><b>Garmin Personal API key</b></label>
          <div className="row">
            <input
              id={inputId}
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste your key"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
            <button type="submit" className="secondary" disabled={connecting || !key.trim()}>{connecting ? "Connecting…" : "Connect"}</button>
          </div>
          <p className="hint">
            Create a key in <a href={GARMIN_KEY_HELP_URL} target="_blank" rel="noopener noreferrer">Garmin Connect → Settings → Personal API</a>.
            {" "}Garmin's Personal API is for your own data only. Your key stays in this browser, under this account (it isn't uploaded to your account, so add it again on another device). Garmin requests pass through Cyclical's coach server, which doesn't store them.
          </p>
        </form>
      )}
      {error && <p className="tr-error" role="alert">{error}</p>}
    </div>
  );
}
