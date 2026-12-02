// NLT passage text, served from our own bible_text_cache first and only falling back to the NLT
// API when a chapter isn't stored yet. Tyndale announced api.nlt.to is being retired, so the
// whole NLT Bible is pre-fetched into bible_text_cache (scripts/prefetch-nlt-bible.ts) and every
// passageRef the curriculum uses is assembled from those stored chapters — the app keeps working
// after the API is gone.
//
// Kept separate from src/lib/bible.ts on purpose: that module stays DB-free so one-off scripts
// that only need the raw API don't open a Postgres connection.
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { bibleTextCache } from "@/db/schema";
import { fetchNltPassage } from "@/lib/bible";

// curriculum_items.passage_ref uses the NLT API's own spellings for two books; the cache is keyed
// by the canonical BIBLE_BOOKS names.
const BOOK_ALIASES: Record<string, string> = { Psalm: "Psalms", Song: "Song of Solomon" };

type ParsedRef = { book: string; startCh: number; startV: number | null; endCh: number; endV: number | null };

// Handles every shape the curriculum uses: "John 6", "2 Samuel 3-4", "Psalm 119:73-108",
// "Genesis 1:1-2:3" (and a lone "John 3:16").
export function parsePassageRef(ref: string): ParsedRef | null {
  const m = ref.trim().match(/^(.+?) (\d+)(?::(\d+))?(?:-(\d+)(?::(\d+))?)?$/);
  if (!m) return null;
  const book = BOOK_ALIASES[m[1]] ?? m[1];
  const startCh = Number(m[2]);
  const startV = m[3] ? Number(m[3]) : null;
  const a = m[4] ? Number(m[4]) : null;
  const b = m[5] ? Number(m[5]) : null;

  if (a === null) return { book, startCh, startV, endCh: startCh, endV: startV };
  if (b !== null) return { book, startCh, startV, endCh: a, endV: b };
  // "N:a-b" → verses a..b of chapter N; "N-M" → whole chapters N..M.
  if (startV !== null) return { book, startCh, startV, endCh: startCh, endV: a };
  return { book, startCh, startV: null, endCh: a, endV: null };
}

const PSALM_119_STANZAS = new Set(
  "Aleph Beth Gimel Daleth He Waw Zayin Heth Teth Yodh Kaph Lamedh Mem Nun Samekh Ayin Pe Tsadhe Qoph Resh Shin Taw".split(" "),
);

function sliceVerses(chapterText: string, from: number | null, to: number | null): string {
  if (from === null && to === null) return chapterText;
  const lines = chapterText.split("\n");
  // Unnumbered lines are either a verse's poetry continuation (belongs to the verse above) or,
  // before the first numbered line, a psalm's title/superscription (belongs to verse 1).
  const verseOf: number[] = new Array(lines.length);
  // Psalm 119's stanza headings ("Yodh") are the exception: they head the verse below.
  let current = 1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\((\d+)\)/);
    if (m) current = Number(m[1]);
    const nextNum = lines[i + 1]?.match(/^\((\d+)\)/);
    verseOf[i] = !m && nextNum && PSALM_119_STANZAS.has(lines[i].trim()) ? Number(nextNum[1]) : current;
  }
  return lines
    .filter((_, i) => (from === null || verseOf[i] >= from) && (to === null || verseOf[i] <= to))
    .join("\n");
}

// Returns null when any chapter in the range isn't cached (or the ref doesn't parse).
export async function readNltPassageFromCache(ref: string): Promise<string | null> {
  const p = parsePassageRef(ref);
  if (!p || p.endCh < p.startCh) return null;

  const chapters: number[] = [];
  for (let c = p.startCh; c <= p.endCh; c++) chapters.push(c);
  const rows = await db
    .select({ chapter: bibleTextCache.chapter, content: bibleTextCache.content })
    .from(bibleTextCache)
    .where(
      and(
        eq(bibleTextCache.translation, "nlt-en"),
        eq(bibleTextCache.book, p.book),
        inArray(bibleTextCache.chapter, chapters),
      ),
    );
  const byChapter = new Map(rows.map((r) => [r.chapter, r.content]));
  if (chapters.some((c) => !byChapter.has(c))) return null;

  const text = chapters
    .map((c) =>
      sliceVerses(byChapter.get(c)!, c === p.startCh ? p.startV : null, c === p.endCh ? p.endV : null),
    )
    .filter(Boolean)
    .join("\n")
    .trim();
  return text || null;
}

export async function getNltPassage(ref: string): Promise<string> {
  const cached = await readNltPassageFromCache(ref);
  if (cached) return cached;
  return fetchNltPassage(ref);
}
