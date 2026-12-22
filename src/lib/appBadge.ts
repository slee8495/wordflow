// The number on the app icon = unread notices in the bell. The home-screen web app sets it through
// the Badging API; the iPhone app (ios/) through its "wordflow" script message handler.

type NativeWindow = Window & {
  webkit?: { messageHandlers?: { wordflow?: { postMessage: (msg: unknown) => void } } };
};

export function isNativeApp(): boolean {
  return typeof window !== "undefined" && !!(window as NativeWindow).webkit?.messageHandlers?.wordflow;
}

export function postToNative(msg: Record<string, unknown>) {
  try {
    (window as NativeWindow).webkit?.messageHandlers?.wordflow?.postMessage(msg);
  } catch {
    // not in the app
  }
}

export function setAppBadge(count: number) {
  if (typeof window === "undefined") return;
  postToNative({ type: "badge", count });
  const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (count > 0) nav.setAppBadge?.(count)?.catch(() => {});
    else nav.clearAppBadge?.()?.catch(() => {});
  } catch {
    // Badging API missing
  }
}

export const INBOX_CHANGED = "wordflow-inbox-changed";
