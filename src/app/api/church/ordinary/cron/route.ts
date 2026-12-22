import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { get, put } from "@vercel/blob";
import { db } from "@/db";
import { churchWeeks, ordinaryMedia } from "@/db/schema";
import { prepareChurchWeek } from "@/lib/church";
import { dateStringInTimezone, shiftDateString } from "@/lib/date";
import { parseOrdinarySermonTitle, sundayOf } from "@/lib/disciple";
import { churchAudienceProfileIds, notify } from "@/lib/notify";
import { newestOrdinary, youtubeUrl, type OrdinaryKind, type OrdinaryVideo } from "@/lib/ordinary";

// Writing the sermon passage's 배경·적용 takes a minute or two.
export const maxDuration = 300;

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

// Makes sure the Ordinary church_weeks row is this sermon's passage. False if it had to be made and
// failed, so the next hourly ping tries again; true when the title has no passage to make.
async function prepareOrdinaryPassage(v: OrdinaryVideo): Promise<boolean> {
  const parsed = parseOrdinarySermonTitle(v.title);
  if (!parsed) return true;
  const sunday = sundayOf(v.publishedAt);
  const [have] = await db.select().from(churchWeeks).where(eq(churchWeeks.church, "ordinary")).limit(1);
  if (have?.sundayDate === sunday && have.passageLabel === parsed.passage) return true;
  if (have && have.sundayDate > sunday) return true; // never go backwards
  await prepareChurchWeek(
    "ordinary",
    { date: sunday, title: "Ordinary Sunday Sermon", passage: parsed.passage, preacher: parsed.preacher, refs: parsed.refs },
    youtubeUrl(v.videoId),
  );
  return true;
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
  let passageReady = true;
  for (const kind of ["sermon", "worship"] as OrdinaryKind[]) {
    const v = await newestOrdinary(kind).catch(() => null);
    if (!v) continue;
    if (kind === "sermon") {
      sermonThisWeek = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(v.publishedAt)) >= week;
      // 2026-12-21 user: "월요일에 Ordinary 에서 올라오는 설교 본문도 한어 예배처럼 똑같이" — the passage in
      // the video's title gets the same 본문·배경·적용 now, and its film in the next 02:00 Mac run.
      passageReady = await prepareOrdinaryPassage(v).catch(() => false);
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
      body: kind === "sermon" ? `${v.title}\n본문·배경·적용은 지금, 본문 영상은 내일 새벽에 준비돼요.` : v.title,
      url: "/church#ordinary",
    }).catch(() => {});
  }

  if (sermonThisWeek && passageReady) {
    await put(GATE, JSON.stringify({ week }), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
    }).catch(() => {});
  }
  return NextResponse.json({ status: "ok", week, changed, sermonThisWeek });
}
