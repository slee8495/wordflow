// One-off (re-runnable): stores every chapter of the NLT Bible in bible_text_cache ("nlt-en")
// before api.nlt.to is retired. Skips chapters already cached, so it's safe to re-run until it
// reports 0 missing. No Claude calls — this is plain HTTP to the NLT API.
//
// Run with: npx tsx --env-file=.env.local scripts/prefetch-nlt-bible.ts
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { bibleTextCache } from "@/db/schema";
import { fetchNltPassage } from "@/lib/bible";
import { BIBLE_BOOKS } from "@/lib/bibleBooks";

const CONCURRENCY = 4;

// The NLT API doesn't recognize "Song of Solomon" (see scripts/fetch-verse-counts.ts).
function nltRefBook(book: string): string {
  return book === "Song of Solomon" ? "Song" : book;
}

async function main() {
  const cached = await db
    .select({ book: bibleTextCache.book, chapter: bibleTextCache.chapter })
    .from(bibleTextCache)
    .where(eq(bibleTextCache.translation, "nlt-en"));
  const have = new Set(cached.map((r) => `${r.book}|${r.chapter}`));

  const jobs: { book: string; chapter: number }[] = [];
  for (const b of BIBLE_BOOKS) {
    for (let ch = 1; ch <= b.chapters; ch++) if (!have.has(`${b.name}|${ch}`)) jobs.push({ book: b.name, chapter: ch });
  }
  console.log(`cached ${have.size}, missing ${jobs.length}`);

  let cursor = 0;
  let done = 0;
  const failed: string[] = [];

  async function worker() {
    for (;;) {
      const idx = cursor++;
      if (idx >= jobs.length) return;
      const { book, chapter } = jobs[idx];
      let text: string | null = null;
      for (let attempt = 0; attempt < 3 && !text; attempt++) {
        try {
          // Some chapters open with "11:1 ..." instead of "(1) ..." (the API marks a chapter's
          // first verse differently there); normalize so every stored chapter is "(N)"-numbered.
          // Psalms (title/superscription) and Song (speaker labels) legitimately have unnumbered
          // lines before/between verses, so only require that some verse marker is present.
          const t = (await fetchNltPassage(`${nltRefBook(book)} ${chapter}`)).replace(/^\d+:1 +/m, "(1) ");
          if (/^\(\d+\) /m.test(t)) text = t;
          else throw new Error(`unexpected text: ${t.slice(0, 80)}`);
        } catch (err) {
          if (attempt === 2) failed.push(`${book} ${chapter}: ${err instanceof Error ? err.message : err}`);
          else await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        }
      }
      if (text) {
        await db
          .insert(bibleTextCache)
          .values({ translation: "nlt-en", book, chapter, content: text })
          .onConflictDoNothing();
      }
      if (++done % 50 === 0) console.log(`${done}/${jobs.length}`);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const n = await db.$count(bibleTextCache, eq(bibleTextCache.translation, "nlt-en"));
  console.log(`done. failed ${failed.length}`);
  for (const f of failed) console.log("FAILED", f);
  console.log(`nlt-en chapters cached: ${n} / 1189`);
  process.exit(failed.length ? 1 : 0);
}

main();
