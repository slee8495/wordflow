"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { INBOX_CHANGED, isNativeApp, postToNative, setAppBadge } from "@/lib/appBadge";
import { useUser } from "./UserProvider";

declare global {
  interface Window {
    __wordflowApnsToken?: { token: string; env: string };
  }
}

// 🔔 in the header with the unread count; the same count goes on the app icon. Also the page side
// of the iPhone app's push registration: the app hands its APNs token to the page (as
// window.__wordflowApnsToken + a "wordflow-apns-token" event), and it is saved here for whoever is
// signed in.
export function NotificationBell() {
  const { status } = useUser();
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  const ready = status === "ready";

  const refresh = useCallback(() => {
    fetch("/api/notifications/inbox")
      .then((res) => (res.ok ? res.json() : null))
      .then((d: { unread: number } | null) => {
        if (!d) return;
        setUnread(d.unread);
        setAppBadge(d.unread);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!ready) return;
    refresh();
    const onVisible = () => document.visibilityState === "visible" && refresh();
    const onChanged = (e: Event) => setUnread((e as CustomEvent<number>).detail);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(INBOX_CHANGED, onChanged);
    const timer = setInterval(refresh, 120_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(INBOX_CHANGED, onChanged);
      clearInterval(timer);
    };
  }, [ready, pathname, refresh]);

  // iPhone app push registration.
  useEffect(() => {
    if (!ready || !isNativeApp()) return;
    const save = (t?: { token: string; env: string }) => {
      if (!t?.token) return;
      fetch("/api/notifications/apns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(t),
      }).catch(() => {});
    };
    save(window.__wordflowApnsToken);
    const onToken = () => save(window.__wordflowApnsToken);
    window.addEventListener("wordflow-apns-token", onToken);
    postToNative({ type: "push-ready" }); // asks the app for permission/token once someone is signed in
    return () => window.removeEventListener("wordflow-apns-token", onToken);
  }, [ready]);

  if (!ready) return null;
  return (
    <Link
      href="/notifications"
      aria-label={unread ? `알림 ${unread}개` : "알림"}
      className="relative rounded-full p-2 text-lg text-[var(--ink-soft)] transition-colors hover:bg-[var(--clay-tint)] hover:text-[var(--ink)]"
    >
      🔔
      {unread > 0 && (
        <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
