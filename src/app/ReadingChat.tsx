"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicChat } from "@/lib/readingChat";

/**
 * 오늘의 말씀 아래 채팅창. 보내면 맥의 Claude(구독)가 답한다 — 컨트롤 타워를 거쳐 한 번에 하나씩이라
 * 답이 오기까지 수십 초에서 몇 분 걸린다. 기다리는 동안만 몇 초마다 확인한다.
 * 운영자 본인만 쓸 수 있어서, 서버가 403 을 주면(가족 등) 아무것도 그리지 않는다.
 */
export function ReadingChat({ readingId, en }: { readingId: number; en: boolean }) {
  const id = `reading-${readingId}`;
  const [chat, setChat] = useState<PublicChat | null>(null);
  const [hidden, setHidden] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const count = chat?.messages.length ?? 0;

  const load = useCallback(
    () =>
      fetch(`/api/reading/chat?id=${encodeURIComponent(id)}`, { cache: "no-store" })
        .then(async (r) => {
          if (r.ok) setChat(await r.json());
          else if (r.status === 403 || r.status === 401 || r.status === 402) setHidden(true);
        })
        .catch(() => {}),
    [id],
  );

  // 말씀이 바뀌면 page 가 key 로 새로 그린다 — 여기서는 처음 한 번만 불러온다.
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!chat?.waiting) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [chat?.waiting, load]);

  // 알림을 눌러 들어오면(/#reading-chat) 채팅창까지 내려 준다 — 처음 한 번만.
  const box = useRef<HTMLElement>(null);
  const loaded = !!chat;
  useEffect(() => {
    if (loaded && window.location.hash === "#reading-chat") {
      box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      history.replaceState(null, "", window.location.pathname);
    }
  }, [loaded]);

  const first = useRef(true);
  useEffect(() => {
    // 처음 불러올 때는 끌어내리지 않는다 — 말씀을 읽던 자리에서 화면이 튀지 않게.
    if (first.current) {
      if (count) first.current = false;
      return;
    }
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [count]);

  // 보고 있는 동안 답이 오면, 맥의 알림(notify)이 화면보다 조금 늦게 올 수 있어서
  // 20초 뒤에 한 번 더 불러 그 알림을 읽음으로 돌린다 — 본 답 때문에 종에 1 이 남지 않게.
  const replies = chat?.messages.filter((m) => m.role === "claude").length ?? 0;
  const seen = useRef(replies);
  useEffect(() => {
    if (replies <= seen.current) return;
    seen.current = replies;
    const t = setTimeout(load, 20000);
    return () => clearTimeout(t);
  }, [replies, load]);

  async function send() {
    const input = text.trim();
    if (!input || sending) return;
    setSending(true);
    setError(null);
    first.current = false;
    const r = await fetch("/api/reading/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, text: input }),
    }).catch(() => null);
    if (r?.ok) {
      setChat(await r.json());
      setText("");
    } else {
      setError((r && (await r.json().catch(() => null))?.error) || (en ? "Couldn't send. Try again." : "못 보냈어요. 다시 보내 주세요."));
    }
    setSending(false);
  }

  if (hidden || !chat) return null;

  return (
    <section ref={box} id="reading-chat" className="scroll-mt-4 rounded-xl border border-[var(--line)] bg-[var(--paper-raised)] p-4">
      <h2 className="text-sm font-semibold text-[var(--ink)]">
        💬 {en ? "Talk about this passage" : "이 말씀으로 이야기하기"}
      </h2>

      {chat.messages.length ? (
        <ul className="mt-3 space-y-3">
          {chat.messages.map((m, i) => (
            <li key={i} className={m.role === "user" ? "flex justify-end" : "flex"}>
              <div
                className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm leading-relaxed ${
                  m.role === "user"
                    ? "bg-[var(--clay-deep)] text-[var(--paper-raised)]"
                    : "border border-[var(--line)] bg-[var(--clay-tint)] text-[var(--ink)]"
                }`}
              >
                {m.text}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-xs text-[var(--ink-soft)]">
          {en
            ? "Ask a question, share what struck you, or pray it through — Claude on the Mac answers."
            : "궁금한 점, 마음에 남은 구절, 삶에 적용할 점… 무엇이든 물어보세요. 맥의 Claude 가 답해요."}
        </p>
      )}

      {chat.waiting ? (
        <p className="mt-3 text-xs text-[var(--ink-soft)]">
          {en
            ? `Claude is ${chat.status === "running" ? "writing" : "on its way"}…`
            : chat.status === "running"
              ? "Claude 가 답을 쓰고 있어요…"
              : "Claude 에게 전하는 중이에요…"}
          {chat.progress ? ` ${chat.progress}` : ""}
        </p>
      ) : null}
      {error ? <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
      <div ref={end} />

      <div className="mt-3 flex items-end gap-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          rows={1}
          placeholder={en ? "Message about this passage…" : "이 말씀에 대해 적어 보세요…"}
          className="max-h-32 min-h-[42px] flex-1 resize-none rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-2.5 text-[16px] leading-snug text-[var(--ink)] outline-none focus:border-[var(--clay)]"
        />
        <button
          type="button"
          onClick={send}
          disabled={sending || !text.trim()}
          className="h-[42px] shrink-0 rounded-lg bg-[var(--clay-deep)] px-4 text-sm font-semibold text-[var(--paper-raised)] disabled:opacity-40"
        >
          {sending ? "…" : en ? "Send" : "보내기"}
        </button>
      </div>
    </section>
  );
}
