// Firebase web app config for the cyclical-85940 project (copied from the original
// firebase-config.js). These values identify the project; they are not secrets. Access to data is
// controlled by firestore.rules and the Auth settings (enabled sign-in methods and authorized
// domains) in the Firebase console.
// Google Analytics (measurementId) is left out on purpose: the app doesn't use it, and it would
// need a cookie consent notice.
export const firebaseConfig = {
  apiKey: "AIzaSyBuxDHzt1pECjUnguPr3V5jUGsbOanRMV4",
  authDomain: "cyclical-85940.firebaseapp.com",
  projectId: "cyclical-85940",
  storageBucket: "cyclical-85940.firebasestorage.app",
  messagingSenderId: "385011738855",
  appId: "1:385011738855:web:c4028822f196430fc29a42",
};

// Local emulators (VITE_FIREBASE_EMULATORS=true). The "demo-" project id means the emulators
// never touch the real project.
export const emulatorConfig = {
  projectId: "demo-cyclical",
  auth: "http://127.0.0.1:9299",
  firestore: { host: "127.0.0.1", port: 8285 },
};
