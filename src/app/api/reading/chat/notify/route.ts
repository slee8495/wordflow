import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { curriculumItems, readings } from "@/db/schema";
import { notify, operatorProfileId } from "@/lib/notify";
import { formatPassageRefKorean } from "@/lib/passageRef";
import { parseReadingChatId, readChat, syncChat } from "@/lib/readingChat";

/*
  맥의 컨트롤 타워(remote.py)가 말씀 채팅의 답을 끝냈을 때 부른다(2026-12-29 사용자: "wordflow 로 알람 오려면?").
  타워의 답을 대화에 옮기고, 운영자의 종(알림함)에 넣고 웹 푸시·아이폰 앱 푸시를 보낸다.
  ok:true 면 맥은 타워 앱으로는 푸시를 안 보낸다. 인증은 이 앱의 다른 맥 루프처럼 CRON_SECRET.
*/
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const readingId = parseReadingChatId(id);
  const profileId = await operatorProfileId();
  if (readingId === null || profileId === null) return NextResponse.json({ error: "bad id" }, { status: 400 });

  const [row] = await db
    .select({ theme: readings.theme, passageRef: curriculumItems.passageRef })
    .from(readings)
    .leftJoin(curriculumItems, eq(curriculumItems.id, readings.curriculumItemId))
    .where(and(eq(readings.id, readingId), eq(readings.profileId, profileId)))
    .limit(1);
  if (!row) return NextResponse.json({ error: "no such reading" }, { status: 404 });

  // 답을 대화에 옮겨 둔다. 타워 기록이 아직 안 올라왔으면 화면이 열릴 때 다시 가져온다.
  const chat = await readChat(id).catch(() => null);
  const synced = chat ? await syncChat(chat).catch(() => chat) : null;
  const last = synced?.messages.filter((m) => m.role === "claude").at(-1)?.text ?? "";
  const reply = (text || last).replace(/\n*\[\[(DONE|NEED_YOU)\]\]\s*$/, "").trim();

  const where = row.passageRef ? formatPassageRefKorean(row.passageRef) : row.theme;
  await notify([profileId], {
    kind: "chat",
    title: `💬 ${where} · Claude 답`,
    body: reply.slice(0, 300) || "말씀 대화에 답이 왔어요.",
    url: `/?chat=${encodeURIComponent(id)}#reading-chat`,
  });
  return NextResponse.json({ ok: true });
}
