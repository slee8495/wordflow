import { get, put } from "@vercel/blob";

/**
 * 오늘의 말씀 아래 채팅 — SL Sports 의 글 아래 채팅과 같은 길로 돈다(2026-12-29 사용자: "SL sports 처럼").
 *
 *   이 앱 → 컨트롤 타워 sl-tower /api/remote (order_add · order_send, 타워 앱 키 TOWER_APP_KEY)
 *        → 맥 remote.py 가 claude_general 레포에서 Claude Code 세션을 돌리고 답을 inventory.orders 로 올림
 *        → 이 서버가 말씀의 대화(Blob `chats/<id>.json`)에 옮겨 담음(화면이 기다리는 동안 몇 초마다 확인)
 *
 * 모델 비용은 맥의 Claude 구독이다. 타워의 사용량 게이트·한 번에 하나 규칙을 그대로 따른다.
 * 말씀 하나 = 대화 하나 = 세션 하나. 첫 메시지에 그 말씀(본문 범위·주제·배경·메시지)을 실어 보낸다.
 */

const TOWER = process.env.TOWER_URL ?? "https://sl-tower.vercel.app";
const REPO = "claude_general";
const LIVE = new Set(["queued", "running", "need_you"]);
const PENDING_GIVE_UP_MS = 20 * 60 * 1000;

export type ChatMessage = { role: "user" | "claude"; text: string; ts: number };
export type Chat = {
  id: string;
  messages: ChatMessage[];
  session?: string;
  orderId?: string;
  pendingSince?: number;
  syncedTs?: number;
  status?: string;
  progress?: string | null;
};
export type TowerOrder = {
  id: string;
  repo: string;
  text: string;
  status: string;
  created: number;
  sid?: string | null;
  progress?: string | null;
  messages?: { role: "user" | "claude"; text: string; ts: number }[];
};

const blobPath = (id: string) => `chats/${id}.json`;
export const readingChatId = (readingId: number) => `reading-${readingId}`;
export const parseReadingChatId = (id: string): number | null => {
  const m = /^reading-(\d{1,12})$/.exec(id);
  return m ? Number(m[1]) : null;
};

export async function readChat(id: string): Promise<Chat | null> {
  try {
    const r = await get(blobPath(id), { access: "private", useCache: false });
    if (!r) return { id, messages: [] };
    if (r.statusCode !== 200 || !r.stream) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch (e) {
    if (e instanceof Error && e.name === "BlobNotFoundError") return { id, messages: [] };
    console.error("[chat] read", e);
    return null;
  }
}

async function writeChat(chat: Chat) {
  await put(blobPath(chat.id), JSON.stringify(chat), {
    access: "private",
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: "application/json",
  });
}

function towerHeaders() {
  const key = process.env.TOWER_APP_KEY;
  if (!key) throw new Error("TOWER_APP_KEY missing");
  return { "x-app-key": key, "content-type": "application/json" };
}

async function towerOrders(): Promise<TowerOrder[] | null> {
  try {
    const r = await fetch(`${TOWER}/api/remote`, {
      headers: towerHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    return (await r.json())?.remote?.inventory?.orders ?? [];
  } catch {
    return null;
  }
}

async function towerCommand(kind: "order_add" | "order_send", args: Record<string, unknown>) {
  const r = await fetch(`${TOWER}/api/remote`, {
    method: "POST",
    headers: towerHeaders(),
    body: JSON.stringify({ kind, args }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`tower ${kind} ${r.status}`);
}

/** 타워 지시를 찾는 표식. order_add 가 id 를 안 돌려줘서 첫 줄의 이 글자로 짝을 찾는다. */
export const marker = (chat: Pick<Chat, "id">) => `#wf-${chat.id}]`;

/** 대화의 주제 — 첫 메시지 머리말과, 세션이 없을 때 실어 보내는 바탕. */
export type Subject = { header: string; background: string };

export type ReadingForChat = {
  forDate: string;
  passageRef: string | null;
  theme: string;
  storySummary: string;
  historicalContext: string;
  personalMessage: string;
};

export function readingSubject(chat: Pick<Chat, "id">, r: ReadingForChat): Subject {
  return {
    header: `[Wordflow 말씀 대화 · ${marker(chat)}
(Wordflow 앱의 오늘의 말씀 아래 채팅창에서 온 메시지입니다. 이 본문과 주제를 두고 함께 묵상하며 대화합니다 —
본문의 뜻·배경·인물, 삶에 적용하기, 기도, 떠오른 질문 무엇이든.
사용자는 폰으로 읽습니다 — 한국어로 따뜻하고 짧게 답하세요. 성경 구절을 인용할 때는 장·절을 밝히고, 모르는 것은 지어내지 마세요.
코드·파일은 고치지 마세요. 끝에 [[DONE]] 같은 표식은 붙이지 마세요.)`,
    background: `[오늘의 말씀 · ${r.forDate}]
본문: ${r.passageRef ?? "?"}
주제: ${r.theme}
줄거리: ${r.storySummary}
배경: ${r.historicalContext}
오늘의 메시지: ${r.personalMessage}
[여기까지]`,
  };
}

function context(chat: Chat) {
  const recent = chat.messages.slice(-13, -1);
  if (!recent.length) return "";
  const lines = recent.map((m) => `${m.role === "user" ? "나" : "Claude"}: ${m.text.slice(0, 800)}`);
  return `\n\n[이 대화의 지난 이야기 — 이어서 답해 주세요]\n${lines.join("\n")}\n[여기까지]`;
}

/** 타워 상태를 대화에 옮긴다. 바뀌었으면 true. */
export function applyOrders(chat: Chat, orders: TowerOrder[] | null, now = Date.now()): boolean {
  if (!orders) return false;
  const before = JSON.stringify(chat);
  let o = chat.orderId ? orders.find((x) => x.id === chat.orderId) : undefined;
  if (!o && chat.pendingSince) {
    const since = chat.pendingSince;
    o = orders
      .filter((x) => x.text.includes(marker(chat)) && x.created * 1000 >= since - 120_000)
      .sort((a, b) => b.created - a.created)[0];
    if (o) {
      chat.orderId = o.id;
      chat.pendingSince = undefined;
    } else if (now - since > PENDING_GIVE_UP_MS) {
      chat.pendingSince = undefined;
      chat.status = "failed";
      chat.progress = null;
      chat.messages.push({
        role: "claude",
        text: "⚠️ 맥이 이 메시지를 받지 못했어요(맥이 꺼져 있거나 타워가 멈춤). 다시 보내 주세요.",
        ts: now,
      });
    }
  }
  if (o) {
    if (o.sid) chat.session = o.sid;
    chat.status = o.status;
    chat.progress = o.status === "running" ? (o.progress ?? null) : null;
    const fresh = (o.messages ?? []).filter((m) => m.role === "claude" && m.ts > (chat.syncedTs ?? 0));
    for (const m of fresh) {
      chat.messages.push({ role: "claude", text: m.text.replace(/\n*\[\[(DONE|NEED_YOU)\]\]\s*$/, ""), ts: now });
    }
    if (fresh.length) chat.syncedTs = Math.max(...fresh.map((m) => m.ts));
  } else if (chat.orderId) {
    // 타워가 끝난 지시를 정리했다 — 다음에 보낼 때 세션으로 새로 만든다
    chat.orderId = undefined;
    if (chat.status && LIVE.has(chat.status)) chat.status = "done";
    chat.progress = null;
  }
  return JSON.stringify(chat) !== before;
}

/** 기다리는 답이 있으면 타워에서 가져온다. */
export async function syncChat(chat: Chat): Promise<Chat> {
  const waiting = chat.pendingSince || (chat.status && LIVE.has(chat.status)) || chat.orderId;
  if (!waiting) return chat;
  if (applyOrders(chat, await towerOrders())) await writeChat(chat);
  return chat;
}

/** 타워로 보낼 첫 메시지(세션이 없을 때) 또는 세션 이어가기 메시지. */
export function orderBody(chat: Chat, subject: Subject, input: string) {
  return `${subject.header}\n\n${chat.session ? "" : `${subject.background}${context(chat)}\n\n`}${input}`;
}

export async function sendChat(chat: Chat, subject: Subject, input: string): Promise<Chat> {
  const orders = await towerOrders();
  applyOrders(chat, orders);
  const now = Date.now();
  chat.messages.push({ role: "user", text: input, ts: now });
  const o = chat.orderId ? orders?.find((x) => x.id === chat.orderId) : undefined;
  if (o) {
    await towerCommand("order_send", { id: o.id, text: input });
  } else {
    await towerCommand("order_add", {
      repo: REPO,
      text: orderBody(chat, subject, input),
      ...(chat.session ? { session: chat.session } : {}),
    });
    chat.orderId = undefined;
    chat.pendingSince = now;
  }
  chat.status = "queued";
  chat.progress = null;
  await writeChat(chat);
  return chat;
}

/** 화면에 내보낼 모양 — 타워 내부 값은 뺀다. */
export const publicChat = (c: Chat) => ({
  messages: c.messages,
  waiting: !!c.pendingSince || (!!c.status && LIVE.has(c.status)),
  status: c.status ?? null,
  progress: c.progress ?? null,
});
export type PublicChat = ReturnType<typeof publicChat>;
