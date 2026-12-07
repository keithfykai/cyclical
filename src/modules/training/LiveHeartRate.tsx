// Live heart rate from a Bluetooth heart-rate broadcast (Garmin watch: "Broadcast Heart Rate").
// Garmin's Personal API isn't real-time, so this reads the watch directly with Web Bluetooth and
// shows bpm, the current zone (Garmin's zones, else max HR, else 220 − age) and alerts that follow
// the coach's training approach (MAF cap, polarised easy days).
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useAppState } from "../../app/store.ts";
import { coachProfileAndPlan, todaySg } from "./coachData.ts";
import {
  bluetoothUnsupportedReason, connectHeartRate, disconnectHeartRate, getBleState, retainHeartRateView, subscribeBle,
} from "./heartRateBle.ts";
import { hrAlert, isEasyDay, resolveZones, zoneFor } from "./hr.ts";
import { useTrainingData } from "./hooks.ts";
import "./training.css";

function readCoach() {
  const { profile, plan } = coachProfileAndPlan();
  return { profile, easyDay: isEasyDay(plan, todaySg()) };
}

const METHOD_LABEL: Record<string, string> = {
  polarised: "Polarised", classic: "Classic", maf: "MAF", time_crunched: "Time-crunched", norwegian: "Norwegian",
};

export function LiveHeartRateSlot() {
  const ble = useSyncExternalStore(subscribeBle, getBleState, getBleState);
  const mode = useAppState((s) => s.mode);
  const { zones: garminZones, garminAge } = useTrainingData();
  const unsupported = useMemo(() => bluetoothUnsupportedReason(), []);
  // Tick while connected (signal freshness) and re-read the coach profile/plan every 30 s
  // (approach, age, max HR, today's session).
  const [now, setNow] = useState(() => Date.now());
  const [coach, setCoach] = useState(readCoach);
  useEffect(() => retainHeartRateView(), []);
  useEffect(() => {
    setCoach(readCoach());
    if (ble.status !== "connected") return;
    const t = setInterval(() => setNow(Date.now()), 2000);
    const c = setInterval(() => setCoach(readCoach()), 30_000);
    return () => { clearInterval(t); clearInterval(c); };
  }, [ble.status]);

  const age = coach.profile?.age ?? garminAge ?? undefined;
  const zones = resolveZones({ garmin: garminZones, sport: mode === "swim" ? null : mode, maxHr: coach.profile?.max_hr, age });
  const live = ble.status === "connected" && ble.bpm != null && ble.at != null && now - ble.at < 5000;
  const bpm = live ? (ble.bpm as number) : null;
  const zone = bpm != null && zones ? zoneFor(bpm, zones) : null;
  const alert = bpm != null ? hrAlert({ bpm, zones, methodology: coach.profile?.methodology, age, easyDay: coach.easyDay }) : null;
  const method = coach.profile?.methodology;

  return (
    <div className="tr-section hr-live" aria-live="polite">
      <div className="sub-head">
        <h3>Live heart rate</h3>
        {ble.status === "connected" && <span className="meta">{ble.deviceName}</span>}
      </div>
      {unsupported ? (
        <p className="hint">{unsupported}</p>
      ) : ble.status === "connected" ? (
        <>
          <div className="tr-row">
            <span className="bpm">{bpm ?? "--"}<small>bpm</small></span>
            {zone != null && zones && (
              <span>
                <b>{zone === 0 ? "Below zone 1" : `Zone ${zone}`}</b>
                {zone > 0 && <span className="meta"> {zones.floors[zone - 1]}–{zone < 5 ? (zones.floors[zone] as number) - 1 : zones.maxHr}</span>}
              </span>
            )}
            {!live && <span className="hint">No signal. Is broadcasting still on?</span>}
            {live && ble.contact === false && <span className="hint">Poor skin contact.</span>}
          </div>
          {zones && (
            <div className="hr-zone-bar" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((z) => <span key={z} className={zone != null && zone >= z ? "on" : ""} />)}
            </div>
          )}
          {alert && <p className={`hr-alert ${alert.level}`} role={alert.level === "warn" ? "alert" : undefined}>{alert.text}</p>}
          <p className="hint">
            {zones
              ? zones.source === "garmin" ? "Zones from Garmin Connect." : zones.source === "profile" ? `Zones from your max HR (${zones.maxHr}).` : `Zones from 220 − age (max ${zones.maxHr}).`
              : "Add your age or max HR in the coach profile (or sync Garmin) to see zones."}
            {method ? ` Alerts follow your ${METHOD_LABEL[method] ?? method} approach${coach.easyDay ? " (easy day today)" : ""}.` : ""}
          </p>
          <div><button type="button" className="secondary" onClick={disconnectHeartRate}>Disconnect</button></div>
        </>
      ) : (
        <>
          <p className="hint">Turn on <b>Broadcast Heart Rate</b> on your Garmin watch (or use any Bluetooth heart-rate strap), then connect.</p>
          <div><button type="button" className="secondary" onClick={() => void connectHeartRate()} disabled={ble.status === "connecting"}>
            {ble.status === "connecting" ? "Connecting…" : "Connect heart-rate sensor"}
          </button></div>
          {ble.message && <p className={ble.status === "error" ? "tr-error" : "hint"}>{ble.message}</p>}
        </>
      )}
    </div>
  );
}
