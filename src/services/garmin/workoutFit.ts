// A Garmin workout (lib/garminWorkout.ts) as a .fit workout file, written with Garmin's own FIT SDK.
// FIT stores step lengths in milliseconds or centimetres; power targets of 0-1000 mean % of FTP and
// heart-rate targets of 1-5 mean the device's own zones.
import { Encoder, Profile } from "@garmin/fitsdk";
import type { GarminStep, GarminWorkout } from "../../lib/garminWorkout.ts";

function stepMesg(x: GarminStep, i: number): Record<string, unknown> {
  if (x.kind === "repeat") return { messageIndex: i, durationType: "repeatUntilStepsCmplt", durationValue: x.from, targetValue: x.repeat, intensity: "active" };
  const len = x.meters !== undefined
    ? { durationType: "distance", durationValue: Math.round(x.meters * 100) }
    : { durationType: "time", durationValue: Math.round((x.seconds ?? 0) * 1000) };
  const target = x.target.type === "power"
    ? { targetType: "power", targetValue: 0, customTargetValueLow: x.target.low, customTargetValueHigh: x.target.high }
    : x.target.type === "hr"
      ? { targetType: "heartRate", targetValue: x.target.zone }
      : { targetType: "open", targetValue: 0 };
  return { messageIndex: i, wktStepName: x.name.slice(0, 40), ...len, ...target, intensity: x.intensity };
}

export function workoutFit(w: GarminWorkout, now = new Date()): Uint8Array {
  const e = new Encoder();
  // The SDK checks names and values against its profile as it writes; its typings only know the base message.
  const put = (num: number, m: Record<string, unknown>) => e.onMesg(num as Parameters<Encoder["onMesg"]>[0], m as Parameters<Encoder["onMesg"]>[1]);
  put(Profile.MesgNum.FILE_ID, { type: "workout", manufacturer: "development", product: 0, timeCreated: now, serialNumber: Math.floor(now.getTime() / 1000) >>> 0 });
  put(Profile.MesgNum.WORKOUT, { wktName: w.name, sport: w.sport, subSport: w.subSport, numValidSteps: w.steps.length });
  w.steps.forEach((x, i) => put(Profile.MesgNum.WORKOUT_STEP, stepMesg(x, i)));
  return e.close();
}
