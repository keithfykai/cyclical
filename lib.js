// Compatibility shim: coach-worker/test/telegram.test.js and tests-firebase/telegram.test.js were
// copied unchanged from the original app and import "../../lib.js" / "../lib.js". The real code
// is the TypeScript port in src/lib/. Node 23.6+ loads .ts files natively (type stripping).
export * from "./src/lib/index.ts";
