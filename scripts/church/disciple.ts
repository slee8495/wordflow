// Sunday step of the Mac film loop (scripts/film/nightly.sh runs it first on Saturdays and Sundays,
// and keeps retrying on a Sunday morning). Finds the coming Sunday's 디사이플교회 sermon passage and
// has the web app write the Today-style content for it (/api/church/disciple/prepare). The film
// itself is then made by scripts/film/nightly.ts, which puts church passages ahead of everything else.
//
// Where the passage comes from, in order:
//  1. 주일설교 board (m2_1) — a table with the passage as text, but it is often updated late
//     (2026-12-27: still showing 12-20 on Sunday morning).
//  2. 주보 board (m6_8) — posted Saturday noon as two images; the cover is read with macOS's own OCR
//     (scripts/church/ocr.swift — free, local, no model).
//
// No Claude here. Exit 0 = this Sunday is ready (now or already), 3 = not posted anywhere yet.
// Usage: npx tsx --env-file=.env.local scripts/church/disciple.ts [--date YYYY-MM-DD] [--final]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { churchWeeks } from "@/db/schema";
import { dateStringInTimezone } from "@/lib/date";
import { fetchChurchFile, fetchChurchPage } from "@/lib/churchFetch";
import {
  DISCIPLE_BOARD_URL,
  JUBO_BOARD_URL,
  findJuboPost,
  juboImages,
  parseOcrOutput,
  parseSermonBoard,
  sermonFromBulletin,
  upcomingSunday,
  type SermonRow,
} from "@/lib/disciple";

const APP_URL = process.env.WORDFLOW_URL ?? "https://wordflow.sl-studio.dev";
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(5, 16), "disciple", ...a);

async function fromSermonBoard(sunday: string): Promise<{ row: SermonRow; source: string } | null> {
  const rows = parseSermonBoard(await fetchChurchPage(DISCIPLE_BOARD_URL, (h) => parseSermonBoard(h).length > 0));
  const row = rows.find((r) => r.date === sunday);
  if (!row) {
    log(`주일설교 board: no ${sunday} yet (newest ${rows[0]?.date ?? "?"})`);
    return null;
  }
  return { row, source: `${DISCIPLE_BOARD_URL}&wr_id=${row.wrId}` };
}

async function fromJubo(sunday: string): Promise<{ row: SermonRow; source: string } | null> {
  const list = await fetchChurchPage(JUBO_BOARD_URL, (h) => /wr_id=\d+/.test(h));
  const wrId = findJuboPost(list, sunday);
  if (!wrId) {
    log(`주보 board: no ${sunday} yet`);
    return null;
  }
  const postUrl = `${JUBO_BOARD_URL}&wr_id=${wrId}`;
  const images = juboImages(await fetchChurchPage(postUrl, (h) => juboImages(h).length > 0));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wordflow-jubo-"));
  try {
    for (const [i, url] of images.entries()) {
      const file = path.join(dir, `${i}${path.extname(url)}`);
      fs.writeFileSync(file, await fetchChurchFile(url, postUrl));
      const ocr = spawnSync("swift", [path.join(__dirname, "ocr.swift"), file], { encoding: "utf8", timeout: 180_000 });
      if (ocr.status !== 0) throw new Error(`ocr ${ocr.status}: ${ocr.stderr?.slice(0, 200)}`);
      const sermon = sermonFromBulletin(parseOcrOutput(ocr.stdout));
      if (sermon) return { row: { wrId, date: sunday, ...sermon }, source: postUrl };
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  throw new Error(`주보 ${sunday} is up but no passage could be read off its ${images.length} image(s)`);
}

async function main() {
  const args = process.argv.slice(2);
  const sunday = args.includes("--date")
    ? args[args.indexOf("--date") + 1]
    : upcomingSunday(dateStringInTimezone("America/Los_Angeles"));

  const [have] = await db
    .select()
    .from(churchWeeks)
    .where(and(eq(churchWeeks.church, "disciple"), eq(churchWeeks.sundayDate, sunday)))
    .limit(1);
  if (have) {
    log(`have ${sunday} ${have.passageLabel}`);
    process.exit(0);
  }

  const found = (await fromSermonBoard(sunday).catch((e) => (log("주일설교 board failed:", String(e)), null))) ?? (await fromJubo(sunday));
  if (!found) {
    if (dateStringInTimezone("America/Los_Angeles") === sunday) {
      await tellMissing(`교회 홈페이지(주일설교·주보)에 ${sunday} 본문이 아직 안 올라왔어요.`);
    }
    process.exit(3);
  }

  const { row, source } = found;
  log(`found ${sunday} ${row.title} · ${row.passage}${row.preacher ? ` · ${row.preacher}` : ""}`);
  const prep = await fetch(`${APP_URL}/api/church/disciple/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.CRON_SECRET}` },
    body: JSON.stringify({ row, sourceUrl: source }),
  });
  const out = await prep.json().catch(() => null);
  if (!prep.ok) throw new Error(`prepare ${prep.status}: ${JSON.stringify(out).slice(0, 300)}`);
  log("prepared", JSON.stringify(out?.week?.passages));
  process.exit(0);
}

// --final (the last try of a Sunday run): if it's still not ready, say so in the bell, so a missing
// Sunday passage is never silent.
async function tellMissing(why: string) {
  if (!process.argv.includes("--final")) return;
  const { notify, churchAudienceProfileIds } = await import("@/lib/notify");
  await notify(await churchAudienceProfileIds(), {
    kind: "disciple",
    title: "⛪ 디사이플 주일 본문을 아직 못 가져왔어요",
    body: why,
    url: "/church",
  }).catch(() => {});
}

main().catch(async (e) => {
  const msg = e instanceof Error ? e.message : String(e);
  log("FAILED", msg);
  await tellMissing(`교회 사이트를 읽다가 막혔어요 (${msg.slice(0, 80)}).`);
  process.exit(1);
});
