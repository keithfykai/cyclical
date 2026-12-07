// Garmin Personal API key: paste, verify, masked display, sync and remove. Rendered in the account
// dialog's profile section (signed in only). The key is saved to the account, encrypted on the
// coach Worker (/garmin-key); this browser only ever sees its last 4 characters.
import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { useAppState } from "../../app/store.ts";
import { connectGarmin, disconnectGarmin, initGarmin, lastSyncLabel, syncGarmin } from "./garminSync.ts";
import { OUTDATED_MESSAGE } from "../../services/garmin/garminAuth.ts";
import { useTrainingData } from "./hooks.ts";
import "./training.css";

export const GARMIN_KEY_HELP_URL = "https://connect.garmin.com/app/settings/personalApiToken";

export function GarminKeyCard({ compact = false }: { compact?: boolean }) {
  useEffect(() => { initGarmin(); }, []);
  const connected = useAppState((s) => s.garmin.connected);
  const syncing = useAppState((s) => s.garmin.syncing);
  const error = useAppState((s) => s.garmin.error);
  const lastSync = useAppState((s) => s.garmin.lastSync);
  const { maskedKey, connecting, removing, athleteName, configured, progress, serverOutdated } = useTrainingData();
  const [key, setKey] = useState("");
  const inputId = useId();

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!key.trim() || connecting) return;
    const ok = await connectGarmin(key);
    if (ok) setKey("");
  };
  const onRemove = () => {
    if (removing) return;
    if (window.confirm("Remove your Garmin key from your account? Garmin sync stops on every device.")) void disconnectGarmin();
  };

  return (
    <div className="garmin-key">
      {!compact && <h3>Garmin Connect</h3>}
      {!configured ? (
        <p className="hint">Garmin sync isn't configured on this site (it needs the coach server as a Garmin proxy).</p>
      ) : serverOutdated ? (
        <p className="hint" role="status">{OUTDATED_MESSAGE}.</p>
      ) : connected ? (
        <>
          <p className="hint">
            Connected{athleteName ? ` as ${athleteName}` : ""}. Key <span className="masked">{maskedKey}</span>.
            {" "}Last sync: {syncing ? `syncing… ${progress ? `(${progress} activities)` : ""}` : lastSyncLabel(lastSync)}.
          </p>
          <div className="row">
            <button type="button" className="secondary" onClick={() => void syncGarmin()} disabled={syncing}>{syncing ? "Syncing…" : "Sync now"}</button>
            <button type="button" className="link-btn" onClick={onRemove} disabled={removing}>{removing ? "Removing…" : "Remove key"}</button>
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
            {" "}Garmin's Personal API is for your own data only. Saved to your account, encrypted on Cyclical's server, so it works on every device you sign in on. Synced activities and health data are downloaded on each device.
          </p>
        </form>
      )}
      {error && <p className="tr-error" role="alert">{error}</p>}
    </div>
  );
}
