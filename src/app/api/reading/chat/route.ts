import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull, like } from "drizzle-orm";
import { db } from "@/db";
import { appNotifications, curriculumItems, readings } from "@/db/schema";
import { AdminOnlyError, requireAdmin } from "@/lib/adminAuth";
import { authErrorResponse, requireProfile } from "@/lib/authProfile";
import { syncBadge } from "@/lib/notify";
import { parseReadingChatId, publicChat, readChat, readingSubject, sendChat, syncChat } from "@/lib/readingChat";

// 오늘의 말씀 아래 채팅(id "reading-<readings.id>"). 이 대화는 맥의 Claude 구독을 깨우므로
// 운영자 본인(ADMIN_EMAIL)만 쓴다 — 가족 플랜 사용자에게는 403 이라 화면이 채팅창을 숨긴다.
export const dynamic = "force-dynamic";

// 운영자 확인 + 그 말씀이 운영자 자기 프로필의 것인지까지 본다.
async function ownReading(id: string) {
  await requireAdmin();
  const profile = await requireProfile();
  const readingId = parseReadingChatId(id);
  if (readingId === null) return null;
  return readingOf(profile.id, readingId);
}

async function readingOf(profileId: number, readingId: number) {
  const [row] = await db
    .select({
      forDate: readings.forDate,
      theme: readings.theme,
      storySummary: readings.storySummary,
      historicalContext: readings.historicalContext,
      personalMessage: readings.personalMessage,
      passageRef: curriculumItems.passageRef,
    })
    .from(readings)
    .leftJoin(curriculumItems, eq(curriculumItems.id, readings.curriculumItemId))
    .where(and(eq(readings.id, readingId), eq(readings.profileId, profileId)))
    .limit(1);
  return row ?? null;
}

function errorResponse(err: unknown) {
  if (err instanceof AdminOnlyError) return NextResponse.json({ error: "owner_only" }, { status: 403 });
  return authErrorResponse(err);
}

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  try {
    if (!(await ownReading(id))) return NextResponse.json({ error: "no such reading" }, { status: 404 });
  } catch (err) {
    const res = errorResponse(err);
    if (res) return res;
    throw err;
  }
  const chat = await readChat(id);
  if (!chat) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const synced = await syncChat(chat);
  await markChatNoticesRead(id).catch(() => {});
  return NextResponse.json(publicChat(synced));
}

// 채팅창을 보고 있으면 그 대화의 답 알림은 읽은 것 — 종의 숫자와 아이콘 숫자를 내린다.
async function markChatNoticesRead(id: string) {
  const profile = await requireProfile();
  const done = await db
    .update(appNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(appNotifications.profileId, profile.id),
        eq(appNotifications.kind, "chat"),
        isNull(appNotifications.readAt),
        like(appNotifications.url, `/?chat=${encodeURIComponent(id)}#%`),
      ),
    )
    .returning({ id: appNotifications.id });
  if (done.length) await syncBadge(profile.id);
}

export async function POST(req: NextRequest) {
  const { id, text } = await req.json().catch(() => ({}));
  if (typeof id !== "string") return NextResponse.json({ error: "bad id" }, { status: 400 });
  const input = typeof text === "string" ? text.trim().slice(0, 4000) : "";
  if (!input) return NextResponse.json({ error: "empty" }, { status: 400 });
  let reading;
  try {
    reading = await ownReading(id);
  } catch (err) {
    const res = errorResponse(err);
    if (res) return res;
    throw err;
  }
  if (!reading) return NextResponse.json({ error: "no such reading" }, { status: 404 });
  const chat = await readChat(id);
  if (!chat) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  try {
    return NextResponse.json(publicChat(await sendChat(chat, readingSubject(chat, reading), input)));
  } catch (e) {
    console.error("[chat] send", e);
    return NextResponse.json({ error: "맥에 못 보냈어요. 잠시 뒤 다시 보내 주세요." }, { status: 502 });
  }
}
