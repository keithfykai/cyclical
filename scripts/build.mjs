// Builds the static site into dist/ for Vercel and GitHub Pages:
// runs the tests, copies the site's own files and writes config.js from environment variables.
//
//   MAPBOX_TOKEN=pk.... COACH_URL=https://.../chat node scripts/build.mjs
//
// MAPBOX_TOKEN is required. COACH_URL, TELEGRAM_BOT and DATAGOV_API_KEY are optional.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const OUT = join(ROOT, "dist");

const env = (k) => (process.env[k] || "").trim();
const token = env("MAPBOX_TOKEN");
if (!token) {
  console.error("MAPBOX_TOKEN is not set. Add it as an environment variable (Vercel) or repository secret (GitHub Pages).");
  process.exit(1);
}
if (!token.startsWith("pk.")) {
  console.error("MAPBOX_TOKEN must be a public (pk.) Mapbox token: it is sent to every visitor's browser.");
  process.exit(1);
}

if (!process.argv.includes("--skip-tests")) {
  execFileSync(process.execPath, ["--test", "tests/*.test.js", "coach-worker/test/*.test.js"], { cwd: ROOT, stdio: "inherit" });
}

// Site files: top-level pages, styles, scripts and images, plus data/. Never config*.js (written
// below), never the Worker, tests, scripts or anything secret.
const SITE_EXT = /\.(html|css|js|mjs|svg|png|jpg|webp|ico|webmanifest)$/i;
const SKIP = new Set(["config.js", "config.example.js"]);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
const copied = [];
for (const name of readdirSync(ROOT)) {
  const p = join(ROOT, name);
  if (!statSync(p).isFile() || SKIP.has(name) || name.startsWith(".") || !SITE_EXT.test(name)) continue;
  cpSync(p, join(OUT, name));
  copied.push(name);
}
cpSync(join(ROOT, "data"), join(OUT, "data"), { recursive: true });
writeFileSync(join(OUT, ".nojekyll"), "");

const config = {
  MAPBOX_TOKEN: token,
  DATAGOV_API_KEY: env("DATAGOV_API_KEY"),
  COACH_URL: env("COACH_URL"),
  TELEGRAM_BOT: env("TELEGRAM_BOT").replace(/^@/, ""),
};
writeFileSync(join(OUT, "config.js"), `window.APP_CONFIG = ${JSON.stringify(config, null, 2)};\n`);

console.log(`Built dist/: ${copied.join(", ")}, data/, config.js (coach ${config.COACH_URL ? "connected" : "not connected"})`);
