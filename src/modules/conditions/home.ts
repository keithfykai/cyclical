// Home: set, save and restore (app.js setHome, saveHome, restoreHome, lines ~640-680). The home
// marker is drawn by the conditions map effects. Saved to localStorage `home` (frozen key); the
// account module is told about local changes, but not about ones it applied itself (remote).
import type { LngLat } from "../../lib/index.ts";
import { getAppState, getService, setAppState } from "../../app/store.ts";
import { coordLabel, reverseGeocode } from "../../shared/places.ts";
import { STORAGE_KEYS, readJson, writeStorage } from "../../shared/storage.ts";

function saveHome(remote: boolean): void {
  const home = getAppState().home;
  writeStorage(STORAGE_KEYS.home, home ? JSON.stringify(home) : null);
  if (!remote) getService("account")?.changed("home");
}

export function setHome(p: LngLat | null, label?: string, opts: { remote?: boolean } = {}): void {
  const remote = !!opts.remote;
  if (!p) {
    setAppState({ home: null });
  } else {
    const home = { p, label: label || coordLabel(p) };
    setAppState({ home });
    if (!label) {
      void reverseGeocode(p).then((name) => {
        const cur = getAppState().home;
        if (name && cur && cur.p === p) {
          setAppState({ home: { p, label: name } });
          saveHome(false); // as the original: by now this is a local change
        }
      });
    }
  }
  saveHome(remote);
}

export function restoreHome(): void {
  const saved = readJson<{ p?: unknown; label?: string }>(STORAGE_KEYS.home);
  if (saved && Array.isArray(saved.p) && saved.p.length === 2 && saved.p.every(Number.isFinite)) {
    // At boot the original's onUserDataChange was still a no-op, so restoring isn't reported.
    setHome(saved.p as LngLat, saved.label, { remote: true });
  }
}
