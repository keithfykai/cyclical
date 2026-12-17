// The coach's plan for the home page's cards.
import { useEffect, useState, useSyncExternalStore } from "react";
import { useService } from "../../app/store.ts";
import { getCoachEngine } from "../coach/coachEngine.ts";
import { coachProfileAndPlan } from "../training/coachData.ts";

/** Re-render on coach changes, on focus, and every minute (plan ticks and the date roll over). */
export function useCoachPlan() {
  const engine = getCoachEngine();
  useSyncExternalStore(engine.subscribe, engine.getVersion, engine.getVersion);
  useService("coach"); // re-render when the coach registers (its live state replaces the saved copy)
  const [, setTick] = useState(0);
  useEffect(() => {
    const re = () => setTick((n) => n + 1);
    window.addEventListener("focus", re);
    const t = setInterval(re, 60_000);
    return () => { window.removeEventListener("focus", re); clearInterval(t); };
  }, []);
  return coachProfileAndPlan().plan;
}
