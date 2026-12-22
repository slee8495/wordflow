"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { INBOX_CHANGED, setAppBadge } from "@/lib/appBadge";
import { useUser } from "../UserProvider";
import { useUiLanguage } from "../UiLanguageProvider";
import { AuthScreen } from "../AuthScreen";
import { LandingScreen } from "../LandingScreen";

type Item = { id: number; kind: string; title: string; body: string; url: string; readAt: string | null; createdAt: string };

function when(iso: string, lang: "ko" | "en") {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const en = lang === "en";
  if (mins < 1) return en ? "just now" : "방금";
  if (mins < 60) return en ? `${mins} min ago` : `${mins}분 전`;
  if (mins < 60 * 24) return en ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 60)}시간 전`;
  return new Intl.DateTimeFormat(en ? "en-US" : "ko-KR", { month: "long", day: "numeric", weekday: "short" }).format(d);
}

// The bell's list. Tapping a notice marks it read and opens the page it is about.
export default function NotificationsPage() {
  const { status, name } = useUser();
  const { uiLang } = useUiLanguage();
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);

  useEffect(() => {
    if (status !== "ready") return;
    fetch("/api/notifications/inbox")
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((d: { items: Item[] }) => setItems(d.items))
      .catch(() => setItems([]));
  }, [status]);

  async function markRead(body: { id: number } | { all: true }) {
    const res = await fetch("/api/notifications/inbox", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    const d = res?.ok ? ((await res.json()) as { unread: number }) : null;
    if (d) {
      setAppBadge(d.unread);
      window.dispatchEvent(new CustomEvent(INBOX_CHANGED, { detail: d.unread }));
    }
  }

  async function open(item: Item) {
    if (!item.readAt) {
      setItems((list) => list?.map((i) => (i.id === item.id ? { ...i, readAt: new Date().toISOString() } : i)) ?? null);
      await markRead({ id: item.id });
    }
    router.push(item.url);
  }

  async function readAll() {
    setItems((list) => list?.map((i) => ({ ...i, readAt: i.readAt ?? new Date().toISOString() })) ?? null);
    await markRead({ all: true });
  }

  if (status === "signedOut") return <LandingScreen />;
  if (name === null) return <AuthScreen />;

  const unread = items?.filter((i) => !i.readAt).length ?? 0;
  const tr = (ko: string, en: string) => (uiLang === "en" ? en : ko);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-[var(--ink)]">🔔 {tr("알림", "Notifications")}</h1>
        {unread > 0 && (
          <button onClick={readAll} className="text-xs text-[var(--ink-soft)] hover:text-[var(--ink)]">
            {tr("모두 읽음", "Mark all read")}
          </button>
        )}
      </div>
      {items === null && <p className="text-sm text-[var(--ink-soft)]">{tr("불러오는 중…", "Loading…")}</p>}
      {items?.length === 0 && (
        <p className="text-sm text-[var(--ink-soft)]">
          {tr(
            "아직 알림이 없어요. 새벽에 영상이 그려지거나, 디사이플 주일 말씀·Ordinary 설교가 올라오면 여기로 알려 드려요.",
            "No notifications yet. They'll show up here when films are drawn overnight, or the Disciple Sunday passage or an Ordinary sermon is up.",
          )}
        </p>
      )}
      {items?.map((item) => (
        <button
          key={item.id}
          onClick={() => open(item)}
          className={`flex gap-3 rounded-xl border p-3 text-left shadow-sm transition-colors hover:border-[var(--clay)] ${
            item.readAt
              ? "border-[var(--line)] bg-[var(--paper-raised)] opacity-70"
              : "border-[var(--clay)] bg-[var(--paper-raised)]"
          }`}
        >
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.readAt ? "bg-transparent" : "bg-red-600"}`} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-[var(--ink)]">{item.title}</span>
            <span className="mt-0.5 block whitespace-pre-line text-sm leading-snug text-[var(--ink-soft)]">{item.body}</span>
            <span className="mt-1 block text-xs text-[var(--ink-soft)] opacity-70">{when(item.createdAt, uiLang)}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
