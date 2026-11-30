import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { curriculumItems, films, profiles, readings, users } from "@/db/schema";
import { profileDateString } from "@/lib/date";
import { getReadingProgress, getTouchedChapters } from "@/lib/progress";
import { GLOSSARY } from "./glossary";

// A status report for Brownie (the SL Studio assistant app), so it can answer "지금 통독
// 어디야?" / "오늘 말씀 어디야?" without the owner opening this app.
//
// Read-only and deliberately shallow: it reports what is already stored and never generates a
// reading. Generation is slow, costs a model call, and — more importantly — would mean an
// assistant's question silently *advanced* someone's reading. Asking where you are should not
// move you.
//
// Authenticated by a shared token rather than a session, because the caller is another server
// with no browser and no cookie. Same shape as CRON_SECRET, which this app already does.

export const dynamic = "force-dynamic";

function unauthorized() {
  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
}

export async function GET(req: NextRequest) {
  const expected = process.env.BROWNIE_TOKEN;
  if (!expected) return NextResponse.json({ error: "not configured" }, { status: 503 });

  const offered = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!offered || offered !== expected) return unauthorized();

  // The owner's profile — the same single-operator assumption adminAuth.ts already makes.
  const [profile] = await db
    .select()
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId))
    .where(eq(users.email, process.env.ADMIN_EMAIL ?? ""))
    .limit(1)
    .then((rows) => rows.map((r) => r.profiles));

  if (!profile) return NextResponse.json({ error: "no profile" }, { status: 404 });

  const today = profileDateString(profile);

  // season IS NULL for the same reason the cursor math excludes them (see schema.ts): season
  // readings do not advance the plan.
  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(curriculumItems)
    .where(isNull(curriculumItems.season));
  const planLength = Number(count) || 0;

  const [todays] = await db
    .select({
      readingId: readings.id,
      theme: readings.theme,
      passageRef: curriculumItems.passageRef,
      book: curriculumItems.book,
      itemId: readings.curriculumItemId,
    })
    .from(readings)
    .innerJoin(curriculumItems, eq(curriculumItems.id, readings.curriculumItemId))
    .where(and(eq(readings.profileId, profile.id), eq(readings.forDate, today), eq(readings.revealed, true)))
    .orderBy(desc(readings.createdAt))
    .limit(1);

  // On a day it has not been opened yet, the Today tab keeps showing the last revealed reading
  // until "read next" is tapped (getTodayReadings) — so that is the reading that is "up". The
  // cursor is NOT: it already sits past that reading *and* past the hidden prefetch buffer
  // (ensurePrefetchedNext advances it), so peeking it said 신명기 6장 while the app showed 4장
  // (owner, 2026-11-16: "오늘 신명기 4장 읽을 차례인데 브라우니는 6장이래").
  const [shown] = todays
    ? []
    : await db
        .select({
          readingId: readings.id,
          theme: readings.theme,
          passageRef: curriculumItems.passageRef,
          book: curriculumItems.book,
          itemId: readings.curriculumItemId,
          forDate: readings.forDate,
        })
        .from(readings)
        .innerJoin(curriculumItems, eq(curriculumItems.id, readings.curriculumItemId))
        .where(and(eq(readings.profileId, profile.id), eq(readings.revealed, true)))
        .orderBy(desc(readings.createdAt))
        .limit(1);

  // Only for a profile that has never revealed anything: peek the cursor rather than generate.
  const [next] = todays || shown
    ? []
    : await db
        .select({ passageRef: curriculumItems.passageRef, book: curriculumItems.book, theme: curriculumItems.theme })
        .from(curriculumItems)
        .where(
          and(
            eq(curriculumItems.orderIndex, planLength ? profile.cursorPosition % planLength : 0),
            isNull(curriculumItems.season),
          ),
        )
        .limit(1);

  // The day a reading was last actually opened. NOT profile.lastReadDate: that column is only
  // written by buildReading(), i.e. when the hidden prefetch buffer is *generated* — revealing
  // it ("read next") never touches it. So it lagged behind: the owner read 신명기 23장 on 11-27
  // and Brownie still said "성경은 11월 25일 이후 쉬고 있어요" (owner, 2026-11-27).
  const lastOpenedDate = todays ? today : (shown?.forDate ?? profile.lastReadDate);

  // Whether the reading that is up can be watched as a film (영상으로 보기, scripts/film/). The
  // app records no difference between watching and reading — both end in the same "read next" —
  // so this only says the video exists, not that it was watched.
  const upItemId = todays?.itemId ?? shown?.itemId ?? null;
  const [film] = upItemId
    ? await db
        .select({ durationSec: films.durationSec })
        .from(films)
        .where(and(eq(films.curriculumItemId, upItemId), eq(films.status, "ready")))
        .limit(1)
    : [];

  // The same numbers the progress dashboard shows — computed by the app's own function rather
  // than a second copy of the maths here. The per-book breakdown (66 rows) is dropped: an
  // assistant reads answers out loud, and a list that long is not an answer.
  const progress = await getReadingProgress(profile, "cycle");

  // The dashboard's chaptersTouched counts the reading that is up on screen. Nothing records that
  // it was read — revealing it only means "read next" was tapped to show it — so for Brownie it is
  // the one still ahead, not one behind. Without this the last reading of a book made Brownie say
  // the book was finished while it was still on screen (owner, 2026-11-30, 신명기 33–34).
  const upReading = todays ?? shown ?? null;
  const currentBookChaptersBeforeUp = progress.currentBook
    ? ((
        await getTouchedChapters(profile.id, profile.currentCycleStartedAt ?? undefined, upReading?.readingId)
      ).get(progress.currentBook)?.size ?? 0)
    : null;

  return NextResponse.json({
    profile: profile.name,
    today,
    lastReadDate: lastOpenedDate,
    readToday: Boolean(todays),
    // The reading that is up — on screen now. Shown, not confirmed read (see glossary).
    reading: upReading
      ? { theme: upReading.theme, passageRef: upReading.passageRef, book: upReading.book, itemId: upReading.itemId, forDate: "forDate" in upReading ? upReading.forDate : today, state: "up" }
      : next
        ? { ...next, state: "not started" }
        : null,
    film: film ? { ready: true, minutes: film.durationSec ? Math.round(film.durationSec / 60) : null } : { ready: false },
    progress: {
      position: profile.cursorPosition,
      planLength,
      percent: planLength ? Math.round((profile.cursorPosition / planLength) * 100) : null,
      remaining: Math.max(0, planLength - profile.cursorPosition),
      cycleCount: profile.cycleCount,
      // null when nothing has been read in the trailing two weeks — there is no pace to
      // project from. That is a real answer ("you have stopped"), not a missing one, so it is
      // reported rather than hidden.
      projectedCompletionDate: progress.projectedCompletionDate,
      currentBook: progress.currentBook,
      currentBookChaptersTouched: progress.currentBookChaptersTouched,
      currentBookChaptersBeforeUp,
      currentBookTotalChapters: progress.currentBookTotalChapters,
      booksTouchedCount: progress.booksTouchedCount,
      booksTotal: 66,
      readingsThisCycle: progress.activityCount,
      cycleStartedAt: progress.cycleStartedAt,
    },
    // Sent every time rather than kept on Brownie's side, so this app's own words travel with
    // its own numbers — see glossary.ts.
    glossary: GLOSSARY,
  });
}
