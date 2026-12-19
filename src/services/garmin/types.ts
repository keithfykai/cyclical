// Activity model for Garmin-synced workouts (run_bro src/models/Activity.ts). Splits and the GPS
// track come from the original FIT file and are stored separately (IndexedDB, activityDetails.ts)
// because they are too large for localStorage.
export type ActivityType =
  | "running"
  | "trail_running"
  | "cycling"
  | "swimming"
  | "walking"
  | "elliptical"
  | "strength"
  | "other";

export interface HRZoneData {
  zone1: number; // seconds in zone
  zone2: number;
  zone3: number;
  zone4: number;
  zone5: number;
}

export interface TrainingActivity {
  id: string;
  name: string;
  type: ActivityType;
  startTime: number; // unix ms
  endTime: number;
  movingTime?: number; // seconds
  isIndoor?: boolean;
  distance: number; // km
  duration: number; // seconds
  avgPace: number; // seconds per km
  avgSpeed?: number; // km/h
  avgHeartRate?: number;
  maxHeartRate?: number;
  hrZones?: HRZoneData;
  elevationGain?: number;
  elevationLoss?: number;
  avgCadence?: number;
  avgPower?: number;
  calories?: number;
  vo2Max?: number;
  trainingLoad?: number;
  aerobicTrainingEffect?: number;
  anaerobicTrainingEffect?: number;
  /** Where it came from: Garmin directly, or Intervals.icu (COROS, Polar, Suunto, Wahoo, Zwift…). */
  source: "garmin" | "intervals";
  garminId?: string;
}

/** One split derived from the FIT records (1 km by default). */
export interface Split {
  splitNumber: number;
  distance: number; // km
  duration: number; // seconds
  pace: number; // seconds per km
  avgHeartRate?: number; // bpm
  elevation?: number; // net altitude change over the split, m
}

export interface RoutePoint {
  latitude: number;
  longitude: number;
  altitude?: number; // m
  timestamp: number; // unix ms
  heartRate?: number;
  cadence?: number; // steps/min (runs) or rpm (rides)
  power?: number; // W
}

/** Splits + GPS track for one activity, from its original FIT file. */
export interface ActivityDetails {
  activityId: string; // TrainingActivity.id
  splits: Split[];
  routePoints: RoutePoint[];
  bestPace?: number; // fastest full split, sec/km
  fetchedAt: number; // unix ms
}
