import { and, count, eq, inArray, isNull, lt } from "drizzle-orm";
import { db } from "@/db";
import {
  apnsDevices,
  appNotifications,
  familyMemberships,
  profiles,
  pushSubscriptions,
  users,
} from "@/db/schema";
import { apnsTokenDead, sendApns } from "./apns";
import { getWebPush } from "./webPush";

// The bell (2026-12-21 user): every notice is a row in app_notifications (what the bell lists),
// plus a push to each of the person's devices — web push for the browser / home-screen app, APNs
// for the iPhone app — carrying the unread count as the number on the app icon. Used both by the
// web app's routes and by the Mac loops (scripts/film, scripts/church), which load .env.local.

export type Notice = { kind: "film" | "disciple" | "ordinary" | "chat"; title: string; body: string; url: string };

const KEEP_DAYS = 30;

/** The operator's own profile (ADMIN_EMAIL / FILM_PROFILE_EMAIL) — whose reading the films follow. */
export async function operatorProfileId(): Promise<number | null> {
  const email = process.env.FILM_PROFILE_EMAIL ?? process.env.ADMIN_EMAIL;
  if (!email) return null;
  const [row] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId))
    .where(eq(users.email, email))
    .limit(1);
  return row?.id ?? null;
}

/** The operator plus everyone on the operator's family plan — who sees the church tab. */
export async function churchAudienceUserIds(): Promise<string[]> {
  const email = process.env.ADMIN_EMAIL;
  if (!email) return [];
  const [admin] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (!admin) return [];
  const members = await db
    .select({ id: familyMemberships.memberUserId })
    .from(familyMemberships)
    .where(eq(familyMemberships.ownerUserId, admin.id));
  return [admin.id, ...members.map((m) => m.id)];
}

export async function churchAudienceProfileIds(): Promise<number[]> {
  const ids = await churchAudienceUserIds();
  if (!ids.length) return [];
  const rows = await db.select({ id: profiles.id }).from(profiles).where(inArray(profiles.userId, ids));
  return rows.map((r) => r.id);
}

export async function isChurchMember(userId: string): Promise<boolean> {
  return (await churchAudienceUserIds()).includes(userId);
}

export async function unreadCount(profileId: number): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(appNotifications)
    .where(and(eq(appNotifications.profileId, profileId), isNull(appNotifications.readAt)));
  return Number(row?.n ?? 0);
}

async function pushTo(profileId: number, msg: { title?: string; body?: string; url?: string; badge: number }) {
  if (msg.title) {
    const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.profileId, profileId));
    if (subs.length) {
      try {
        const webpush = getWebPush();
        await Promise.all(
          subs.map(async (sub) => {
            try {
              await webpush.sendNotification(
                { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                JSON.stringify({ title: msg.title, body: msg.body, url: msg.url, badge: msg.badge, tag: `wordflow-${Date.now()}` }),
              );
            } catch (err) {
              const statusCode = (err as { statusCode?: number })?.statusCode;
              if (statusCode === 404 || statusCode === 410) {
                await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
              }
            }
          }),
        );
      } catch {
        // VAPID not configured here — the bell row still exists.
      }
    }
  }
  const devices = await db.select().from(apnsDevices).where(eq(apnsDevices.profileId, profileId));
  const results = await sendApns(devices, msg).catch(() => []);
  const dead = results.filter(apnsTokenDead).map((r) => r.token);
  if (dead.length) await db.delete(apnsDevices).where(inArray(apnsDevices.token, dead));
}

/** Puts a notice in each profile's bell and pushes it to their devices. */
export async function notify(profileIds: number[], notice: Notice): Promise<void> {
  for (const profileId of [...new Set(profileIds)]) {
    await db.insert(appNotifications).values({ profileId, ...notice });
    await db
      .delete(appNotifications)
      .where(
        and(
          eq(appNotifications.profileId, profileId),
          lt(appNotifications.createdAt, new Date(Date.now() - KEEP_DAYS * 86400_000)),
        ),
      );
    const badge = await unreadCount(profileId);
    await pushTo(profileId, { title: notice.title, body: notice.body, url: notice.url, badge }).catch(() => {});
  }
}

/** After reading in the app: refresh the icon number on the person's other iPhones. */
export async function syncBadge(profileId: number): Promise<number> {
  const badge = await unreadCount(profileId);
  await pushTo(profileId, { badge }).catch(() => {});
  return badge;
}
