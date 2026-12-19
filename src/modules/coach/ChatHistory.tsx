// The AI Coach's History tab: past conversations from the account, newest first, grouped by day.
// Tap one to carry on with it; delete asks first. Store and Firestore: chatHistory.ts.
import { useEffect, useState } from "react";
import { useAppState } from "../../app/store.ts";
import type { CoachEngine } from "./coachEngine.ts";
import { MAX_CHATS, deleteChat, syncChatHistory, useChatHistory, type PastChat } from "./chatHistory.ts";
import { sgDay } from "./races.ts";

const DAY_MS = 86_400_000;
/** "Today", "Yesterday", "Mon 14 Dec" or "14 Dec 2025". */
export function dayLabel(day: string, today = sgDay()): string {
  if (day === today) return "Today";
  const t = Date.parse(`${today}T00:00:00Z`), d = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(d)) return "Earlier";
  if (t - d === DAY_MS) return "Yesterday";
  const date = new Date(d);
  const opts: Intl.DateTimeFormatOptions = t - d < 7 * DAY_MS
    ? { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }
    : { day: "numeric", month: "short", ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}), timeZone: "UTC" };
  return date.toLocaleDateString("en-SG", opts);
}

/** Group the list by day label, keeping its order. */
function groups(list: readonly PastChat[]): [string, PastChat[]][] {
  const out: [string, PastChat[]][] = [];
  for (const c of list) {
    const label = dayLabel(c.day);
    const last = out.at(-1);
    if (last && last[0] === label) last[1].push(c); else out.push([label, [c]]);
  }
  return out;
}

export function ChatHistoryView({ engine, hidden }: { engine: CoachEngine; hidden: boolean }) {
  const uid = useAppState((s) => s.user?.uid ?? null);
  const h = useChatHistory();
  const [confirm, setConfirm] = useState<string | null>(null);
  useEffect(() => { if (!hidden) void syncChatHistory(uid); }, [uid, hidden]);
  const busy = !!engine.busy || !!h.busy;

  return (
    <div className="coach-view coach-history" id="coachHistoryView" role="tabpanel" aria-labelledby="coachTabHistory" hidden={hidden}>
      <div className="ch-top">
        <button type="button" className="primary ch-new" disabled={!!engine.busy} onClick={() => engine.newChat()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
          New chat
        </button>
        <p className="hint">Each day starts a new chat. Your last {MAX_CHATS} are kept here, in your account.</p>
      </div>
      {!uid ? (
        <p className="ch-empty">Sign in to keep your past chats.</p>
      ) : h.loading ? (
        <p className="ch-empty">Loading your chats…</p>
      ) : h.error ? (
        <p className="ch-error" role="alert">{h.error} <button type="button" className="link-btn" onClick={() => void syncChatHistory(null).then(() => syncChatHistory(uid))}>Try again</button></p>
      ) : !h.list.length ? (
        <p className="ch-empty">No past chats yet. When you start a new chat, or a new day begins, the old one is kept here.</p>
      ) : (
        groups(h.list).map(([label, items]) => (
          <section className="ch-group" key={label} aria-label={label}>
            <h3>{label}</h3>
            <ul>
              {items.map((c) => (
                <li key={c.slot} className="ch-row">
                  {confirm === c.slot ? (
                    <div className="ch-confirm">
                      <span>Delete this chat for good?</span>
                      <button type="button" className="danger small-btn" disabled={busy} onClick={() => { setConfirm(null); void deleteChat(c.slot); }}>Delete</button>
                      <button type="button" className="secondary small-btn" onClick={() => setConfirm(null)}>Keep</button>
                    </div>
                  ) : (
                    <>
                      <button type="button" className="ch-open" disabled={busy} onClick={() => void engine.openPast(c.slot)} title="Carry on with this chat">
                        {h.busy === c.slot ? "Opening…" : c.title}
                      </button>
                      <button type="button" className="icon-btn ch-del" aria-label={`Delete “${c.title}”`} disabled={busy} onClick={() => setConfirm(c.slot)}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
