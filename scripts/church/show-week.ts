// Prints the newest church_weeks row. --quiet-notice marks it as already announced (no bell/push).
// Run: npx tsx --env-file=.env.local scripts/church/show-week.ts [--quiet-notice]
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { churchWeeks } from "@/db/schema";

async function main() {
  const [w] = await db.select().from(churchWeeks).orderBy(desc(churchWeeks.sundayDate)).limit(1);
  if (!w) return console.log("no weeks");
  if (process.argv.includes("--quiet-notice") && !w.notifiedAt) {
    await db.update(churchWeeks).set({ notifiedAt: new Date() }).where(eq(churchWeeks.id, w.id));
  }
  console.log(w.sundayDate, w.sermonTitle, w.passageLabel, w.preacher);
  for (const p of w.passages) {
    console.log(`\n== ${p.passageRef} (item ${p.curriculumItemId}) — ${p.content.theme}`);
    console.log("[본문]", p.content.passageTextKoStory);
    console.log("[배경]", p.content.historicalContext);
    console.log("[적용]", p.content.personalMessage);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
