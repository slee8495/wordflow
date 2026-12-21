import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { apnsDevices } from "@/db/schema";
import { authErrorResponse, requireProfile } from "@/lib/authProfile";

// The iPhone app hands its APNs device token to the page (ios/Wordflow/PushBridge.swift), and the
// page saves it here under whoever is signed in.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const token = typeof body?.token === "string" && /^[0-9a-f]{32,200}$/i.test(body.token) ? body.token : null;
  const env = body?.env === "sandbox" ? "sandbox" : "production";
  if (!token) return NextResponse.json({ error: "a device token is required" }, { status: 400 });
  try {
    const profile = await requireProfile();
    await db
      .insert(apnsDevices)
      .values({ profileId: profile.id, token, env })
      .onConflictDoUpdate({ target: apnsDevices.token, set: { profileId: profile.id, env } });
    return NextResponse.json({ status: "ok" });
  } catch (err) {
    const authResponse = authErrorResponse(err);
    if (authResponse) return authResponse;
    return NextResponse.json({ error: "failed to save device" }, { status: 500 });
  }
}
