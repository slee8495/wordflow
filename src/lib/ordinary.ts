// Ordinary (디사이플교회 EM) — the newest sermon and worship video. 2026-12-21 user: "Ordinary 설교랑
// 찬양 링크 뜨는대로 우리 앱에 띄우기 … 일주일동안 보관하고 계속 덮어쓰기".
//
// The two pages on ordinarydcc.org embed YouTube playlists (sermons: one per series; worship: one),
// so the newest video is read from those playlists through the YouTube Data API rather than scraped
// from the page. Re-reading the page each time picks up a new series' playlist on its own.

export const ORDINARY_PAGES = {
  sermon: "https://www.ordinarydcc.org/sermons",
  worship: "https://www.ordinarydcc.org/ordinary-worship",
} as const;

export type OrdinaryKind = keyof typeof ORDINARY_PAGES;
export type OrdinaryVideo = { kind: OrdinaryKind; videoId: string; title: string; publishedAt: string };

/** Playlist ids embedded in a page, plain or URL-encoded (Squarespace wraps some in embedly). */
export function playlistIdsIn(html: string): string[] {
  const ids = [...html.matchAll(/list(?:=|%3D)(PL[\w-]{10,})/g)].map((m) => m[1]);
  return [...new Set(ids)];
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
const decode = (s: string) =>
  s.replace(/&(?:#(\d+)|([a-z]+));/g, (m, dec: string | undefined, name: string | undefined) =>
    dec ? String.fromCodePoint(Number(dec)) : (ENTITIES[name ?? ""] ?? m),
  );

type PlaylistItem = {
  snippet?: { title?: string };
  contentDetails?: { videoId?: string; videoPublishedAt?: string };
};

// The channel's own uploads (@OrdinaryDCC). New sermons show up here first — Monday ~10:00 PT
// (2026-12) — while the site's playlists catch up days later or not at all.
const UPLOADS = "UU9Z0DGYAI8mr7GlmfCctR5g";
const TITLE: Record<OrdinaryKind, RegExp> = { sermon: /sermon/i, worship: /worship/i };

async function newestInPlaylist(
  playlistId: string,
  key: string,
  title?: RegExp,
): Promise<Omit<OrdinaryVideo, "kind"> | null> {
  const params = new URLSearchParams({ part: "snippet,contentDetails", maxResults: "50", playlistId, key });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${params}`);
  if (!res.ok) return null;
  const items = ((await res.json()).items ?? []) as PlaylistItem[];
  let best: Omit<OrdinaryVideo, "kind"> | null = null;
  for (const it of items) {
    const at = it.contentDetails?.videoPublishedAt; // missing on private / deleted videos
    const id = it.contentDetails?.videoId;
    if (!at || !id) continue;
    if (title && !title.test(it.snippet?.title ?? "")) continue;
    if (title === TITLE.worship && TITLE.sermon.test(it.snippet?.title ?? "")) continue;
    if (!best || at > best.publishedAt) best = { videoId: id, title: decode(it.snippet?.title ?? ""), publishedAt: at };
  }
  return best;
}

/** The newest video across the channel's uploads (by title) and every playlist the page embeds. */
export async function newestOrdinary(kind: OrdinaryKind): Promise<OrdinaryVideo | null> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error("YOUTUBE_API_KEY is not set");
  const sources: { id: string; title?: RegExp }[] = [{ id: UPLOADS, title: TITLE[kind] }];
  const page = await fetch(ORDINARY_PAGES[kind]).catch(() => null);
  if (page?.ok) sources.push(...playlistIdsIn(await page.text()).map((id) => ({ id })));
  let best: OrdinaryVideo | null = null;
  for (const s of sources) {
    const v = await newestInPlaylist(s.id, key, s.title).catch(() => null);
    if (v && (!best || v.publishedAt > best.publishedAt)) best = { kind, ...v };
  }
  return best;
}

export const youtubeUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;
