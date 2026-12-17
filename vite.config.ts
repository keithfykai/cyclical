import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

/**
 * Dev only: reload the page when a plain .ts module changes. The store, coach, account and Garmin
 * modules hold one live copy each; swapping one into an open page leaves two running, and the old
 * one can save stale data (such as a plan that was just cleared). Components (.tsx) still hot-swap.
 */
const reloadOnLogicChange: Plugin = {
  name: "reload-on-logic-change",
  apply: "serve",
  handleHotUpdate({ file, server }) {
    if (!/\/src\/.*\.ts$/.test(file) || /\.test\.ts$/.test(file)) return;
    server.ws.send({ type: "full-reload" });
    return [];
  },
};

// Served from https://keithfykai.github.io/cyclical/ in production. BASE_PATH overrides it, for
// example BASE_PATH=/ for a host that serves the site at the root (Vercel).
// `vite preview` serves the built dist/, so it uses the production base too.
export default defineConfig(({ command, isPreview }) => ({
  base: command === "build" || isPreview ? process.env.BASE_PATH || "/cyclical/" : "/",
  plugins: [react(), reloadOnLogicChange],
  build: {
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        app: resolve(import.meta.dirname, "app.html"),
      },
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
}));
