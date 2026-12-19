// Pure geometry, scoring and formatting helpers: the typed port of the original lib.js.
// No DOM or network access here, so everything can be unit-tested (src/lib/lib.test.ts).
// Import as `import * as L from "../lib/index.ts"`, the same way app.js did with lib.js.
// Files use explicit .ts extensions so plain Node (type stripping) can load them through the
// root lib.js shim, which coach-worker and tests-firebase still import.
export * from "./geo.ts";
export * from "./network.ts";
export * from "./route.ts";
export * from "./conditions.ts";
export * from "./live.ts";
export * from "./coach.ts";
export * from "./account.ts";
export * from "./zwift.ts";
export * from "./polyline.ts";
export * from "./garminWorkout.ts";
