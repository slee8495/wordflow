import { sign } from "node:crypto";
import http2 from "node:http2";

// Apple push for the iPhone app (ios/). The app is a WKWebView shell, and a web view has no Push
// API — so the bell's pushes and the number on the app icon reach the phone through APNs.
//
// Needs APNS_KEY (the .p8 file's text; "\n" escapes are fine), APNS_KEY_ID. APNS_TEAM_ID and
// APNS_TOPIC default to this app's team and bundle id. Without a key every send is a no-op, so the
// in-app bell and web push keep working on their own.

const TEAM_ID = process.env.APNS_TEAM_ID ?? "DX4YLNP9RK";
const TOPIC = process.env.APNS_TOPIC ?? "com.slstudio.wordflow";

let cached: { jwt: string; at: number } | null = null;

export function apnsConfigured(): boolean {
  return !!process.env.APNS_KEY && !!process.env.APNS_KEY_ID;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

// Provider token: ES256 JWT, valid up to an hour; Apple rejects refreshing more than every 20 min.
function providerToken(): string {
  const now = Math.floor(Date.now() / 1000);
  if (cached && now - cached.at < 45 * 60) return cached.jwt;
  const key = process.env.APNS_KEY!.replace(/\\n/g, "\n");
  const head = b64url(JSON.stringify({ alg: "ES256", kid: process.env.APNS_KEY_ID }));
  const claims = b64url(JSON.stringify({ iss: TEAM_ID, iat: now }));
  const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  cached = { jwt: `${head}.${claims}.${b64url(sig)}`, at: now };
  return cached.jwt;
}

export type ApnsMessage = { title?: string; body?: string; badge: number; url?: string };
export type ApnsResult = { token: string; status: number; reason?: string };

function sendOne(
  session: http2.ClientHttp2Session,
  token: string,
  payload: string,
  alert: boolean,
): Promise<ApnsResult> {
  return new Promise((resolve) => {
    const req = session.request({
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization: `bearer ${providerToken()}`,
      "apns-topic": TOPIC,
      "apns-push-type": "alert",
      "apns-priority": alert ? "10" : "5",
      "content-type": "application/json",
    });
    let status = 0;
    let data = "";
    req.on("response", (h) => (status = Number(h[":status"])));
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      let reason: string | undefined;
      try {
        reason = data ? (JSON.parse(data).reason as string) : undefined;
      } catch {}
      resolve({ token, status, reason });
    });
    req.on("error", (e) => resolve({ token, status: 0, reason: String(e) }));
    req.setTimeout(10_000, () => {
      req.close();
      resolve({ token, status: 0, reason: "timeout" });
    });
    req.end(payload);
  });
}

// A message without title/body only updates the number on the icon (after reading in the app).
export async function sendApns(
  devices: { token: string; env: string }[],
  msg: ApnsMessage,
): Promise<ApnsResult[]> {
  if (!apnsConfigured() || devices.length === 0) return [];
  const alert = !!(msg.title || msg.body);
  const payload = JSON.stringify({
    aps: alert
      ? { alert: { title: msg.title, body: msg.body }, badge: msg.badge, sound: "default" }
      : { badge: msg.badge },
    ...(msg.url ? { url: msg.url } : {}),
  });
  const results: ApnsResult[] = [];
  for (const env of ["production", "sandbox"]) {
    const group = devices.filter((d) => (d.env === "sandbox" ? "sandbox" : "production") === env);
    if (!group.length) continue;
    const host = env === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
    const session = http2.connect(host);
    session.on("error", () => {});
    try {
      results.push(...(await Promise.all(group.map((d) => sendOne(session, d.token, payload, alert)))));
    } finally {
      session.close();
    }
  }
  return results;
}

/** The device token is gone for good (app deleted, wrong environment) — drop it. */
export function apnsTokenDead(r: ApnsResult): boolean {
  return r.status === 410 || (r.status === 400 && (r.reason === "BadDeviceToken" || r.reason === "DeviceTokenNotForTopic"));
}
