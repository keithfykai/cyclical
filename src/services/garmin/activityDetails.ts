// Splits + GPS track per Garmin activity, kept in IndexedDB (a run's track is ~100–200 KB, too
// much for localStorage across dozens of runs). Like the rest of the Garmin data it stays in this
// browser and is never written to Firestore. Every call degrades to "nothing stored" when
// IndexedDB is unavailable (private windows, blocked storage).
import { downloadActivityFile } from "./garminApi.ts";
import { parseActivityFile } from "./garminFitParser.ts";
import type { ActivityDetails } from "./types.ts";

const DB_NAME = "cyclical-garmin";
const STORE = "activityDetails";

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "activityId" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const req = fn(db.transaction(STORE, mode).objectStore(STORE));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

export async function getActivityDetails(activityId: string): Promise<ActivityDetails | null> {
  return (await run<ActivityDetails | undefined>("readonly", (s) => s.get(activityId))) ?? null;
}

export async function putActivityDetails(details: ActivityDetails): Promise<boolean> {
  return (await run("readwrite", (s) => s.put(details))) !== null;
}

/** Ids of activities that already have details stored. */
export async function storedDetailIds(): Promise<Set<string>> {
  const keys = await run<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
  return new Set((keys ?? []).map(String));
}

export async function clearActivityDetails(): Promise<void> {
  await run("readwrite", (s) => s.clear());
}

/** Download one activity's original file from Garmin and parse it. Throws on any failure. */
export async function fetchActivityDetails(activityId: string, garminId: string): Promise<ActivityDetails> {
  const parsed = parseActivityFile(await downloadActivityFile(garminId));
  return { activityId, ...parsed, fetchedAt: Date.now() };
}
