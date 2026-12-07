// Activity model for Garmin-synced workouts (run_bro src/models/Activity.ts, trimmed to what the
// web app shows: no GPS route points or FIT-derived splits).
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
  source: "garmin";
  garminId?: string;
}
