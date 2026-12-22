import { NextRequest, NextResponse } from "next/server";
import { prepareChurchWeek } from "@/lib/church";

export const maxDuration = 300;

// Called by the Mac's Sunday-morning step (scripts/church/disciple.ts) with the board row it read.
// Content is written here rather than on the Mac because this is where the Today tab's generator
// (AI Gateway) runs — so the Sunday passage reads exactly like a Today reading.
export async function POST(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const row = body?.row;
  if (
    !row ||
    typeof row.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
    typeof row.title !== "string" ||
    typeof row.passage !== "string"
  ) {
    return NextResponse.json({ error: "row {date,title,passage} is required" }, { status: 400 });
  }
  try {
    const week = await prepareChurchWeek(
      "disciple",
      {
        date: row.date,
        title: row.title,
        passage: row.passage,
        preacher: typeof row.preacher === "string" ? row.preacher : null,
      },
      typeof body.sourceUrl === "string" ? body.sourceUrl : null,
    );
    return NextResponse.json({
      week: {
        id: week.id,
        sundayDate: week.sundayDate,
        passages: week.passages.map((p) => ({ curriculumItemId: p.curriculumItemId, passageRef: p.passageRef })),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "failed to prepare", detail: message }, { status: 500 });
  }
}
