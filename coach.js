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
const RACE_LABEL = { sprint: "Sprint triathlon", olympic: "Olympic triathlon", "70.3": "IRONMAN 70.3 (half)", ironman: "IRONMAN (full)", none: "No race booked" };
const PHASE_LABEL = { base: "Base phase", build: "Build phase", peak: "Peak phase", taper: "Taper", race_week: "Race week!", done: "Race done" };
const EXPERIENCE_LABEL = { first_triathlon: "First triathlon", some_races: "A few races done", experienced: "Experienced" };
const SWIM_LABEL = { beginner: "Beginner", intermediate: "Intermediate", strong: "Strong" };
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
    if (tab === "profile") renderProfile();
  }

  // ---------- Tabs: Chat and My profile ----------
  let tab = "chat";
  function setTab(next) {
    tab = next;
    const chat = next === "chat";
    $("#coachChatView").hidden = !chat;
    $("#coachProfileView").hidden = chat;
    $("#coachTabChat").setAttribute("aria-selected", String(chat));
    $("#coachTabProfile").setAttribute("aria-selected", String(!chat));
    $("#coachTabChat").tabIndex = chat ? 0 : -1;
    $("#coachTabProfile").tabIndex = chat ? -1 : 0;
    if (chat) render(); else renderProfile();
  }
  $("#coachTabChat").addEventListener("click", () => setTab("chat"));
  $("#coachTabProfile").addEventListener("click", () => setTab("profile"));
  document.querySelector(".coach-tabs").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    setTab(tab === "chat" ? "profile" : "chat");
    (tab === "chat" ? $("#coachTabChat") : $("#coachTabProfile")).focus();
  });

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
    const keep = { profile: s.profile, plan: s.plan }; // a new chat keeps the profile and plan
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

  // `source` is the chat view index the plan came from, or "current" for the saved plan, which
  // also gets Done checkboxes.
  function planCard(plan, source) {
    const viewIndex = source;
    const current = source === "current";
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
      const check = current && x.sport !== "rest"
        ? `<label class="pd-done"><input type="checkbox" data-done="${j}"${x.done ? " checked" : ""}> Done</label>` : "";
      return `<li class="plan-day sport-${x.sport}${x.done ? " is-done" : ""}">` +
        `<div class="pd-top"><span class="pd-date">${app.escapeHtml(date)}${x.time_of_day && x.sport !== "rest" ? ` · ${TIME_LABEL[x.time_of_day]}` : ""}</span>` +
        `${wx ? `<span class="pd-wx" title="${app.escapeHtml(wx.summary)}">${L.weatherEmoji(wx.summary)}</span>` : ""}${check}</div>` +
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

  function onPlanClick(e) {
    const b = e.target.closest("button[data-plan]");
    if (!b) return;
    const plan = b.dataset.plan === "current" ? s.plan : (s.view[+b.dataset.plan] || {}).plan;
    const session = plan && plan.sessions[+b.dataset.session];
    const act = session && L.sessionActions(session)[+b.dataset.act];
    if (!act) return;
    if (app.isPhone()) setOpen(false); // the panel covers the map on phones
    if (act.action === "route") app.buildRoute(act.mode, act.km, act.gain);
    else if (act.action === "pools") app.showPools();
    else if (act.action === "gyms") app.showGyms();
  }
  $("#coachLog").addEventListener("click", onPlanClick);
  $("#coachProfileView").addEventListener("click", onPlanClick);

  // ---------- My profile ----------
  const opts = (labels, value, blank) =>
    (blank ? `<option value="">${blank}</option>` : "") +
    Object.entries(labels).map(([k, v]) => `<option value="${k}"${k === value ? " selected" : ""}>${app.escapeHtml(v)}</option>`).join("");
  const field = (id, label, input, hint = "") =>
    `<div class="pf-field"><label for="pf-${id}">${label}</label>${input}${hint ? `<small>${hint}</small>` : ""}</div>`;
  const text = (id, value, attrs = "") => `<input id="pf-${id}" name="${id}" value="${app.escapeHtml(value ?? "")}" ${attrs}>`;
  const num = (id, value, min, max, step = 1) => `<input id="pf-${id}" name="${id}" type="number" inputmode="decimal" min="${min}" max="${max}" step="${step}" value="${value ?? ""}">`;

  function renderProfile(message = "") {
    const box = $("#coachProfileView");
    const p = s.profile || {};
    const today = app.context().today;
    const ph = L.trainingPhase(p.race_date, today);
    const raceDate = p.race_date
      ? new Date(`${p.race_date}T00:00:00+08:00`).toLocaleDateString("en-SG", { timeZone: "Asia/Singapore", weekday: "short", day: "numeric", month: "long", year: "numeric" })
      : "";
    const race =
      `<section class="pf-race">` +
      `<p class="pf-eyebrow">${p.name ? `${app.escapeHtml(p.name)} is training for` : "Training for"}</p>` +
      `<h3>${app.escapeHtml(p.race_name || (p.race_type && RACE_LABEL[p.race_type]) || "No race set yet")}</h3>` +
      `<p class="pf-sub">${[raceDate, p.race_name && p.race_type && RACE_LABEL[p.race_type]].filter(Boolean).map(app.escapeHtml).join(" · ")}</p>` +
      (ph ? `<p class="pf-count">${ph.phase === "done" ? "Race done. Well raced!" : `<b>${ph.days < 7 ? ph.days : ph.weeks}</b> ${ph.days < 7 ? "days" : "weeks"} to go · ${PHASE_LABEL[ph.phase]}`}</p>` : "") +
      (p.goal ? `<p class="pf-goal">🎯 ${app.escapeHtml(p.goal)}</p>` : "") +
      `</section>`;

    let plan;
    if (s.plan && s.plan.sessions.length) {
      const pr = L.planProgress(s.plan);
      const pct = pr.total ? Math.round((pr.done / pr.total) * 100) : 0;
      plan = `<section class="pf-section"><div class="pf-head"><h3>Training plan</h3><span>${pr.done} of ${pr.total} sessions done</span></div>` +
        `<div class="pf-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${pr.total}" aria-valuenow="${pr.done}" aria-label="Sessions done"><i style="width:${pct}%"></i></div>` +
        planCard(s.plan, "current") + `</section>`;
    } else {
      plan = `<section class="pf-section"><div class="pf-head"><h3>Training plan</h3></div>` +
        `<p class="pf-empty">No plan yet. The coach will put your week here.</p>` +
        `<button type="button" class="primary pf-ask" data-ask="Plan my training week">Ask the coach for a plan</button></section>`;
    }

    const longDays = new Set(p.long_days || []);
    const form =
      `<section class="pf-section"><div class="pf-head"><h3>About you</h3><span>The coach reads this every chat</span></div>` +
      `<form id="pfForm" class="pf-form" novalidate>` +
      `<fieldset><legend>Race</legend>` +
      field("name", "Your first name", text("name", p.name, 'maxlength="60" autocomplete="given-name"')) +
      field("race_name", "Race name", text("race_name", p.race_name, 'maxlength="80" placeholder="e.g. IRONMAN 70.3 Bintan"')) +
      field("race_type", "Distance", `<select id="pf-race_type" name="race_type">${opts(RACE_LABEL, p.race_type, "Choose…")}</select>`) +
      field("race_date", "Race date", `<input id="pf-race_date" name="race_date" type="date" value="${p.race_date || ""}">`) +
      field("goal", "Goal", text("goal", p.goal, 'maxlength="120" placeholder="e.g. Finish strong, or sub 6 hours"')) +
      `</fieldset><fieldset><legend>Training</legend>` +
      field("experience", "Experience", `<select id="pf-experience" name="experience">${opts(EXPERIENCE_LABEL, p.experience, "Choose…")}</select>`) +
      field("weekly_hours", "Hours a week", num("weekly_hours", p.weekly_hours, 1, 40, 0.5)) +
      field("long_ride_km", "Longest recent ride (km)", num("long_ride_km", p.long_ride_km, 0, 400)) +
      field("long_run_km", "Longest recent run (km)", num("long_run_km", p.long_run_km, 0, 60, 0.5)) +
      field("swim_level", "Swimming", `<select id="pf-swim_level" name="swim_level">${opts(SWIM_LABEL, p.swim_level, "Choose…")}</select>`) +
      field("rest_day", "Rest day", `<select id="pf-rest_day" name="rest_day"><option value="">No preference</option>${L.WEEKDAYS.map((d) => `<option${d === p.rest_day ? " selected" : ""}>${d}</option>`).join("")}</select>`) +
      `<div class="pf-field pf-wide"><span class="pf-label" id="pf-long-label">Days for long sessions</span><div class="pf-days" role="group" aria-labelledby="pf-long-label">` +
      L.WEEKDAYS.map((d) => `<label><input type="checkbox" name="long_days" value="${d}"${longDays.has(d) ? " checked" : ""}> ${d.slice(0, 3)}</label>`).join("") + `</div></div>` +
      `</fieldset><fieldset><legend>Numbers <small>(optional, for training zones)</small></legend>` +
      field("ftp_w", "Cycling FTP (watts)", num("ftp_w", p.ftp_w, 50, 600)) +
      field("run_threshold_pace", "Run threshold pace", text("run_threshold_pace", p.run_threshold_pace, 'inputmode="numeric" placeholder="5:00"'), "min:sec per km") +
      field("swim_css_per_100m", "Swim CSS pace", text("swim_css_per_100m", p.swim_css_per_100m, 'inputmode="numeric" placeholder="1:55"'), "min:sec per 100 m") +
      field("max_hr", "Max heart rate (bpm)", num("max_hr", p.max_hr, 120, 230)) +
      `<div class="pf-field pf-wide"><label class="pf-check"><input type="checkbox" name="indoor_trainer"${p.indoor_trainer ? " checked" : ""}> I have an indoor bike trainer</label></div>` +
      `</fieldset><fieldset><legend>Health and notes</legend>` +
      `<div class="pf-field pf-wide"><label for="pf-injuries">Injuries or niggles</label><textarea id="pf-injuries" name="injuries" rows="2" maxlength="300">${app.escapeHtml(p.injuries || "")}</textarea></div>` +
      `<div class="pf-field pf-wide"><label for="pf-notes">Anything else the coach should know</label><textarea id="pf-notes" name="notes" rows="2" maxlength="400">${app.escapeHtml(p.notes || "")}</textarea></div>` +
      `</fieldset>` +
      `<div class="pf-save"><button type="submit" class="primary">Save profile</button><span class="pf-msg" role="status">${app.escapeHtml(message)}</span></div>` +
      `</form><p class="coach-note">Saved in this browser, and to your account when you’re signed in.</p></section>`;

    box.innerHTML = race + plan + form;
  }

  $("#coachProfileView").addEventListener("change", (e) => {
    const cb = e.target.closest("input[data-done]");
    if (!cb || !s.plan) return;
    const x = s.plan.sessions[+cb.dataset.done];
    if (!x) return;
    if (cb.checked) x.done = true; else delete x.done;
    save();
  });
  $("#coachProfileView").addEventListener("click", (e) => {
    const ask = e.target.closest("button[data-ask]");
    if (!ask || busy) return;
    setTab("chat");
    send(ask.dataset.ask);
  });
  $("#coachProfileView").addEventListener("submit", (e) => {
    if (e.target.id !== "pfForm") return;
    e.preventDefault();
    const f = new FormData(e.target);
    const val = (k) => (f.get(k) ?? "").toString().trim();
    const numOrClear = (k) => (val(k) === "" ? "" : +val(k));
    const update = {
      name: val("name"), race_name: val("race_name"), race_type: val("race_type"), race_date: val("race_date"), goal: val("goal"),
      experience: val("experience"), weekly_hours: numOrClear("weekly_hours"), long_ride_km: numOrClear("long_ride_km"),
      long_run_km: numOrClear("long_run_km"), swim_level: val("swim_level"), rest_day: val("rest_day"), long_days: f.getAll("long_days"),
      ftp_w: numOrClear("ftp_w"), run_threshold_pace: val("run_threshold_pace"), swim_css_per_100m: val("swim_css_per_100m"),
      max_hr: numOrClear("max_hr"), indoor_trainer: f.get("indoor_trainer") === "on", injuries: val("injuries"), notes: val("notes"),
    };
    const next = L.normalizeProfile(s.profile, update);
    const skipped = ["run_threshold_pace", "swim_css_per_100m"].filter((k) => update[k] && next[k] !== update[k].replace(/^0(\d)/, "$1"));
    s.profile = next;
    tab = "chat"; // save() re-renders the profile tab; render it once below with the message instead
    save();
    tab = "profile";
    renderProfile(skipped.length ? "Saved. Paces need the form min:sec, e.g. 5:00, so those weren’t changed." : "Saved ✓");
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
      // The saved profile and plan go with every request, so even a new chat starts with context.
      body: JSON.stringify({ messages: s.messages, session: s.session, context: L.coachContext(s.profile, s.plan, app.context().today) }),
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
      if (tab === "profile") renderProfile();
      return true;
    },
    /** Forget everything, e.g. after signing out on a shared device. */
    reset() {
      s = { messages: [], view: [], profile: null, plan: null, session: crypto.randomUUID() };
      try { localStorage.removeItem(STORE); } catch {}
      render();
      if (tab === "profile") renderProfile();
    },
  };
}
