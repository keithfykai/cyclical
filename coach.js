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
  update_plan_sessions: "Updating your plan…",
  set_session_done: "Ticking it off…",
  get_live_route_status: "Checking the route ahead…",
  propose_reroute: "Working out a new route…",
};
const MAX_PHOTOS = 3;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const THUMB = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;
const RACE_LABEL = { sprint: "Sprint triathlon", olympic: "Olympic triathlon", "70.3": "IRONMAN 70.3 (half)", ironman: "IRONMAN (full)", none: "No race booked" };
const PHASE_LABEL = { base: "Base phase", build: "Build phase", peak: "Peak phase", taper: "Taper", race_week: "Race week!", done: "Race done" };
const EXPERIENCE_LABEL = { first_triathlon: "First triathlon", some_races: "A few races done", experienced: "Experienced" };
const SWIM_LABEL = { beginner: "Beginner", intermediate: "Intermediate", strong: "Strong" };
const METHOD_LABEL = {
  polarised: "Polarised (80/20)",
  classic: "Classic periodisation",
  maf: "Low heart rate (MAF)",
  time_crunched: "Time-crunched",
  norwegian: "Norwegian threshold",
};
const METHOD_ABOUT = {
  "": "The coach uses classic periodisation unless you pick an approach.",
  polarised: "About 80% easy and 20% genuinely hard intervals, with little in between. Based on Stephen Seiler’s research.",
  classic: "Base, build, peak and taper phases, three weeks up and one easier. As in Joe Friel’s Triathlete’s Training Bible.",
  maf: "Most training under a heart-rate cap of 180 minus your age, building a big aerobic base. After Phil Maffetone. Add your age below.",
  time_crunched: "For about 6–8 hours a week: fewer, harder sessions with sweet-spot and threshold work. After Chris Carmichael.",
  norwegian: "Lots of easy volume plus 2–3 controlled sessions just under threshold. Inspired by Olav Aleksander Bu’s coaching, scaled for age-groupers.",
};
const CHIPS = [
  "Plan my training week",
  "Tomorrow looks wet. Adjust my plan",
  "I'm tired today",
  "I missed yesterday's session",
];

/** Whole sentences that fit in max characters (or the first max characters with an ellipsis). */
function firstSentences(text, max) {
  const t = String(text).replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > 40 ? cut.slice(0, end + 1) : `${cut.slice(0, max - 1).trimEnd()}…`;
}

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
    if ((text || photos.length) && !busy) { $("#coachInput").value = ""; send(text); }
  });

  // ---------- Photos ----------
  // Each photo is redrawn on a canvas: that resizes it and drops its metadata (including GPS).
  let photos = []; // [{ full, thumb }] waiting to be sent
  function drawJpeg(img, maxSide, quality) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff"; // transparent PNGs become white, not black
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", quality);
  }
  async function preparePhoto(file) {
    if (!file.type.startsWith("image/")) throw new Error(`${file.name} isn’t an image.`);
    if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is over 25 MB.`);
    const src = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = src;
      await img.decode();
      let full = drawJpeg(img, 1600, 0.85);
      if (full.length > 1_400_000) full = drawJpeg(img, 1280, 0.7); // stay under the Worker's limit
      return { full, thumb: drawJpeg(img, 360, 0.7) };
    } catch (err) {
      throw new Error(err.message.includes("over 25") ? err.message : `Couldn’t read ${file.name}. Try a JPEG or PNG screenshot.`);
    } finally {
      URL.revokeObjectURL(src);
    }
  }
  function renderPhotos() {
    const box = $("#coachPhotos");
    box.hidden = !photos.length;
    box.innerHTML = photos.map((p, i) =>
      `<span class="coach-photo"><img src="${p.thumb}" alt="Photo ${i + 1} to send">` +
      `<button type="button" data-remove="${i}" aria-label="Remove photo ${i + 1}">×</button></span>`).join("");
    $("#coachAttach").disabled = photos.length >= MAX_PHOTOS || !!busy;
  }
  $("#coachAttach").addEventListener("click", () => $("#coachFile").click());
  $("#coachFile").addEventListener("change", async (e) => {
    const files = [...e.target.files].slice(0, MAX_PHOTOS - photos.length);
    e.target.value = "";
    const errors = [];
    for (const f of files) {
      try { photos.push(await preparePhoto(f)); } catch (err) { errors.push(err.message); }
    }
    if (e.target.files && e.target.files.length > files.length) errors.push(`Up to ${MAX_PHOTOS} photos per message.`);
    renderPhotos();
    if (errors.length) { s.view.push({ type: "error", text: errors.join(" ") }); render(); }
    $("#coachInput").focus();
  });
  $("#coachPhotos").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-remove]");
    if (!b) return;
    photos.splice(+b.dataset.remove, 1);
    renderPhotos();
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
        if (v.type === "user") {
          const thumbs = (v.thumbs || []).filter((t) => THUMB.test(t))
            .map((t) => `<img src="${t}" alt="Photo you shared">`).join("");
          return `<div class="coach-msg user">${thumbs ? `<div class="msg-thumbs">${thumbs}</div>` : ""}${app.escapeHtml(v.text)}</div>`;
        }
        if (v.type === "live") return `<div class="coach-msg live-note">📍 ${app.escapeHtml(v.text)}</div>`;
        if (v.type === "plan-update") return planUpdateCard(v);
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

  function planUpdateCard(v) {
    const day = (d) => new Date(`${d}T00:00:00+08:00`).toLocaleDateString("en-SG", { timeZone: "Asia/Singapore", weekday: "short", day: "numeric", month: "short" });
    const rows = (v.changes || []).map((c) =>
      `<li><span class="pd-date">${app.escapeHtml(day(c.date))}</span> ` +
      `${c.from ? `<s>${app.escapeHtml(c.from)}</s> → ` : ""}<b>${app.escapeHtml(c.to)}</b></li>`).join("");
    return `<div class="plan-card plan-update"><div class="plan-head"><strong>📝 Plan updated</strong>` +
      `${v.reason ? `<span>${app.escapeHtml(v.reason)}</span>` : ""}</div><ul class="pu-list">${rows}</ul>` +
      `<button type="button" class="secondary small-btn" data-goto="profile">See my plan</button></div>`;
  }
  $("#coachLog").addEventListener("click", (e) => {
    if (e.target.closest("button[data-goto=profile]")) setTab("profile");
  });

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
      (p.race_location || p.race_url
        ? `<p class="pf-sub">${p.race_location ? `📍 ${app.escapeHtml(p.race_location)}` : ""}` +
          `${p.race_url ? `${p.race_location ? " · " : ""}<a href="${app.escapeHtml(p.race_url)}" target="_blank" rel="noopener">Race website ↗</a>` : ""}</p>`
        : "") +
      (p.goal ? `<p class="pf-goal">🎯 ${app.escapeHtml(p.goal)}</p>` : "") +
      (p.methodology ? `<p class="pf-goal">📈 ${app.escapeHtml(METHOD_LABEL[p.methodology])}</p>` : "") +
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
      `<div class="pf-field pf-wide pf-race-find"><label for="pf-race-find">Find your race</label>` +
      `<input id="pf-race-find" type="search" autocomplete="off" placeholder="Search upcoming races…" role="combobox" aria-expanded="false" aria-controls="pf-race-list">` +
      `<ul class="suggest" id="pf-race-list" role="listbox" hidden></ul>` +
      `<small id="pf-race-note">Upcoming races, refreshed daily. Or type your race below.</small></div>` +
      `<input type="hidden" name="race_location" value="${app.escapeHtml(p.race_location || "")}">` +
      `<input type="hidden" name="race_url" value="${app.escapeHtml(p.race_url || "")}">` +
      field("name", "Your first name", text("name", p.name, 'maxlength="60" autocomplete="given-name"')) +
      field("race_name", "Race name", text("race_name", p.race_name, 'maxlength="80" placeholder="e.g. IRONMAN 70.3 Bintan"')) +
      field("race_type", "Distance", `<select id="pf-race_type" name="race_type">${opts(RACE_LABEL, p.race_type, "Choose…")}</select>`) +
      field("race_date", "Race date", `<input id="pf-race_date" name="race_date" type="date" value="${p.race_date || ""}">`) +
      field("goal", "Goal", text("goal", p.goal, 'maxlength="120" placeholder="e.g. Finish strong, or sub 6 hours"')) +
      `</fieldset><fieldset><legend>Training</legend>` +
      `<div class="pf-field pf-wide"><label for="pf-methodology">Training approach</label>` +
      `<select id="pf-methodology" name="methodology">${opts(METHOD_LABEL, p.methodology, "Let the coach decide")}</select>` +
      `<small id="pf-method-about">${app.escapeHtml(METHOD_ABOUT[p.methodology || ""])}</small></div>` +
      field("experience", "Experience", `<select id="pf-experience" name="experience">${opts(EXPERIENCE_LABEL, p.experience, "Choose…")}</select>`) +
      field("age", "Age", num("age", p.age, 14, 90), "For heart-rate targets") +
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

  // ---------- Race picker ----------
  // The coach Worker serves upcoming races at /races, rebuilt daily from Triathlon Singapore's
  // calendar and a curated list of official race pages.
  const racesUrl = url ? url.replace(/\/chat$/, "/races") : "";
  let races = null, racesAt = 0, racesError = "";
  async function loadRaces() {
    if (races && Date.now() - racesAt < 60 * 60 * 1000) return races;
    if (!racesUrl) throw new Error("The race list needs the coach service (COACH_URL).");
    const r = await fetch(racesUrl);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    races = Array.isArray(j.races) ? j.races : [];
    racesAt = Date.now();
    return races;
  }
  const raceDay = (d) => new Date(`${d}T00:00:00+08:00`).toLocaleDateString("en-SG", { timeZone: "Asia/Singapore", day: "numeric", month: "short", year: "numeric" });
  let raceMatches = [], raceActive = -1;
  function renderRaceList() {
    const list = document.getElementById("pf-race-list");
    const input = document.getElementById("pf-race-find");
    if (!list) return;
    list.innerHTML = raceMatches.map((r, i) =>
      `<li role="option" data-race="${i}" aria-selected="${i === raceActive}">${app.escapeHtml(r.name)}` +
      `<small>${app.escapeHtml([raceDay(r.date), r.location, r.sport !== "triathlon" ? r.sport : ""].filter(Boolean).join(" · "))}</small></li>`).join("");
    list.hidden = !raceMatches.length;
    input.setAttribute("aria-expanded", String(!list.hidden));
  }
  async function searchRaces(q) {
    const note = document.getElementById("pf-race-note");
    try {
      const all = await loadRaces();
      racesError = "";
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      raceMatches = all.filter((r) => words.every((w) => `${r.name} ${r.location} ${r.sport}`.toLowerCase().includes(w))).slice(0, 8);
      raceActive = -1;
      if (note) note.textContent = all.length
        ? (raceMatches.length || !q ? `${all.length} upcoming races, refreshed daily. Or type your race below.` : "No match. Type your race below instead.")
        : "No upcoming races listed yet. Type your race below.";
    } catch (err) {
      racesError = err.message;
      raceMatches = [];
      if (note) note.textContent = `Race list unavailable (${racesError}). Type your race below.`;
    }
    renderRaceList();
  }
  function chooseRace(r) {
    const form = document.getElementById("pfForm");
    if (!form || !r) return;
    form.elements.race_name.value = r.name;
    form.elements.race_date.value = r.date;
    form.elements.race_type.value = r.race_type || ""; // unknown distance: let the athlete choose
    form.elements.race_location.value = r.location || "";
    form.elements.race_url.value = r.url || "";
    document.getElementById("pf-race-find").value = "";
    raceMatches = [];
    renderRaceList();
    const note = document.getElementById("pf-race-note");
    if (note) note.textContent = `Picked ${r.name} on ${raceDay(r.date)}. Press Save profile to keep it.`;
  }
  $("#coachProfileView").addEventListener("input", (e) => {
    if (e.target.id === "pf-race-find") searchRaces(e.target.value.trim());
  });
  $("#coachProfileView").addEventListener("focusin", (e) => {
    if (e.target.id === "pf-race-find" && !e.target.value) searchRaces("");
  });
  $("#coachProfileView").addEventListener("keydown", (e) => {
    if (e.target.id !== "pf-race-find" || !raceMatches.length) return;
    if (e.key === "ArrowDown") { raceActive = Math.min(raceMatches.length - 1, raceActive + 1); renderRaceList(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { raceActive = Math.max(0, raceActive - 1); renderRaceList(); e.preventDefault(); }
    else if (e.key === "Enter") { e.preventDefault(); chooseRace(raceMatches[Math.max(0, raceActive)]); }
    else if (e.key === "Escape") { raceMatches = []; renderRaceList(); }
  });
  $("#coachProfileView").addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-race]");
    if (!li) return;
    e.preventDefault();
    chooseRace(raceMatches[+li.dataset.race]);
  });

  $("#coachProfileView").addEventListener("change", (e) => {
    if (e.target.id === "pf-methodology") {
      $("#pf-method-about").textContent = METHOD_ABOUT[e.target.value] || "";
      return;
    }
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
      race_location: val("race_location"), race_url: val("race_url"),
      methodology: val("methodology"), age: numOrClear("age"),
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

  /**
   * Send a message and run the agent loop. With `alert`, the message comes from the app (a live
   * ride alert): it's shown as a short note instead of a user bubble and never carries photos.
   */
  async function send(text, alert = null) {
    if (!url) {
      if (alert) return; // no coach on this site: the live panel's own proposal stands
      s.view.push({ type: "user", text }, { type: "error", text: "The AI Coach isn't connected on this site yet: config.js has no COACH_URL." });
      save(); render();
      return;
    }
    // Older photos become short notes; only this message's photos are sent in full.
    s.messages = L.stripImages(s.messages);
    const snapshot = s.messages.length;
    const sending = alert ? [] : photos;
    if (!alert) { photos = []; renderPhotos(); }
    const words = text || (sending.length ? "Here’s my activity. How did it go?" : "");
    s.messages.push({
      role: "user",
      content: sending.length
        ? [{ type: "text", text: words }, ...sending.map((p) => ({ type: "image_url", image_url: { url: p.full } }))]
        : words,
    });
    s.view.push(alert ? { type: "live", text: alert } : { type: "user", text: words, ...(sending.length ? { thumbs: sending.map((p) => p.thumb) } : {}) });
    setBusy("Thinking…");
    render();
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const msg = await callCoach();
        s.messages.push(msg);
        if (msg.content && msg.content.trim() && !(msg.tool_calls && msg.tool_calls.length)) {
          s.view.push({ type: "coach", text: msg.content });
          if (alert && app.liveNote) app.liveNote(firstSentences(msg.content, 320)); // the rider sees it on the map panel
        }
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
      if (alert) {
        s.view.push({ type: "error", text: `${err.message} The coach couldn't look at this alert; the app's own proposal stands.` });
      } else {
        s.view.push({ type: "error", text: `${err.message} Your message wasn't answered; try again.` });
        $("#coachInput").value = text;
        if (sending.length && !photos.length) { photos = sending; } // give the photos back to retry
      }
    }
    s.messages = L.stripImages(s.messages); // keep stored history small
    busy = false;
    renderPhotos();
    save();
    render();
    if (pendingAlert) { const a = pendingAlert; pendingAlert = null; send(a.text, a.short); }
  }

  // ---------- Live ride alerts ----------
  // The app calls this once per new hazard on the route ahead. The model sees labels and km,
  // never coordinates. If the coach is busy, the latest alert waits for it.
  let pendingAlert = null;
  function liveAlert(hazards, status) {
    if (!url || !hazards.length) return;
    const lines = hazards.map((h) => `${h.label}${h.aheadM === null || h.aheadM === undefined ? "" : `, ${(h.aheadM / 1000).toFixed(1)} km ahead`} (id ${h.id}, ${h.severity})`);
    const proposal = status && status.pending_proposal ? ` The app is proposing: "${status.pending_proposal.summary}"` : " The app hasn't proposed a reroute.";
    const text = `Live alert (sent by the app, not typed by the athlete). New on the route ahead: ${lines.join("; ")}.${proposal} Back the proposal or suggest a better plan, in one or two sentences for someone on the move.`;
    const short = `Live alert: ${hazards.map((h) => h.label).join(", ")}`;
    if (busy) { pendingAlert = { text, short }; return; }
    send(text, short);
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
      case "update_plan_sessions": {
        if (!s.plan) return { ok: false, error: "There's no saved plan yet. Write one with save_week_plan." };
        const { plan, changes, warnings } = L.mergePlanSessions(s.plan, args.sessions);
        if (!changes.length) return { ok: false, error: "No valid sessions to change. Each needs a date (YYYY-MM-DD) and a sport.", warnings };
        s.plan = plan;
        s.view.push({ type: "plan-update", reason: String(args.reason || "").slice(0, 200), changes });
        save();
        render();
        return { ok: true, shown_to_athlete: true, changes, warnings };
      }
      case "set_session_done": {
        const next = L.setSessionDone(s.plan, args.date, args.done === true);
        if (!next) return { ok: false, error: `No training session on ${args.date} in the saved plan.` };
        s.plan = next;
        save();
        return { ok: true, date: args.date, done: args.done === true, progress: L.planProgress(s.plan) };
      }
      case "get_live_route_status":
        return app.liveStatus ? app.liveStatus() : { active: false, note: "Live sessions aren't available here." };
      case "propose_reroute": {
        if (!app.liveReroute) return { ok: false, error: "Live sessions aren't available here." };
        const strategy = ["auto", "detour", "shorten", "shelter"].includes(args.strategy) ? args.strategy : "auto";
        const summary = await app.liveReroute(String(args.hazard_id || ""), strategy, String(args.note || "").slice(0, 200));
        return { ok: true, shown_to_athlete: true, summary, note: "Proposed only: the route changes when the athlete taps Accept." };
      }
      default:
        return { error: `Unknown tool ${name}` };
    }
  }

  return {
    open: () => setOpen(true),
    liveAlert,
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
