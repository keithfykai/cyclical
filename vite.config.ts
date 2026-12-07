import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

// Served from https://keithfykai.github.io/cyclical/ in production. BASE_PATH overrides it, for
// example BASE_PATH=/ for a host that serves the site at the root (Vercel).
// `vite preview` serves the built dist/, so it uses the production base too.
export default defineConfig(({ command, isPreview }) => ({
  base: command === "build" || isPreview ? process.env.BASE_PATH || "/cyclical/" : "/",
  plugins: [react()],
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
