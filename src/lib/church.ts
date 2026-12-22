import { and, eq, max } from "drizzle-orm";
import { db } from "@/db";
import { churchWeeks, curriculumItems, type ChurchPassage, type CurriculumItem } from "@/db/schema";
import { generateFreshContent } from "./generateReading";
import { testamentForBook } from "./bibleBooks";
import { DISCIPLE_ORDER_BASE, DISCIPLE_SEASON, koreanPassageToRefs } from "./disciple";

export type Church = "disciple" | "ordinary";
export type ChurchSermon = {
  date: string; // the Sunday, YYYY-MM-DD
  title: string;
  passage: string; // as the church wrote it
  preacher: string | null;
  refs?: string[]; // already-parsed passageRefs (Ordinary); otherwise read from the Korean `passage`
};

// The curriculum_items row a church passage lives under — outside the rotation (season "disciple"
// for both services, orderIndex 200000+), reused if the same passage comes round again.
async function churchItem(passageRef: string): Promise<CurriculumItem> {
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
      theme: "교회 주일 말씀",
      book: canonical,
      passageRef,
      testament: testamentForBook(canonical) ?? "new",
      season: DISCIPLE_SEASON,
    })
    .returning();
  return row;
}

/**
 * Turns one Sunday's sermon into the Today-style content (Korean passage, 배경, 적용) — the same
 * generator the Today tab uses — and saves it as that service's only row, replacing last week's.
 * A row already holding this Sunday's same passage is returned as is.
 */
export async function prepareChurchWeek(church: Church, sermon: ChurchSermon, sourceUrl: string | null) {
  const [existing] = await db.select().from(churchWeeks).where(eq(churchWeeks.church, church)).limit(1);
  if (existing && existing.sundayDate === sermon.date && existing.passageLabel === sermon.passage) return existing;

  const refs = sermon.refs ?? koreanPassageToRefs(sermon.passage);
  const passages: ChurchPassage[] = [];
  for (const ref of refs) {
    const item = await churchItem(ref);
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
    church,
    sundayDate: sermon.date,
    sermonTitle: sermon.title,
    preacher: sermon.preacher,
    passageLabel: sermon.passage,
    sourceUrl,
    passages,
    notifiedAt: null,
    updatedAt: new Date(),
  };
  const [saved] = await db
    .insert(churchWeeks)
    .values(values)
    .onConflictDoUpdate({ target: churchWeeks.church, set: values })
    .returning();
  return saved;
}
