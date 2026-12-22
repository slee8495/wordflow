import { NextResponse } from "next/server";
import { db } from "@/db";
import { churchWeeks, ordinaryMedia } from "@/db/schema";
import { authErrorResponse, requireEntitledProfile } from "@/lib/authProfile";
import { isChurchMember } from "@/lib/notify";
import { youtubeUrl } from "@/lib/ordinary";

// The 교회 tab: this (or the coming) Sunday's 디사이플교회 passage with its 배경·적용, plus the newest
// Ordinary sermon and worship video. Films come from /api/film?item=<curriculumItemId> as on Today.
export async function GET() {
  try {
    const profile = await requireEntitledProfile();
    if (!profile.userId || !(await isChurchMember(profile.userId))) {
      return NextResponse.json({ error: "not available" }, { status: 403 });
    }
    const weeks = await db.select().from(churchWeeks);
    const media = await db.select().from(ordinaryMedia);
    const shape = (w: (typeof weeks)[number] | undefined) =>
      w
        ? {
            sundayDate: w.sundayDate,
            sermonTitle: w.sermonTitle,
            preacher: w.preacher,
            passageLabel: w.passageLabel,
            sourceUrl: w.sourceUrl,
            passages: w.passages,
          }
        : null;
    const pick = (kind: string) => {
      const m = media.find((x) => x.kind === kind);
      return m
        ? { videoId: m.videoId, title: m.title, url: youtubeUrl(m.videoId), publishedAt: m.publishedAt?.toISOString() ?? null }
        : null;
    };
    return NextResponse.json({
      week: shape(weeks.find((w) => w.church === "disciple")),
      ordinary: {
        sermon: pick("sermon"),
        worship: pick("worship"),
        // The Ordinary sermon's passage, made the same way as the 한어 예배 one.
        week: shape(weeks.find((w) => w.church === "ordinary")),
      },
    });
  } catch (err) {
    const authResponse = authErrorResponse(err);
    if (authResponse) return authResponse;
    return NextResponse.json({ error: "failed to load" }, { status: 500 });
  }
}
