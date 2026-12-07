// Firebase, loaded on demand (account.js load()). The original imported SDK 12.19.0 from Google's
// CDN; this uses the npm firebase@12 package through dynamic import(), so the SDK is a separate
// chunk and the rest of the app works if it fails to load. One promise per page: React StrictMode's
// double effects must not call initializeApp or connect the emulators twice (both throw).
import type { FirebaseApp } from "firebase/app";
import type { Auth } from "firebase/auth";
import type { Firestore } from "firebase/firestore";
import { emulatorConfig, firebaseConfig } from "../../firebase-config.ts";

export type AuthModule = typeof import("firebase/auth");
export type FirestoreModule = typeof import("firebase/firestore");

export interface FirebaseHandles {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  /** The firebase/auth module. */
  A: AuthModule;
  /** The firebase/firestore module. */
  F: FirestoreModule;
}

let loading: Promise<FirebaseHandles> | null = null;

/** Load and initialise Firebase once. With `emulators`, use project demo-cyclical and the local emulators. */
export function loadFirebase(emulators: boolean): Promise<FirebaseHandles> {
  if (!loading) {
    loading = (async () => {
      const [appM, A, F] = await Promise.all([import("firebase/app"), import("firebase/auth"), import("firebase/firestore")]);
      const cfg = emulators ? { ...firebaseConfig, projectId: emulatorConfig.projectId } : firebaseConfig;
      const app = appM.initializeApp(cfg);
      const auth = A.getAuth(app);
      const db = F.getFirestore(app);
      if (emulators) {
        A.connectAuthEmulator(auth, emulatorConfig.auth, { disableWarnings: true });
        F.connectFirestoreEmulator(db, emulatorConfig.firestore.host, emulatorConfig.firestore.port);
      }
      return { app, auth, db, A, F };
    })();
    // A failed load can be retried on the next call (e.g. after the connection comes back).
    loading.catch(() => { loading = null; });
  }
  return loading;
}
