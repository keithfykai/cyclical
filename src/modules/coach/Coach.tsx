// AI Coach module: port of coach.js (chat panel, My profile, race picker, photos, agent loop) plus
// app.js's coach bridge (coachApi, lines 1662-1683 and 1755-1756). Owns slots topbar.coach and
// coach.panel, and registers the "coach" service. The logic lives in coachEngine.ts.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import { InSlot } from "../../app/slots.tsx";
import { getService, registerService, useAppState } from "../../app/store.ts";
import { CoachEngine, getCoachEngine } from "./coachEngine.ts";
import { CHIPS, THUMB } from "./labels.ts";
import { PlanCard, PlanUpdateCard } from "./PlanCard.tsx";
import { PersonalSection, PreferencesSection, RaceSection } from "./ProfileView.tsx";
import { TrainingPlan } from "./TrainingPlan.tsx";
import { openView } from "../../app/views.ts";
import { ChatHistoryView } from "./ChatHistory.tsx";
import { SeasonSavedCard } from "./SeasonCard.tsx";
import * as L from "../../lib/index.ts";

/** Re-render when the coach engine changes. */
export function useCoachEngine(): CoachEngine {
  const engine = getCoachEngine();
  useSyncExternalStore(engine.subscribe, engine.getVersion, engine.getVersion);
  return engine;
}

export function Coach() {
  const engine = useCoachEngine();
  const open = useAppState((s) => s.coachOpen);
  // However the panel was opened (the coach button, the phone's bottom bar, a link), a chat from an
  // earlier day is put away first, so the coach opens on a fresh one.
  useEffect(() => { if (open) getCoachEngine().freshForToday(); }, [open]);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => registerService("coach", getCoachEngine().service()), []);

  // Escape closes the panel and gives focus back to the button.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") { getCoachEngine().setOpen(false); btnRef.current?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <InSlot name="topbar.coach">
        <button
          type="button" className="coach-btn" id="coachBtn" ref={btnRef}
          aria-expanded={open ? "true" : "false"} aria-controls="coachPanel"
          onClick={() => engine.setOpen(!open)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z" /><path d="M19 15l.8 1.9 1.9.8-1.9.8L19 20.4l-.8-1.9-1.9-.8 1.9-.8z" /></svg>
          AI Coach
        </button>
      </InSlot>
      <InSlot name="coach.panel">
        <CoachPanel engine={engine} open={open} onClose={() => { engine.setOpen(false); btnRef.current?.focus(); }} />
      </InSlot>
      {/* The profile lives on the Profile page, the plan on the Training page. */}
      <InSlot name="profile.personal"><PersonalSection engine={engine} /></InSlot>
      <InSlot name="profile.preferences"><PreferencesSection engine={engine} /></InSlot>
      <InSlot name="profile.race"><RaceSection engine={engine} /></InSlot>
      <InSlot name="training.plan"><TrainingPlan engine={engine} /></InSlot>
    </>
  );
}

/** "Sign in to use the AI Coach": in the log after a message sent while signed out, or in place of the message box. */
function SignInPrompt({ bar }: { bar?: boolean }) {
  return (
    <div className={bar ? "coach-signin bar" : "coach-signin"} role={bar ? undefined : "status"}>
      <p><b>Sign in to use the AI Coach.</b> It’s free with a Cyclical account, and your plan and chat follow you to every device.</p>
      <button type="button" className="primary" onClick={() => getService("account")?.open()}>Sign in</button>
    </div>
  );
}

/** The coach's mark beside its replies, as ChatGPT shows its logo. */
function Sparkle() {
  return <svg viewBox="0 0 24 24"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9zM19 15l.8 1.9 1.9.8-1.9.8L19 20.4l-.8-1.9-1.9-.8 1.9-.8z" /></svg>;
}

function CoachPanel({ engine, open, onClose }: { engine: CoachEngine; open: boolean; onClose: () => void }) {
  const refs = { chat: useRef<HTMLButtonElement>(null), history: useRef<HTMLButtonElement>(null) };
  const chat = engine.tab === "chat";
  const TABS = ["chat", "history"] as const;

  const onTabsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const i = Math.max(0, TABS.indexOf(engine.tab as (typeof TABS)[number]));
    const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
    engine.setTab(next);
    refs[next].current?.focus();
  };
  const tab = (key: (typeof TABS)[number], id: string, controls: string, label: string) => (
    <button type="button" role="tab" id={id} ref={refs[key]} aria-selected={engine.tab === key ? "true" : "false"} aria-controls={controls} tabIndex={engine.tab === key ? 0 : -1} onClick={() => engine.setTab(key)}>{label}</button>
  );

  return (
    <section className="coach-panel" id="coachPanel" hidden={!open} aria-labelledby="h-coach">
      <div className="coach-head">
        <div><h2 id="h-coach">AI Coach</h2><p>Plans your training week</p></div>
        <button type="button" className="icon-btn" id="coachReset" title="New chat" aria-label="Start a new chat" disabled={!!engine.busy} onClick={() => engine.newChat()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M17.5 3.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" /></svg>
        </button>
        <button type="button" className="icon-btn" id="coachClose" aria-label="Close AI Coach" onClick={onClose}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div className="coach-tabs" role="tablist" aria-label="AI Coach" onKeyDown={onTabsKey}>
        {tab("chat", "coachTabChat", "coachChatView", "Chat")}
        {tab("history", "coachTabHistory", "coachHistoryView", "History")}
        <button type="button" className="coach-tab-link" onClick={() => { onClose(); openView("profile"); }}>My profile ↗</button>
      </div>
      <ChatView engine={engine} open={open} hidden={!chat} />
      <ChatHistoryView engine={engine} hidden={engine.tab !== "history"} />
    </section>
  );
}

function ChatView({ engine, open, hidden }: { engine: CoachEngine; open: boolean; hidden: boolean }) {
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const { s, busy, photos } = engine;
  // The coach is for signed-in accounts (the server checks); signed out, the message box becomes a sign-in prompt.
  const signedIn = !!useAppState((st) => st.user);

  // Keep the log scrolled to the newest message (coach.js render()).
  useLayoutEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [engine.logSeq, hidden, open]);

  // The message box grows with what's typed, up to about eight lines (then it scrolls).
  useLayoutEffect(() => {
    const t = inputRef.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(t.scrollHeight, 200)}px`;
  }, [engine.draft, hidden, open]);

  // Focus the message box when the panel opens (after 50 ms, as before) or photos were added.
  const seq = engine.focusInputSeq;
  useEffect(() => {
    if (!seq || !open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [seq, open]);

  return (
    <div className="coach-view" id="coachChatView" role="tabpanel" aria-labelledby="coachTabChat" hidden={hidden}>
      <div className="coach-log" id="coachLog" role="log" aria-live="polite" ref={logRef}>
        {!s.view.length ? (
          <div className="coach-welcome">
            <span className="coach-mark big" aria-hidden="true"><Sparkle /></span>
            <h3>What can I help with?</h3>
            <p>Your AI coach for triathlon, running, cycling and open-water swimming. I plan your week around your race, your time and Singapore's weather.</p>
            <div className="coach-starters">
              {CHIPS.map((c) => <button type="button" key={c} disabled={!!busy} onClick={() => engine.chip(c)}>{c}</button>)}
            </div>
          </div>
        ) : s.view.map((v, i) => {
          switch (v.type) {
            case "user": {
              const thumbs = (v.thumbs || []).filter((t) => THUMB.test(t));
              return (
                <div className="coach-msg user" key={i}>
                  {thumbs.length ? <div className="msg-thumbs">{thumbs.map((t, k) => <img key={k} src={t} alt="Photo you shared" />)}</div> : null}
                  {v.text}
                </div>
              );
            }
            case "auto": return <div className="coach-msg live-note" key={i}>⌚ {v.text}</div>;
            case "live": return <div className="coach-msg live-note" key={i}>📍 {v.text}</div>;
            case "plan-update": return <PlanUpdateCard key={i} v={v} busy={!!busy} onSeePlan={() => engine.setTab("profile")} onAccept={() => v.id && engine.acceptProposal(v.id)} onReject={() => v.id && engine.rejectProposal(v.id)} />;
            // coachText escapes the text before adding its own markup.
            case "coach": return (
              <div className="coach-turn" key={i}>
                <span className="coach-mark" aria-hidden="true"><Sparkle /></span>
                <div className="coach-msg coach" dangerouslySetInnerHTML={{ __html: L.coachText(v.text) }} />
              </div>
            );
            case "error": return <div className="coach-msg error" role="alert" key={i}>{v.text}</div>;
            case "signin": return <SignInPrompt key={i} />;
            case "season": return v.season && Array.isArray(v.season.phases) && v.season.phases.length ? <SeasonSavedCard key={i} season={v.season} onSee={() => engine.setTab("profile")} /> : null;
            case "plan": return v.plan && Array.isArray(v.plan.sessions) ? <PlanCard key={i} engine={engine} plan={v.plan} source={i} /> : null;
            default: return null;
          }
        })}
        {busy ? (
          <div className="coach-turn">
            <span className="coach-mark" aria-hidden="true"><Sparkle /></span>
            <div className="coach-msg coach typing" aria-label="Coach is working"><i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" /><span id="coachStatus">{busy}</span></div>
          </div>
        ) : null}
      </div>
      {signedIn ? null : <SignInPrompt bar />}
      <div className="coach-chips" id="coachChips" hidden={!!busy || !s.view.length || !signedIn}>
        {CHIPS.map((c) => <button type="button" className="chip" key={c} onClick={() => engine.chip(c)}>{c}</button>)}
      </div>
      <div className="coach-photos" id="coachPhotos" hidden={!photos.length} aria-label="Photos to send">
        {photos.map((p, i) => (
          <span className="coach-photo" key={i}>
            <img src={p.thumb} alt={`Photo ${i + 1} to send`} />
            <button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => engine.removePhoto(i)}>×</button>
          </span>
        ))}
      </div>
      <form className="coach-form" id="coachForm" hidden={!signedIn} data-busy={busy ? "true" : undefined} ref={formRef} onSubmit={(e) => { e.preventDefault(); engine.submit(); }}>
        <button type="button" className="icon-btn coach-attach" id="coachAttach" aria-label="Add photos of an activity" title="Add photos (up to 3)" disabled={engine.attachDisabled} onClick={() => fileRef.current?.click()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="2" /><circle cx="12" cy="13" r="3.5" /><path d="M8.5 6l1.5-2.5h4L15.5 6" /></svg>
        </button>
        <input
          type="file" id="coachFile" accept="image/*" multiple hidden ref={fileRef}
          onChange={(e) => {
            const files = e.target.files ? [...e.target.files] : [];
            e.target.value = "";
            void engine.addFiles(files);
          }}
        />
        <label htmlFor="coachInput" className="sr-only">Message the coach</label>
        <textarea
          id="coachInput" rows={1} placeholder="Ask your coach anything" maxLength={2000} ref={inputRef}
          value={engine.draft}
          onChange={(e) => engine.setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); formRef.current?.requestSubmit(); }
          }}
        />
        <button type="submit" className="coach-send" id="coachSend" aria-label="Send" title="Send" disabled={!!busy || (!engine.draft.trim() && !photos.length)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" /></svg>
        </button>
      </form>
      <p className="coach-note">AI can make mistakes, and it isn’t medical advice. Messages and photos go to an AI model provider; photos are resized and their location data removed first. Don’t share private details.</p>
    </div>
  );
}
