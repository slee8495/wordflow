// Sunday step of the Mac film loop (scripts/film/nightly.sh runs it first on Saturdays and Sundays,
// and once more at the end of a Sunday run). Reads 디사이플교회's 주일설교 board, and once the
// coming Sunday's row is up, has the web app write the Today-style content for it
// (/api/church/disciple/prepare). The film itself is then made by scripts/film/nightly.ts, which
// puts this week's passages ahead of everything else.
//
// No Claude here. Exit 0 = this Sunday is ready (now or already), 3 = the board doesn't have it yet.
// Usage: npx tsx --env-file=.env.local scripts/church/disciple.ts [--date YYYY-MM-DD]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { churchWeeks } from "@/db/schema";
import { dateStringInTimezone } from "@/lib/date";
import { DISCIPLE_BOARD_URL, parseSermonBoard, upcomingSunday } from "@/lib/disciple";

const APP_URL = process.env.WORDFLOW_URL ?? "https://wordflow.sl-studio.dev";
// The church site's firewall answers 406 to clients that don't look like a browser.
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15 Wordflow/1.0";

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(5, 16), "disciple", ...a);

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// Plain fetch first; if the church's firewall turns it away, a real (headless) Chrome reads the
// page instead (2026-12-21 user: "루프가 크롬으로 접속해도 문제 생겨? 암튼 해봐"). That Chrome has its
// own throwaway profile and quits by itself after printing the page — nothing is left running
// (CONTROL_TOWER.md 5).
async function readBoard(): Promise<string> {
  const res = await fetch(DISCIPLE_BOARD_URL, { headers: { "User-Agent": UA, "Accept-Language": "ko,en;q=0.8" } }).catch(
    () => null,
  );
  if (res?.ok) {
    const html = await res.text();
    if (parseSermonBoard(html).length) return html;
  }
  log(`plain fetch ${res?.status ?? "failed"} — reading with headless Chrome`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "wordflow-chrome-"));
  try {
    const out = spawnSync(
      CHROME,
      ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, "--dump-dom", DISCIPLE_BOARD_URL],
      { encoding: "utf8", timeout: 90_000, maxBuffer: 20 * 1024 * 1024 },
    );
    if (out.status !== 0 || !out.stdout) throw new Error(`chrome ${out.status}: ${out.stderr?.slice(0, 200)}`);
    return out.stdout;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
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

  const rows = parseSermonBoard(await readBoard());
  if (!rows.length) throw new Error("board parsed to nothing — page layout changed?");
  const row = rows.find((r) => r.date === sunday);
  if (!row) {
    log(`not yet: ${sunday} (newest on board: ${rows[0].date} ${rows[0].passage})`);
    if (dateStringInTimezone("America/Los_Angeles") === sunday) {
      await tellMissing(`주일설교 게시판에 ${sunday} 설교가 아직 안 올라왔어요.`);
    }
    process.exit(3);
  }

  log(`found ${sunday} ${row.title} · ${row.passage}`);
  const prep = await fetch(`${APP_URL}/api/church/disciple/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.CRON_SECRET}` },
    body: JSON.stringify({ row, sourceUrl: `${DISCIPLE_BOARD_URL}&wr_id=${row.wrId}` }),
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
