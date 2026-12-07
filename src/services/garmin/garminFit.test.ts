// Port of run_bro src/services/garmin/garminFit.test.ts to vitest. Encodes synthetic activities
// with Garmin's own FIT encoder (@garmin/fitsdk), wraps them in a ZIP the way the download-service
// returns them, and checks the parsed splits and GPS track.
import { describe, expect, it } from "vitest";
import { zipSync } from "fflate";
import { Encoder, Profile } from "@garmin/fitsdk";
import { buildRoutePoints, buildSplits, extractFitBytes, MAX_ROUTE_POINTS, parseActivityFile } from "./garminFitParser.ts";

function check(condition: unknown, message: string) {
  expect(condition, message).toBeTruthy();
}

describe('garminFitParser', () => {
const near = (a: number | undefined, b: number, tol: number) => a != null && Math.abs(a - b) <= tol;

const DEG_TO_SEMI = 2 ** 31 / 180;
const START = new Date('2026-12-01T06:00:00Z');
const SPEED = 4; // m/s → 250 s per km

function encodeRun(options: { seconds: number; gps: boolean; pauseAt?: number; pauseSec?: number; sport?: string }): Uint8Array {
  const enc = new Encoder();
  enc.writeMesg({
    mesgNum: Profile.MesgNum.FILE_ID,
    type: 'activity',
    manufacturer: 'development',
    product: 0,
    timeCreated: START,
    serialNumber: 1234,
  } as any);
  let pausedFor = 0;
  for (let s = 0; s <= options.seconds; s++) {
    if (options.pauseAt != null && s === options.pauseAt) pausedFor = options.pauseSec ?? 0;
    const d = s * SPEED;
    const km = Math.floor(d / 1000);
    enc.writeMesg({
      mesgNum: Profile.MesgNum.RECORD,
      timestamp: new Date(START.getTime() + (s + pausedFor) * 1000),
      distance: d,
      enhancedAltitude: 100 + d * 0.01, // +10 m per km
      heartRate: 140 + km * 10,          // 140 / 150 / 160 per km
      cadence: 85,                       // per leg → 170 spm
      power: 250,
      ...(options.gps
        ? {
            positionLat: Math.round((1.3 + d / 111_000) * DEG_TO_SEMI),
            positionLong: Math.round(103.8 * DEG_TO_SEMI),
          }
        : {}),
    } as any);
  }
  enc.writeMesg({
    mesgNum: Profile.MesgNum.SESSION,
    timestamp: new Date(START.getTime() + options.seconds * 1000),
    startTime: START,
    sport: options.sport ?? 'running',
    totalElapsedTime: options.seconds,
    totalTimerTime: options.seconds,
    totalDistance: options.seconds * SPEED,
  } as any);
  return enc.close();
}

it('parses a ZIP holding a 2.6 km outdoor run into splits and a GPS track', () => {
  const fit = encodeRun({ seconds: 650, gps: true });
  const zip = zipSync({ 'readme.txt': new TextEncoder().encode('x'), '123456789_ACTIVITY.fit': fit });
  check(extractFitBytes(zip).length === fit.length, 'extracts the .fit entry from the ZIP');

  const { splits, routePoints, bestPace } = parseActivityFile(zip);
  check(splits.length === 3, `3 splits (2 full + 0.6 km partial), got ${splits.length}`);
  check(splits[0]?.distance === 1 && splits[1]?.distance === 1, 'first two splits are 1 km');
  check(near(splits[2]?.distance, 0.6, 0.01), `partial split 0.6 km, got ${splits[2]?.distance}`);
  check(splits[0]?.duration === 250 && splits[1]?.duration === 250, `split durations 250 s, got ${splits.map((s) => s.duration)}`);
  check(near(splits[2]?.duration, 150, 1), `partial duration 150 s, got ${splits[2]?.duration}`);
  check(splits[0]?.pace === 250, `pace 250 s/km, got ${splits[0]?.pace}`);
  check(near(splits[0]?.avgHeartRate, 140, 1), `split 1 HR ≈140, got ${splits[0]?.avgHeartRate}`);
  check(near(splits[1]?.avgHeartRate, 150, 1), `split 2 HR ≈150, got ${splits[1]?.avgHeartRate}`);
  check(near(splits[2]?.avgHeartRate, 160, 1), `split 3 HR ≈160, got ${splits[2]?.avgHeartRate}`);
  check(splits[0]?.elevation === 10 && splits[1]?.elevation === 10, `net elevation +10 m/km, got ${splits.map((s) => s.elevation)}`);
  check(splits[2]?.elevation === 6, `partial net elevation +6 m, got ${splits[2]?.elevation}`);
  check(splits.map((s) => s.splitNumber).join() === '1,2,3', 'split numbers 1..3');
  check(bestPace === 250, `bestPace 250, got ${bestPace}`);

  check(routePoints.length === 651, `651 route points, got ${routePoints.length}`);
  check(routePoints.length <= MAX_ROUTE_POINTS, 'route within cap');
  const p0 = routePoints[0];
  check(near(p0?.latitude, 1.3, 1e-5) && near(p0?.longitude, 103.8, 1e-5), `semicircles → degrees, got ${p0?.latitude},${p0?.longitude}`);
  check(p0?.timestamp === START.getTime(), 'timestamp in unix ms');
  check(near(p0?.altitude, 100, 0.3), `altitude ≈100, got ${p0?.altitude}`);
  check(p0?.cadence === 170, `running cadence doubled to spm, got ${p0?.cadence}`);
  check(p0?.heartRate === 140 && p0?.power === 250, 'HR and power carried onto route points');
  const last = routePoints[routePoints.length - 1];
  check(last.timestamp - p0.timestamp === 650_000, 'route ends at the last record');

});

it('parses a bare FIT with no GPS and a 60 s pause', () => {
  const fit = encodeRun({ seconds: 500, gps: false, pauseAt: 100, pauseSec: 60 });
  const { splits, routePoints } = parseActivityFile(fit);
  check(splits.length === 2, `2 full splits, got ${splits.length}`);
  check(splits[0]?.duration === 310, `pause counted in elapsed split time (310 s), got ${splits[0]?.duration}`);
  check(near(splits[0]?.avgHeartRate, 140, 1), `pause gap doesn't skew HR, got ${splits[0]?.avgHeartRate}`);
  check(routePoints.length === 0, 'no GPS → no route points');
});

it('downsamples long tracks and rejects junk input', () => {
  const records = Array.from({ length: 5000 }, (_, i) => ({
    timestamp: new Date(START.getTime() + i * 1000),
    positionLat: Math.round((1.3 + i * 1e-5) * DEG_TO_SEMI),
    positionLong: Math.round(103.8 * DEG_TO_SEMI),
    distance: i * 3,
  }));
  const route = buildRoutePoints(records);
  check(route.length === MAX_ROUTE_POINTS, `downsampled to ${MAX_ROUTE_POINTS}, got ${route.length}`);
  check(route[0].timestamp === records[0].timestamp.getTime(), 'keeps first point');
  check(route[route.length - 1].timestamp === records[4999].timestamp.getTime(), 'keeps last point');
  check(buildSplits(records).length === 15, `15 km of records → 15 splits, got ${buildSplits(records).length}`);

  let threw = false;
  try {
    parseActivityFile(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]));
  } catch {
    threw = true;
  }
  check(threw, 'junk bytes throw (caller catches per activity)');

  threw = false;
  try {
    parseActivityFile(zipSync({ 'notes.txt': new TextEncoder().encode('no fit here') }));
  } catch {
    threw = true;
  }
  check(threw, 'ZIP without a .fit throws');
});

it('does not double cycling cadence', () => {
  const { routePoints } = parseActivityFile(encodeRun({ seconds: 30, gps: true, sport: 'cycling' }));
  check(routePoints[0]?.cadence === 85, `cycling cadence stays rpm, got ${routePoints[0]?.cadence}`);
});
});
