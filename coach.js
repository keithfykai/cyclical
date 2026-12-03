// AI Coach: a chat panel that plans the athlete's training week.
// The agent loop runs here; each model call goes through the coach Worker (coach-worker/), which
// holds the model key. The tools below run in the browser against the app's own data.
import * as L from "./lib.js";

const STORE = "coach:v1";
const MAX_ROUNDS = 8;
const KEEP_MESSAGES = 60;
const SPORT_EMOJI = { ride: "🚴", run: "🏃", swim: "🏊", brick: "🚴🏃", strength: "🏋️", rest: "😴" };
const TIME_LABEL = { early_morning: "Early morning", morning: "Morning", evening: "Evening", any: "Any time" };
const TOOL_LABEL = {
  get_app_context: "Checking the app…",
  get_athlete_profile: "Reading your profile…",
  save_athlete_profile: "Saving your profile…",
  get_weather_outlook: "Checking the 4-day forecast…",
  find_facilities: "Finding facilities…",
  save_week_plan: "Writing your plan…",
};
const CHIPS = [
  "Plan my training week",
  "Tomorrow looks wet. Adjust my plan",
  "I'm tired today",
  "I missed yesterday's session",
];

export function initCoach(app) {
  const $ = (s) => document.querySelector(s);
  const url = app.coachUrl;
  let busy = false;
  let s = load();

  function load() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE) || "null");
      if (v && Array.isArray(v.messages) && Array.isArray(v.view)) return { profile: null, plan: null, ...v };
    } catch {}
    return { messages: [], view: [], profile: null, plan: null, session: crypto.randomUUID() };
  }
  function save(notify = true) {
    s.messages = s.messages.slice(-KEEP_MESSAGES);
    while (s.messages.length && s.messages[0].role !== "user") s.messages.shift();
    s.view = s.view.slice(-80);
    try { localStorage.setItem(STORE, JSON.stringify(s)); } catch {}
    if (notify && app.onSave) app.onSave();
  }

  // ---------- Panel ----------
  function setOpen(open) {
    $("#coachPanel").hidden = !open;
    $("#coachBtn").setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      render();
      setTimeout(() => $("#coachInput").focus(), 50);
    }
  }
  $("#coachBtn").addEventListener("click", () => setOpen($("#coachPanel").hidden));
  $("#coachClose").addEventListener("click", () => { setOpen(false); $("#coachBtn").focus(); });
  $("#coachReset").addEventListener("click", () => {
    if (busy) return;
    const keep = { profile: s.profile, plan: null };
    s = { messages: [], view: [], session: crypto.randomUUID(), ...keep };
    save();
    render();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#coachPanel").hidden) { setOpen(false); $("#coachBtn").focus(); }
  });

  $("#coachChips").innerHTML = CHIPS.map((c) => `<button type="button" class="chip">${app.escapeHtml(c)}</button>`).join("");
  $("#coachChips").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b && !busy) send(b.textContent);
  });
  $("#coachForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("#coachInput").value.trim();
    if (text && !busy) { $("#coachInput").value = ""; send(text); }
  });
  $("#coachInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#coachForm").requestSubmit(); }
  });

  // ---------- Rendering ----------
  function render() {
    const log = $("#coachLog");
    if (!s.view.length) {
      log.innerHTML =
        `<div class="coach-msg coach"><p>Hi! I'm your AI triathlon coach. I can plan your training week around your race, ` +
        `your schedule and Singapore's weather, then build each ride and run on the map.</p>` +
        `<p>Tap <b>Plan my training week</b> to start, or ask me anything.</p></div>`;
    } else {
      log.innerHTML = s.view.map((v, i) => {
        if (v.type === "user") return `<div class="coach-msg user">${app.escapeHtml(v.text)}</div>`;
        if (v.type === "coach") return `<div class="coach-msg coach">${L.coachText(v.text)}</div>`;
        if (v.type === "error") return `<div class="coach-msg error" role="alert">${app.escapeHtml(v.text)}</div>`;
        if (v.type === "plan") return planCard(v.plan, i);
        return "";
      }).join("");
    }
    if (busy) log.insertAdjacentHTML("beforeend", `<div class="coach-msg coach typing" aria-label="Coach is working"><span id="coachStatus">${app.escapeHtml(busy)}</span></div>`);
    log.scrollTop = log.scrollHeight;
    $("#coachSend").disabled = !!busy;
    $("#coachChips").hidden = !!busy;
  }

  function planCard(plan, viewIndex) {
    const outlook = app.cachedOutlook();
    const days = plan.sessions.map((x, j) => {
      const d = new Date(`${x.date}T00:00:00+08:00`);
      const date = d.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore", weekday: "short", day: "numeric", month: "short" });
      const wx = outlook && outlook.find((o) => o.date === x.date);
      const facts = [
        x.distance_km && `${x.distance_km} km`,
        x.ride_km && `ride ${x.ride_km} km`,
        x.run_km && `run ${x.run_km} km`,
        x.swim_m && `${x.swim_m} m`,
        x.elevation_m && `↑${x.elevation_m} m`,
        x.duration_min && L.formatDuration(x.duration_min / 60),
        x.intensity && x.intensity.replace("_", " "),
      ].filter(Boolean).join(" · ");
      const buttons = L.sessionActions(x).map((a, k) =>
        `<button type="button" class="secondary small-btn" data-plan="${viewIndex}" data-session="${j}" data-act="${k}">${app.escapeHtml(a.label)}</button>`).join("");
      return `<li class="plan-day sport-${x.sport}">` +
        `<div class="pd-top"><span class="pd-date">${app.escapeHtml(date)}${x.time_of_day && x.sport !== "rest" ? ` · ${TIME_LABEL[x.time_of_day]}` : ""}</span>` +
        `${wx ? `<span class="pd-wx" title="${app.escapeHtml(wx.summary)}">${L.weatherEmoji(wx.summary)}</span>` : ""}</div>` +
        `<div class="pd-title">${SPORT_EMOJI[x.sport] || ""} ${app.escapeHtml(x.title)}</div>` +
        (facts ? `<div class="pd-facts">${app.escapeHtml(facts)}</div>` : "") +
        (x.details ? `<div class="pd-details">${app.escapeHtml(x.details)}</div>` : "") +
        (buttons ? `<div class="pd-actions">${buttons}</div>` : "") +
        `</li>`;
    }).join("");
    return `<div class="plan-card"><div class="plan-head"><strong>${app.escapeHtml(plan.title)}</strong>` +
      (plan.focus ? `<span>${app.escapeHtml(plan.focus)}</span>` : "") + `</div><ol class="plan-days">${days}</ol>` +
      `<p class="plan-foot">Weather icons come from NEA's 4-day outlook, where it covers the day.</p></div>`;
  }

  $("#coachLog").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-plan]");
    if (!b) return;
    const v = s.view[+b.dataset.plan];
    const session = v && v.plan && v.plan.sessions[+b.dataset.session];
    const act = session && L.sessionActions(session)[+b.dataset.act];
    if (!act) return;
    if (app.isPhone()) setOpen(false); // the panel covers the map on phones
    if (act.action === "route") app.buildRoute(act.mode, act.km, act.gain);
    else if (act.action === "pools") app.showPools();
    else if (act.action === "gyms") app.showGyms();
  });

  // ---------- Agent loop ----------
  function setBusy(label) {
    busy = label;
    const el = document.getElementById("coachStatus");
    if (el && label) el.textContent = label;
    else render();
  }

  async function callCoach() {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: s.messages, session: s.session }),
    });
    let j = null;
    try { j = await r.json(); } catch {}
    if (!r.ok || !j || !j.message) throw new Error((j && j.error) || `The coach service returned HTTP ${r.status}.`);
    return j.message;
  }

  async function send(text) {
    if (!url) {
      s.view.push({ type: "user", text }, { type: "error", text: "The AI Coach isn't connected on this site yet: config.js has no COACH_URL." });
      save(); render();
      return;
    }
    const snapshot = s.messages.length;
    s.messages.push({ role: "user", content: text });
    s.view.push({ type: "user", text });
    setBusy("Thinking…");
    render();
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const msg = await callCoach();
        s.messages.push(msg);
        if (msg.content && msg.content.trim() && !(msg.tool_calls && msg.tool_calls.length)) s.view.push({ type: "coach", text: msg.content });
        const calls = msg.tool_calls || [];
        if (!calls.length) break;
        for (const c of calls) {
          setBusy(TOOL_LABEL[c.function.name] || "Working…");
          let args = {};
          try { args = JSON.parse(c.function.arguments || "{}"); } catch {}
          let result;
          try { result = await runTool(c.function.name, args); } catch (err) { result = { error: err.message }; }
          s.messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(result).slice(0, 11000) });
        }
        setBusy("Thinking…");
        if (round === MAX_ROUNDS - 1) s.view.push({ type: "error", text: "The coach took too many steps on that one. Try asking more simply." });
      }
    } catch (err) {
      s.messages.length = snapshot; // drop the half-finished turn so the conversation stays valid
      s.view.push({ type: "error", text: `${err.message} Your message wasn't answered; try again.` });
      $("#coachInput").value = text;
    }
    busy = false;
    save();
    render();
  }

  // ---------- Tools (run in the browser) ----------
  async function runTool(name, args) {
    switch (name) {
      case "get_app_context":
        return { ...app.context(), has_saved_plan: !!s.plan, saved_plan_title: s.plan ? s.plan.title : null };
      case "get_athlete_profile":
        return s.profile ? { saved: true, ...s.profile } : { saved: false };
      case "save_athlete_profile":
        s.profile = L.normalizeProfile(s.profile, args);
        save();
        return { ok: true, profile: s.profile };
      case "get_weather_outlook":
        return app.weatherOutlook();
      case "find_facilities":
        return app.facilities(args.kind === "gym" ? "gym" : "pool", Math.min(5, Math.max(1, +args.limit || 3)));
      case "save_week_plan": {
        const { plan, warnings } = L.normalizePlan(args);
        if (!plan.sessions.length) return { ok: false, error: "The plan had no valid sessions. Each needs a date (YYYY-MM-DD) and a sport." };
        s.plan = plan;
        s.view.push({ type: "plan", plan });
        save();
        render();
        return { ok: true, shown_to_athlete: true, sessions: plan.sessions.length, warnings };
      }
      default:
        return { error: `Unknown tool ${name}` };
    }
  }

  return {
    open: () => setOpen(true),
    /** Everything the coach keeps, for syncing to the athlete's account. */
    getState: () => ({ profile: s.profile, plan: s.plan, messages: s.messages, view: s.view, session: s.session }),
    /** Replace the coach's state (from the account), without reporting it back as a change. */
    setState(next) {
      if (busy) return false;
      s = {
        profile: next.profile && Object.keys(next.profile).length ? next.profile : null,
        plan: next.plan || null,
        messages: Array.isArray(next.messages) ? next.messages : [],
        view: Array.isArray(next.view) ? next.view : [],
        session: next.session || crypto.randomUUID(),
      };
      save(false);
      render();
      return true;
    },
    /** Forget everything, e.g. after signing out on a shared device. */
    reset() {
      s = { messages: [], view: [], profile: null, plan: null, session: crypto.randomUUID() };
      try { localStorage.removeItem(STORE); } catch {}
      render();
    },
  };
}
