import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { get, put } from "@vercel/blob";
import { db } from "@/db";
import { ordinaryMedia } from "@/db/schema";
import { dateStringInTimezone, shiftDateString } from "@/lib/date";
import { churchAudienceProfileIds, notify } from "@/lib/notify";
import { newestOrdinary, type OrdinaryKind } from "@/lib/ordinary";

export const maxDuration = 60;

// Pinged every 15 minutes with the morning-reminder cron (.github/workflows/morning-reminder-cron.yml).
// 2026-12-21 user: "일요일 저녁부터 돌다가 링크 찾아서 우리 앱에 넣으면 그다음 일요일에 다시 찾을 때까지
// 쉬면 되". So: from Sunday 14:00 Pacific, look once an hour for this week's Ordinary sermon (and
// the newest worship video alongside it); once this week's sermon is in, rest until next Sunday.
// The "found it for this week" mark lives in Blob, so resting pings never wake the database.

const TZ = "America/Los_Angeles";
const GATE = "church/ordinary-gate.json";

function pacificNow() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const v = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { weekday: v("weekday"), hour: Number(v("hour")), minute: Number(v("minute")) };
}

/** The Sunday this week's sermon belongs to (Pacific) — today if Sunday, else the last one. */
function thisSunday(): string {
  const today = dateStringInTimezone(TZ);
  const [y, m, d] = today.split("-").map(Number);
  return shiftDateString(today, -new Date(Date.UTC(y, m - 1, d)).getUTCDay());
}

async function readGate(): Promise<{ week: string } | null> {
  try {
    const res = await get(GATE, { access: "private" });
    if (!res || res.statusCode !== 200) return null;
    return JSON.parse(await new Response(res.stream).text());
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const force = req.nextUrl.searchParams.get("force") === "1";
  const week = thisSunday();
  if (!force) {
    const now = pacificNow();
    if (now.minute >= 15) return NextResponse.json({ status: "ok", skipped: "hourly" });
    if (now.weekday === "Sun" && now.hour < 14) return NextResponse.json({ status: "ok", skipped: "before sunday service" });
    if ((await readGate())?.week === week) return NextResponse.json({ status: "ok", skipped: "found this week" });
  }

  const changed: string[] = [];
  let sermonThisWeek = false;
  for (const kind of ["sermon", "worship"] as OrdinaryKind[]) {
    const v = await newestOrdinary(kind).catch(() => null);
    if (!v) continue;
    if (kind === "sermon") {
      sermonThisWeek = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(v.publishedAt)) >= week;
    }
    const [have] = await db.select().from(ordinaryMedia).where(eq(ordinaryMedia.kind, kind)).limit(1);
    if (have?.videoId === v.videoId) continue;
    if (have?.publishedAt && have.publishedAt.toISOString() > v.publishedAt) continue; // never go backwards
    const row = { kind, videoId: v.videoId, title: v.title, publishedAt: new Date(v.publishedAt), foundAt: new Date() };
    await db.insert(ordinaryMedia).values(row).onConflictDoUpdate({ target: ordinaryMedia.kind, set: row });
    changed.push(kind);
    await notify(await churchAudienceProfileIds(), {
      kind: "ordinary",
      title: kind === "sermon" ? "🎧 Ordinary 이번 주 설교가 올라왔어요" : "🎵 Ordinary 새 찬양이 올라왔어요",
      body: v.title,
      url: "/church#ordinary",
    }).catch(() => {});
  }

  if (sermonThisWeek) {
    await put(GATE, JSON.stringify({ week }), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
    }).catch(() => {});
  }
  return NextResponse.json({ status: "ok", week, changed, sermonThisWeek });
}
