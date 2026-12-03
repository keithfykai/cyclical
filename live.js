// Live session: follows the rider along the selected route, watches the route ahead for lightning,
// heavy rain, flood alerts, rider-reported obstacles and LTA incidents, and proposes a change of
// plan (a detour, heading to the finish, or the nearest shelter). The rider always decides: a
// proposal is drawn as a dashed line with Accept and Keep my route. The AI coach can be told about
// new hazards and can ask for a different proposal, but it goes through the same functions.
import * as L from "./lib.js";

const OBSTACLE_KINDS = {
  closed: { label: "Road or path closed", emoji: "⛔" },
  flooded: { label: "Flooded", emoji: "🌊" },
  works: { label: "Construction", emoji: "🚧" },
  other: { label: "Obstacle", emoji: "⚠️" },
};
const CLEARANCE = 80;          // a detour must stay this far from the hazard
const MAX_DETOUR_TRIES = 6;    // Mapbox requests per detour
const LEAVE_BEFORE = 500;      // leave the route this far before a hazard
const REPORT_AHEAD = 50;       // "report here" pins the obstacle this far ahead of the rider
const MIN_ACCURACY = 100;      // ignore GPS fixes less accurate than this, in metres
const EVAL_EVERY = 10 * 1000;  // re-check hazards at most this often on position updates

export function initLive(app) {
  const $ = (s) => document.querySelector(s);
  const esc = app.escapeHtml;
  const { map } = app;

  const s = {
    active: false, simulated: false, watchId: null, simTimer: null,
    pos: null, idx: 0, onRoute: true, lastEval: 0,
    obstacles: [], obstacleMarkers: [], nextObstacleId: 1,
    hazards: [], handled: new Set(), cleared: new Set(), // cleared: hazards an accepted detour goes round
    proposal: null, busy: false, riderMarker: null,
  };

  // ---------- Map layers ----------
  const empty = () => ({ type: "FeatureCollection", features: [] });
  function proposalData() {
    if (!s.proposal || !s.proposal.coords) return empty();
    return { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: s.proposal.coords } }] };
  }
  function addLayers() {
    if (map.getSource("proposal")) return;
    map.addSource("proposal", { type: "geojson", data: proposalData() });
    map.addLayer({
      id: "proposal", type: "line", source: "proposal",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#16a34a", "line-width": 5, "line-opacity": 0.9, "line-dasharray": [1.2, 1.2] },
    });
  }
  map.on("style.load", addLayers);
  if (map.isStyleLoaded()) addLayers();
  const drawProposal = () => { const src = map.getSource("proposal"); if (src) src.setData(proposalData()); };

  function setRider(p) {
    if (!p) { if (s.riderMarker) s.riderMarker.remove(); s.riderMarker = null; return; }
    if (!s.riderMarker) {
      const el = document.createElement("div");
      el.className = "rider-dot";
      el.title = "You";
      s.riderMarker = new app.mapboxgl.Marker({ element: el }).setLngLat(p).addTo(map);
    } else s.riderMarker.setLngLat(p);
  }

  function renderObstacleMarkers() {
    s.obstacleMarkers.splice(0).forEach((m) => m.remove());
    for (const o of s.obstacles) {
      const el = document.createElement("div");
      el.className = "obstacle-chip";
      el.title = `${o.label} (tap to remove)`;
      el.textContent = OBSTACLE_KINDS[o.kind].emoji;
      el.addEventListener("click", (e) => { e.stopPropagation(); removeObstacle(o.id); });
      s.obstacleMarkers.push(new app.mapboxgl.Marker({ element: el }).setLngLat(o.p).addTo(map));
    }
  }

  // ---------- Route and progress ----------
  const route = () => app.getRoute();
  const finishPoint = () => app.finishPoint();
  function progress() {
    const r = route();
    if (!r) return { doneM: 0, remainingM: 0 };
    const doneM = s.active ? r.samples[s.idx].d : 0;
    return { doneM, remainingM: r.distance - doneM };
  }

  function onFix(p, accuracy = 0) {
    if (accuracy > MIN_ACCURACY) return;
    const r = route();
    if (!r) return;
    s.pos = p;
    const t = L.trackProgress(r.samples, p, s.idx);
    s.idx = t.idx;
    s.onRoute = t.onRoute;
    setRider(p);
    render();
    if (Date.now() - s.lastEval > EVAL_EVERY) evaluate();
  }

  // ---------- Session ----------
  function start({ simulate = false } = {}) {
    const r = route();
    if (!r || s.active) return;
    s.active = true;
    s.simulated = simulate;
    s.idx = 0;
    s.pos = r.samples[0].p;
    s.handled.clear(); s.cleared.clear();
    if (simulate) {
      // Demo mode: moves along the route at about 200 m/s so a whole ride plays in a few minutes.
      s.simTimer = setInterval(() => {
        const rr = route();
        if (!rr) return stop();
        if (s.busy || s.proposal) return; // the demo rider waits for your decision
        const next = rr.samples.findIndex((x) => x.d >= rr.samples[s.idx].d + 50);
        if (next < 0) { onFix(rr.samples.at(-1).p); return stop("You made it to the finish."); }
        onFix(rr.samples[next].p);
      }, 250);
    } else if (navigator.geolocation) {
      s.watchId = navigator.geolocation.watchPosition(
        (pos) => onFix([pos.coords.longitude, pos.coords.latitude], pos.coords.accuracy),
        (err) => setHint(`Location unavailable: ${err.message}. Hazards are checked from your start.`),
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
      );
    } else {
      setHint("Your browser can't share its location. Hazards are checked from your start.");
    }
    setRider(s.pos);
    render();
    evaluate();
    app.onSessionChange && app.onSessionChange(true);
  }

  function stop(message) {
    if (s.watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(s.watchId);
    clearInterval(s.simTimer);
    s.watchId = null; s.simTimer = null;
    s.active = false; s.simulated = false; s.idx = 0; s.pos = null;
    clearProposal();
    setRider(null);
    render();
    if (message) setHint(message);
    app.onSessionChange && app.onSessionChange(false);
  }

  // ---------- Obstacles ----------
  function addObstacle(p, kind = "other") {
    const k = OBSTACLE_KINDS[kind] ? kind : "other";
    s.obstacles.push({ id: String(s.nextObstacleId++), kind: k, p, label: OBSTACLE_KINDS[k].label });
    hint = "";
    renderObstacleMarkers();
    evaluate(true);
  }
  function removeObstacle(id) {
    s.obstacles = s.obstacles.filter((o) => o.id !== id);
    s.handled.delete(`obstacle:${id}`);
    if (s.proposal && s.proposal.hazardId === `obstacle:${id}`) clearProposal();
    renderObstacleMarkers();
    evaluate(true);
  }
  function reportHere(kind) {
    if (s.active && s.pos) {
      // A rider reports what blocks the way in front of them, so pin it just ahead on the route.
      const r = route();
      const ahead = r && r.samples.find((x, i) => i >= s.idx && x.d >= r.samples[s.idx].d + REPORT_AHEAD);
      return addObstacle(ahead ? ahead.p : s.pos, kind);
    }
    app.pickOnMap("obstacle", (p) => addObstacle(p, kind));
    setHint("Tap the map where the obstacle is.");
  }

  // ---------- Hazards ----------
  function currentHazards() {
    const r = route();
    if (!r) return [];
    const live = app.liveData();
    // Riding: the next 5 km. Before setting off: the whole route.
    const lookahead = s.active ? 5000 : Infinity;
    const ahead = L.samplesAhead(r.samples, s.active ? s.idx : 0, lookahead);
    const areaNames = ahead.filter((_, i) => i % 40 === 0).map((x) => app.areaName(x.p)); // every ~1 km
    const found = L.hazardsAhead({
      samples: r.samples, fromIdx: s.active ? s.idx : 0, pos: s.active ? s.pos : null, lookahead,
      lightning: s.active && live.lightning && live.lightning.item ? live.lightning.item.readings : null,
      rain: s.active && live.rain ? { stations: live.rain.stations, values: live.rain.readings && live.rain.readings[0] ? live.rain.readings[0].data : [] } : null,
      obstacles: s.obstacles,
      incidents: app.incidents ? app.incidents() : [],
      floods: s.active ? live.floodTexts : [],
      areaNames,
    });
    // A turn-back detour starts next to the hazard it avoids, so that hazard still matches the
    // first metres of the new route. The detour was checked to stay clear: don't list it.
    return found.filter((h) => !(s.cleared.has(h.id) && h.aheadM !== null && h.aheadM < 100));
  }

  /** Re-check the route ahead. New hazards get a proposal and are passed to the coach. */
  async function evaluate(force = false) {
    s.lastEval = Date.now();
    s.hazards = currentHazards();
    const fresh = s.hazards.filter((h) => !s.handled.has(h.id));
    fresh.forEach((h) => s.handled.add(h.id));
    render();
    if (!fresh.length && !force) return;
    const top = fresh[0];
    if (top && (!s.proposal || severityRank(top) < severityRank(s.proposal.hazard))) {
      try { await propose(top.id); } catch (err) { setHint(`${top.label}. ${err.message}`); }
    }
    if (fresh.length && app.onNewHazards) app.onNewHazards(fresh, status());
  }
  const severityRank = (h) => (h ? { stop: 0, avoid: 1, caution: 2 }[h.severity] : 9);

  // ---------- Proposals ----------
  function clearProposal() { s.proposal = null; drawProposal(); render(); }

  /**
   * Work out a proposal for a hazard. strategy: "auto" (by severity), "detour", "shorten" or
   * "shelter". Returns a short summary (no coordinates) or throws with a reason.
   */
  async function propose(hazardId, strategy = "auto") {
    const r = route();
    if (!r) throw new Error("No route is selected.");
    const hazard = s.hazards.find((h) => h.id === hazardId) || (hazardId === "none" ? null : undefined);
    if (hazard === undefined) throw new Error(`No hazard ${hazardId} on the route ahead.`);
    const kind = strategy !== "auto" ? strategy
      : !hazard ? "shorten"
      : hazard.severity === "stop" ? "shelter"
      : hazard.severity === "avoid" ? "detour" : "shorten";
    if (kind === "detour" && (!hazard || !hazard.p)) throw new Error("Only a hazard at a known spot can be detoured around. Try shorten or shelter.");
    if (hazard && hazard.kind === "lightning" && kind === "detour") throw new Error("Lightning can't be ridden around: the 10 km rule means stopping. Use shelter.");
    s.busy = true;
    render(`Working out a ${kind === "detour" ? "way around" : kind === "shelter" ? "route to shelter" : "shorter way to the finish"}…`);
    try {
      const p = kind === "detour" ? await buildDetour(r, hazard) : kind === "shelter" ? await buildShelter(r, hazard) : await buildShorten(r, hazard);
      s.proposal = { ...p, kind, hazard, hazardId: hazard ? hazard.id : null };
      drawProposal();
      return p.summary;
    } finally {
      s.busy = false;
      render();
    }
  }

  function here(r) { return s.active && s.pos ? s.pos : r.samples[0].p; }

  async function buildDetour(r, hazard) {
    const fromIdx = s.active ? s.idx : 0;
    const hz = r.samples.reduce((a, x, i) => (i >= fromIdx && (!a || L.haversine(x.p, hazard.p) < a.off) ? { i, off: L.haversine(x.p, hazard.p) } : a), null);
    // Leave the route LEAVE_BEFORE short of the hazard. If the rider is already closer than that,
    // the leave point is behind them: turn back along the way they came, then go round.
    let leaveIdx = 0;
    for (let i = hz.i; i >= 0; i--) if (r.samples[i].d <= r.samples[hz.i].d - LEAVE_BEFORE) { leaveIdx = i; break; }
    const cands = L.detourCandidates(r.samples, fromIdx, hazard.p).slice(0, MAX_DETOUR_TRIES);
    // Try every candidate (a few Mapbox calls) and keep the shortest one that stays clear.
    const tries = [];
    let best = null;
    await Promise.all(cands.map(async (c) => {
      const via = app.snapToPaths(c.via, Math.min(250, c.offset * 0.6));
      let d;
      try { d = await app.directions([r.samples[leaveIdx].p, via, r.samples[c.rejoinIdx].p], app.profileFor(r.mode)); } catch (err) { tries.push(`${c.side} ${c.offset} m: ${err.message}`); return; }
      const dense = L.resample(d.coords, 20).map((x) => x.p);
      const clear = L.clearanceFrom(dense, hazard.p, CLEARANCE);
      tries.push(`${c.side} ${c.offset} m: ${Math.round(d.distance)} m long, passes ${Math.round(clear)} m from it`);
      if (clear < CLEARANCE) return;
      if (!best || d.distance < best.d.distance) best = { c, d };
    }));
    if (app.demo) console.info("Detour attempts:", tries);
    if (!best) throw new Error("Couldn't find a way around that stays clear of it. Try heading to the finish instead.");
    const { c, d } = best;
    const prefix = leaveIdx >= fromIdx
      ? r.samples.slice(fromIdx, leaveIdx + 1).map((x) => x.p)
      : r.samples.slice(leaveIdx, fromIdx + 1).map((x) => x.p).reverse(); // turning back
    const coords = L.trimSpurs([...(s.active && s.pos ? [s.pos] : []), ...prefix, ...L.spliceDetour(d.coords, r.samples, c.rejoinIdx)]);
    const next = await app.analyse({ coords, distance: L.lineLength(coords), label: "Detour", climb: r.climb }, r.mode);
    const extra = next.distance - progress().remainingM;
    return {
      coords, route: next,
      summary: `${hazard.label} ${(hazard.aheadM / 1000).toFixed(1)} km ahead. This detour goes round it on the ${c.side} and ${extra >= 0 ? "adds" : "saves"} ${(Math.abs(extra) / 1000).toFixed(1)} km.`,
    };
  }

  async function buildShorten(r, hazard) {
    const { remainingM } = progress();
    const to = finishPoint();
    if (remainingM < 1500) throw new Error("You're less than 1.5 km from the finish already.");
    const d = await app.directions([here(r), to], app.profileFor(r.mode));
    const coords = d.coords;
    const next = await app.analyse({ coords, distance: L.lineLength(coords), label: "To the finish", climb: null }, r.mode);
    return {
      coords, route: next,
      summary: `${hazard ? `${hazard.label}. ` : ""}Head straight to ${app.finishName()}: ${(next.distance / 1000).toFixed(1)} km instead of ${(remainingM / 1000).toFixed(1)} km.`,
    };
  }

  async function buildShelter(r, hazard) {
    const stop = app.nearestStop(here(r), 2000);
    if (!stop) throw new Error("No bus stop within 2 km. Find shelter in a building and wait 30 minutes after the last strike.");
    let coords = [here(r), stop.p];
    try { coords = (await app.directions([here(r), stop.p], app.profileFor(r.mode))).coords; } catch {}
    return {
      coords, route: null, shelter: stop,
      summary: `${hazard ? `${hazard.label}. ` : ""}Stop riding. Nearest shelter: bus stop ${stop.name}, ${Math.round(L.lineLength(coords))} m away. Wait 30 minutes after the last strike.`,
    };
  }

  function accept() {
    const p = s.proposal;
    if (!p) return;
    if (p.route) {
      s.proposal = null;
      if (p.kind === "detour" && p.hazardId) s.cleared.add(p.hazardId);
      drawProposal();
      app.replaceRoute(p.route); // calls routeChanged(), which resets progress and re-checks
      setHint("Route updated. Follow the new line.");
    } else {
      map.flyTo({ center: p.shelter.p, zoom: 16 });
      setHint(`Head to ${p.shelter.name}. The dashed line shows the way.`);
      render();
    }
  }

  // ---------- Panel ----------
  let hint = "";
  const setHint = (t) => { hint = t; render(); };
  function status() {
    const { doneM, remainingM } = progress();
    return L.liveStatusForModel({
      active: s.active, mode: route() ? route().mode : null, doneM, remainingM, onRoute: s.onRoute,
      hazards: s.hazards, proposal: s.proposal, finishName: app.finishName(),
    });
  }

  function render(busyText) {
    const box = $("#liveBox");
    const r = route();
    if (!box) return;
    box.hidden = !r;
    if (!r) return;
    const { doneM, remainingM } = progress();
    $("#liveMeta").textContent = s.active ? `${(doneM / 1000).toFixed(1)} km done · ${(remainingM / 1000).toFixed(1)} km to go${s.simulated ? " · demo" : ""}` : "";
    $("#liveStart").hidden = s.active;
    $("#liveSim").hidden = s.active || !app.demo;
    $("#liveStop").hidden = !s.active;
    $("#liveHint").textContent = hint || (s.active
      ? (s.onRoute ? "Watching the route ahead for lightning, heavy rain, floods and obstacles." : "You're off the route. Progress resumes when you rejoin it.")
      : "Start when you set off. The app follows you along this route and watches the weather and obstacles ahead.");
    const list = s.hazards.map((h) =>
      `<li class="hz ${h.severity}"><span>${h.kind === "lightning" ? "⚡" : h.kind === "rain" ? "🌧️" : h.kind === "flood" ? "🌊" : h.kind === "incident" ? "🚨" : (Object.values(OBSTACLE_KINDS).find((k) => k.label === h.label) || { emoji: "⛔" }).emoji}</span>` +
      `<span>${esc(h.label)}</span><span class="dist">${h.aheadM === null ? "" : h.aheadM < 50 ? "here" : `${(h.aheadM / 1000).toFixed(1)} km`}</span></li>`).join("");
    const p = s.proposal;
    $("#liveAlert").innerHTML =
      (list ? `<ul class="hazards">${list}</ul>` : "") +
      (busyText ? `<p class="hint">${esc(busyText)}</p>` : "") +
      (p ? `<div class="proposal ${p.kind}"><p>${esc(p.summary)}</p>${p.note ? `<p class="hint">${esc(p.note)}</p>` : ""}<div class="row">` +
        `<button type="button" class="primary" data-act="accept">${p.route ? "Accept new route" : "Show me the way"}</button>` +
        `<button type="button" class="secondary" data-act="keep">${p.route ? "Keep my route" : "Dismiss"}</button></div></div>` : "");
  }

  $("#liveStart").addEventListener("click", () => start());
  $("#liveSim").addEventListener("click", () => start({ simulate: true }));
  $("#liveStop").addEventListener("click", () => stop("Session ended."));
  $("#liveReport").addEventListener("change", (e) => {
    const kind = e.target.value;
    e.target.value = "";
    if (kind) reportHere(kind);
  });
  $("#liveAlert").addEventListener("click", (e) => {
    const act = e.target.closest("button") && e.target.closest("button").dataset.act;
    if (act === "accept") accept();
    if (act === "keep") { setHint("Kept your route."); clearProposal(); }
  });

  // Demo mode only (?demo): a console handle for presenting and testing.
  if (app.demo) {
    window.liveDemo = {
      obstacleAtKm(km, kind = "closed") {
        const r = route();
        if (!r) return "Build a route first.";
        const x = r.samples.find((q) => q.d >= km * 1000) || r.samples.at(-1);
        addObstacle(x.p, kind);
        return `Obstacle at km ${(x.d / 1000).toFixed(1)}`;
      },
      status,
    };
  }

  return {
    render,
    evaluate,
    status,
    propose: async (hazardId, strategy, note) => {
      const summary = await propose(hazardId, strategy);
      if (note && s.proposal) { s.proposal.note = note; render(); }
      return summary;
    },
    routeChanged() {
      if (s.active) s.idx = 0; // an accepted proposal starts where the rider is
      else { s.hazards = []; s.handled.clear(); s.cleared.clear(); clearProposal(); }
      render();
      evaluate();
    },
    isActive: () => s.active,
    /** The coach's words on the current alert: under the proposal, or as the hint if there's none. */
    note(text) {
      if (s.proposal) { s.proposal.note = `Coach: ${text}`; render(); }
      else setHint(`Coach: ${text}`);
    },
  };
}
