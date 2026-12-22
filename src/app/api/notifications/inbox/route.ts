import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { appNotifications } from "@/db/schema";
import { authErrorResponse, requireProfile } from "@/lib/authProfile";
import { syncBadge, unreadCount } from "@/lib/notify";

// The bell: GET lists the latest notices and the unread count; POST {id} or {all: true} marks them
// read and refreshes the number on the person's iPhone app icon.
export async function GET() {
  try {
    const profile = await requireProfile();
    const items = await db
      .select({
        id: appNotifications.id,
        kind: appNotifications.kind,
        title: appNotifications.title,
        body: appNotifications.body,
        url: appNotifications.url,
        readAt: appNotifications.readAt,
        createdAt: appNotifications.createdAt,
      })
      .from(appNotifications)
      .where(eq(appNotifications.profileId, profile.id))
      .orderBy(desc(appNotifications.createdAt))
      .limit(50);
    return NextResponse.json({ items, unread: items.filter((i) => !i.readAt).length });
  } catch (err) {
    const authResponse = authErrorResponse(err);
    if (authResponse) return authResponse;
    return NextResponse.json({ error: "failed to load notifications" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const id = typeof body?.id === "number" ? body.id : null;
  const all = body?.all === true;
  if (!id && !all) return NextResponse.json({ error: "id or all is required" }, { status: 400 });
  try {
    const profile = await requireProfile();
    await db
      .update(appNotifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(appNotifications.profileId, profile.id),
          isNull(appNotifications.readAt),
          ...(id ? [eq(appNotifications.id, id)] : []),
        ),
      );
    const unread = await syncBadge(profile.id).catch(() => unreadCount(profile.id));
    return NextResponse.json({ unread });
  } catch (err) {
    const authResponse = authErrorResponse(err);
    if (authResponse) return authResponse;
    return NextResponse.json({ error: "failed to update notifications" }, { status: 500 });
  }
}
