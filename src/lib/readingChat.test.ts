import { describe, expect, it, vi } from "vitest";

vi.mock("@vercel/blob", () => ({ get: vi.fn(), put: vi.fn() }));

import { applyOrders, marker, orderBody, parseReadingChatId, readingChatId, readingSubject, type Chat, type TowerOrder } from "./readingChat";

const reading = {
  forDate: "2026-12-29",
  passageRef: "GEN 1:1-31",
  theme: "빛이 있으라",
  storySummary: "하나님이 세상을 지으셨다.",
  historicalContext: "고대 근동의 창조 이야기들 사이에서.",
  personalMessage: "오늘도 빛을 비추신다.",
};

const order = (o: Partial<TowerOrder>): TowerOrder => ({
  id: "o1",
  repo: "claude_general",
  text: "",
  status: "running",
  created: 0,
  ...o,
});

describe("reading chat ids", () => {
  it("round-trips a reading id and rejects anything else", () => {
    expect(parseReadingChatId(readingChatId(42))).toBe(42);
    expect(parseReadingChatId("team-rams")).toBeNull();
    expect(parseReadingChatId("reading-../x")).toBeNull();
  });
});

describe("orderBody", () => {
  it("carries the marker and the reading on a fresh session, and only the header after", () => {
    const chat: Chat = { id: "reading-7", messages: [{ role: "user", text: "왜 빛이 먼저일까요?", ts: 1 }] };
    const subject = readingSubject(chat, reading);
    const first = orderBody(chat, subject, "왜 빛이 먼저일까요?");
    expect(first.split("\n")[0]).toContain(marker(chat));
    expect(first).toContain("GEN 1:1-31");
    expect(first).toContain("오늘도 빛을 비추신다.");

    const resumed = orderBody({ ...chat, session: "sid" }, subject, "더 알려주세요");
    expect(resumed).toContain(marker(chat));
    expect(resumed).not.toContain("오늘도 빛을 비추신다.");
  });
});

describe("applyOrders", () => {
  it("pairs a pending send with its tower order by marker and pulls Claude's reply", () => {
    const now = 1_800_000_000_000;
    const chat: Chat = { id: "reading-7", messages: [{ role: "user", text: "q", ts: now }], pendingSince: now };
    const changed = applyOrders(
      chat,
      [
        order({ id: "other", text: "[x · #wf-reading-8]", created: now / 1000 }),
        order({
          id: "mine",
          text: `[Wordflow 말씀 대화 · ${marker(chat)}`,
          created: now / 1000,
          status: "done",
          sid: "sess",
          messages: [{ role: "claude", text: "빛은 질서의 시작이에요.\n\n[[DONE]]", ts: 5 }],
        }),
      ],
      now + 1000,
    );
    expect(changed).toBe(true);
    expect(chat.orderId).toBe("mine");
    expect(chat.session).toBe("sess");
    expect(chat.pendingSince).toBeUndefined();
    expect(chat.messages.at(-1)).toMatchObject({ role: "claude", text: "빛은 질서의 시작이에요." });
    // 같은 답을 두 번 담지 않는다
    expect(applyOrders(chat, [order({ id: "mine", status: "done", sid: "sess", messages: [{ role: "claude", text: "x", ts: 5 }] })])).toBe(false);
  });

  it("gives up after 20 minutes with no matching order", () => {
    const chat: Chat = { id: "reading-7", messages: [], pendingSince: 1 };
    applyOrders(chat, [], 21 * 60 * 1000);
    expect(chat.status).toBe("failed");
    expect(chat.messages.at(-1)?.role).toBe("claude");
  });
});
