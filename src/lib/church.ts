import { and, eq, max } from "drizzle-orm";
import { db } from "@/db";
import { churchWeeks, curriculumItems, type ChurchPassage, type CurriculumItem } from "@/db/schema";
import { generateFreshContent } from "./generateReading";
import { testamentForBook } from "./bibleBooks";
import { DISCIPLE_ORDER_BASE, DISCIPLE_SEASON, koreanPassageToRefs, type SermonRow } from "./disciple";

// The curriculum_items row a Disciple passage lives under — outside the rotation (season set,
// orderIndex 200000+), reused if the church preaches the same passage again.
async function discipleItem(passageRef: string): Promise<CurriculumItem> {
  const [found] = await db
    .select()
    .from(curriculumItems)
    .where(and(eq(curriculumItems.season, DISCIPLE_SEASON), eq(curriculumItems.passageRef, passageRef)))
    .limit(1);
  if (found) return found;
  const [{ top }] = await db
    .select({ top: max(curriculumItems.orderIndex) })
    .from(curriculumItems)
    .where(eq(curriculumItems.season, DISCIPLE_SEASON));
  const book = passageRef.replace(/\s+\d.*$/, "");
  const canonical = book === "Psalm" ? "Psalms" : book;
  const [row] = await db
    .insert(curriculumItems)
    .values({
      orderIndex: Math.max(DISCIPLE_ORDER_BASE, (top ?? DISCIPLE_ORDER_BASE - 1) + 1),
      theme: "디사이플교회 주일 말씀",
      book: canonical,
      passageRef,
      testament: testamentForBook(canonical) ?? "new",
      season: DISCIPLE_SEASON,
    })
    .returning();
  return row;
}

/**
 * Turns one Sunday's board row into the Today-style content (Korean passage, 배경, 적용) — the same
 * generator the Today tab uses — and saves it. Idempotent per Sunday: a row whose passage didn't
 * change is returned as is.
 */
export async function prepareDiscipleWeek(row: SermonRow, sourceUrl: string | null) {
  const [existing] = await db.select().from(churchWeeks).where(eq(churchWeeks.sundayDate, row.date)).limit(1);
  if (existing && existing.passageLabel === row.passage) return existing;

  const refs = koreanPassageToRefs(row.passage);
  const passages: ChurchPassage[] = [];
  for (const ref of refs) {
    const item = await discipleItem(ref);
    const c = await generateFreshContent(item);
    passages.push({
      curriculumItemId: item.id,
      passageRef: ref,
      content: {
        theme: c.theme,
        themeEn: c.themeEn,
        historicalContext: c.historicalContext,
        historicalContextEn: c.historicalContextEn,
        personalMessage: c.personalMessage,
        personalMessageEn: c.personalMessageEn,
        passageTextKoVerses: c.passageTextKoVerses,
        passageTextKoStory: c.passageTextKoStory,
        passageTextEn: c.passageTextEn,
      },
    });
  }
  const values = {
    sundayDate: row.date,
    sermonTitle: row.title,
    preacher: row.preacher,
    passageLabel: row.passage,
    sourceUrl,
    passages,
    updatedAt: new Date(),
  };
  const [saved] = await db
    .insert(churchWeeks)
    .values(values)
    .onConflictDoUpdate({ target: churchWeeks.sundayDate, set: { ...values, notifiedAt: null } })
    .returning();
  return saved;
}
