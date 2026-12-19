import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PastChat } from "./chatHistory.ts";

// Firestore isn't reachable here: the engine tests below replace the store's calls.
vi.mock("./chatHistory.ts", async (orig) => {
  const real = await orig<typeof import("./chatHistory.ts")>();
  return { ...real, archiveChat: vi.fn(async () => true), loadChat: vi.fn(), deleteChat: vi.fn(async () => true) };
});
const H = await import("./chatHistory.ts");
const { CoachEngine } = await import("./coachEngine.ts");
const { dayLabel } = await import("./ChatHistory.tsx");
const { registerService, resetAppStore } = await import("../../app/store.ts");
const { sgDay } = await import("./races.ts");

const chat = (slot: string, session: string, updatedAt: number): PastChat => ({ slot, session, title: "t", day: "2026-12-01", updatedAt });

describe("chat history store", () => {
  it("puts a chat back in its own slot, else a free one, else the oldest", () => {
    expect(H.slotFor([], "a")).toBe("h00");
    expect(H.slotFor([chat("h00", "a", 5), chat("h01", "b", 6)], "a")).toBe("h00");
    expect(H.slotFor([chat("h00", "a", 5), chat("h02", "b", 6)], "c")).toBe("h01");
    const full = Array.from({ length: H.MAX_CHATS }, (_, i) => chat(`h${String(i).padStart(2, "0")}`, `s${i}`, 100 + i));
    full[7].updatedAt = 1; // the oldest
    expect(H.slotFor(full, "new")).toBe("h07");
  });

  it("titles a chat by its first message, cleaned and cut to fit", () => {
    expect(H.chatTitle([{ type: "coach", text: "Hi" }, { type: "user", text: "  Plan my\nweek  " }])).toBe("Plan my week");
    expect(H.chatTitle([{ type: "auto", text: "Synced a 40 km ride" }])).toBe("Workout check: Synced a 40 km ride");
    expect(H.chatTitle([{ type: "user", text: "x".repeat(100) }])).toHaveLength(58);
    expect(H.chatTitle([])).toBe("Conversation");
    expect(H.hasConversation({ view: [{ type: "coach", text: "Hi" }] })).toBe(false);
    expect(H.hasConversation({ view: [{ type: "user", text: "Hi" }] })).toBe(true);
  });

  it("labels days the way the list groups them", () => {
    expect(dayLabel("2026-12-19", "2026-12-19")).toBe("Today");
    expect(dayLabel("2026-12-18", "2026-12-19")).toBe("Yesterday");
    expect(dayLabel("2026-12-15", "2026-12-19")).toMatch(/Tue.*15.*Dec/);
    expect(dayLabel("2026-11-02", "2026-12-19")).toMatch(/2.*Nov/);
    expect(dayLabel("2025-11-02", "2026-12-19")).toMatch(/2025/);
  });
});

describe("the coach's chats", () => {
  const URL = "https://coach.example/chat";
  const yesterday = new Date(Date.parse(`${sgDay()}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const reply = (content: string) => new Response(JSON.stringify({ message: { role: "assistant", content } }), { headers: { "content-type": "application/json" } });
  beforeEach(() => {
    vi.mocked(H.archiveChat).mockClear();
    registerService("account", { changed() {}, open() {}, getIdToken: async () => "id-token" } as never);
  });
  afterEach(() => resetAppStore());

  const seeded = (day: string) => {
    const e = new CoachEngine(URL);
    e.setState({ profile: { name: "Ann" }, plan: null, session: "old", day, messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "Hello" }], view: [{ type: "user", text: "hi" }, { type: "coach", text: "Hello" }] });
    return e;
  };

  it("a message on a new day puts yesterday's chat away and starts fresh, keeping the profile", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply("Morning!")));
    const e = seeded(yesterday);
    await e.send("Plan today");
    expect(H.archiveChat).toHaveBeenCalledWith(expect.objectContaining({ session: "old", day: yesterday }));
    expect(e.s.session).not.toBe("old");
    expect(e.s.view.map((v) => v.type)).toEqual(["user", "coach"]);
    expect(e.s.day).toBe(sgDay());
    expect(e.s.profile).toEqual({ name: "Ann" });
  });

  it("today's chat carries on, and opening the coach on a new day starts fresh", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply("Sure")));
    const today = seeded(sgDay());
    await today.send("And tomorrow?");
    expect(H.archiveChat).not.toHaveBeenCalled();
    expect(today.s.session).toBe("old");

    const e = seeded(yesterday);
    e.setTab("profile");
    e.setOpen(true);
    expect(H.archiveChat).toHaveBeenCalledTimes(1);
    expect(e.s.view).toEqual([]);
    expect(e.tab).toBe("profile"); // stays where the athlete was
  });

  it("New chat puts the conversation away; reopening a past chat puts the current one away first", async () => {
    const e = seeded(sgDay());
    e.newChat();
    expect(H.archiveChat).toHaveBeenCalledWith(expect.objectContaining({ session: "old" }));
    expect(e.s.view).toEqual([]);

    vi.mocked(H.archiveChat).mockClear();
    const now = seeded(sgDay());
    vi.mocked(H.loadChat).mockResolvedValueOnce({ session: "past", day: "2026-12-01", messages: [{ role: "user", content: "knee" }], view: [{ type: "user", text: "knee" }] });
    expect(await now.openPast("h03")).toBe(true);
    expect(H.archiveChat).toHaveBeenCalledWith(expect.objectContaining({ session: "old" }));
    expect(H.deleteChat).toHaveBeenCalledWith("h03");
    expect(now.s.session).toBe("past");
    expect(now.s.view).toEqual([{ type: "user", text: "knee" }]);
    expect(now.s.day).toBe(sgDay());
    expect(now.tab).toBe("chat");
  });
});
