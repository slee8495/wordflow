// 디사이플교회 (Irvine) 주일설교 board → the Sunday's sermon passage(s), as this app's passageRefs.
// 2026-12-21 user: "토요일이 지나고 일요일 새벽에 … 새로 올라온 주보를 열면 내일의 말씀이 보이거든? 그걸로
// 일요일 그림그리기". The board (disciplecc.org, bo_table=m2_1) lists date / title / 본문 / 설교자 in a
// table, and the coming Sunday's row goes up the day before.

export const DISCIPLE_BOARD_URL = "https://www.disciplecc.org/_chboard/bbs/board.php?bo_table=m2_1";
export const DISCIPLE_SEASON = "disciple";
export const DISCIPLE_ORDER_BASE = 200000;

export type SermonRow = { wrId: number; date: string; title: string; passage: string; preacher: string | null };

const decode = (s: string) =>
  s
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** Rows of the 주일설교 list page, newest first as the board shows them. */
export function parseSermonBoard(html: string): SermonRow[] {
  const rows: SermonRow[] = [];
  for (const tr of html.split(/<tr[\s>]/i).slice(1)) {
    // The server writes attributes in single quotes; a browser's serialized DOM (the headless-Chrome
    // fallback) in double quotes, with &amp; in hrefs. Read both.
    const date = tr.match(/<td class=["'][^"']*\bdate["'][^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/td>/)?.[1];
    const title = tr.match(/wr_id=(\d+)["'][^>]*class=["']castSubject["'][^>]*>([\s\S]*?)<\/a>/);
    const passage = tr.match(/<td class=["'][^"']*\bbible["'][^>]*>([\s\S]*?)<\/td>/)?.[1];
    const preacher = tr.match(/<td class=["'][^"']*\bpreacher["'][^>]*>([\s\S]*?)<\/td>/)?.[1];
    if (!date || !title || !passage || !decode(passage)) continue;
    rows.push({
      wrId: Number(title[1]),
      date,
      title: decode(title[2]),
      passage: decode(passage),
      preacher: preacher ? decode(preacher) || null : null,
    });
  }
  return rows;
}

// Korean book name → the English spelling curriculum passageRefs use ("Psalm" for 시편).
const BOOKS: Record<string, string> = {
  창세기: "Genesis", 출애굽기: "Exodus", 레위기: "Leviticus", 민수기: "Numbers", 신명기: "Deuteronomy",
  여호수아: "Joshua", 사사기: "Judges", 룻기: "Ruth", 사무엘상: "1 Samuel", 사무엘하: "2 Samuel",
  열왕기상: "1 Kings", 열왕기하: "2 Kings", 역대상: "1 Chronicles", 역대하: "2 Chronicles", 에스라: "Ezra",
  느헤미야: "Nehemiah", 에스더: "Esther", 욥기: "Job", 시편: "Psalm", 잠언: "Proverbs", 전도서: "Ecclesiastes",
  아가: "Song of Solomon", 이사야: "Isaiah", 예레미야: "Jeremiah", 예레미야애가: "Lamentations", 애가: "Lamentations",
  에스겔: "Ezekiel", 다니엘: "Daniel", 호세아: "Hosea", 요엘: "Joel", 아모스: "Amos", 오바댜: "Obadiah",
  요나: "Jonah", 미가: "Micah", 나훔: "Nahum", 하박국: "Habakkuk", 스바냐: "Zephaniah", 학개: "Haggai",
  스가랴: "Zechariah", 말라기: "Malachi", 마태복음: "Matthew", 마가복음: "Mark", 누가복음: "Luke",
  요한복음: "John", 사도행전: "Acts", 로마서: "Romans", 고린도전서: "1 Corinthians", 고린도후서: "2 Corinthians",
  갈라디아서: "Galatians", 에베소서: "Ephesians", 빌립보서: "Philippians", 골로새서: "Colossians",
  데살로니가전서: "1 Thessalonians", 데살로니가후서: "2 Thessalonians", 디모데전서: "1 Timothy",
  디모데후서: "2 Timothy", 디도서: "Titus", 빌레몬서: "Philemon", 히브리서: "Hebrews", 야고보서: "James",
  베드로전서: "1 Peter", 베드로후서: "2 Peter", 요한일서: "1 John", 요한이서: "2 John", 요한삼서: "3 John",
  유다서: "Jude", 요한계시록: "Revelation", 계시록: "Revelation",
};

type Seg = { book: string; ch: number; v1: number | null; ch2: number; v2: number | null };

/**
 * "로마서 5장 1-6절" → ["Romans 5:1-6"]. Several pieces of one chapter ("창세기 32장 1-2절, 9-12절,
 * 24-28절") become one span ("Genesis 32:1-28") — reading the verses between does no harm, and a film
 * of one span flows. Different chapters or books stay separate passages. Throws on anything it
 * can't read, so a new format shows up in the loop log instead of as a wrong passage.
 */
export function koreanPassageToRefs(label: string): string[] {
  const segs: Seg[] = [];
  let book: string | null = null;
  let chapter: number | null = null;
  for (const raw of label.split(/[,，;]|\s및\s/)) {
    let s = raw.replace(/\(.*?\)/g, "").trim();
    if (!s) continue;
    const name = s.match(/^([가-힣]+?)\s*(?=\d)/)?.[1];
    if (name) {
      if (!BOOKS[name]) throw new Error(`unknown book: ${name}`);
      book = BOOKS[name];
      s = s.slice(s.indexOf(name) + name.length);
    }
    if (!book) throw new Error(`no book in: ${raw}`);
    // 장/편 → ":", 절 dropped, spaces gone: "5장 1-6절" → "5:1-6", "2장 1절-3장 5절" → "2:1-3:5".
    s = s.replace(/\s*(장|편)\s*/g, ":").replace(/절/g, "").replace(/\s+/g, "").replace(/[~–—]/g, "-");
    s = s.replace(/:$/, "").replace(/:-/g, "-");
    let m = s.match(/^(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/);
    if (m) {
      const ch = Number(m[1]);
      segs.push({ book, ch, v1: Number(m[2]), ch2: m[3] ? Number(m[3]) : ch, v2: m[4] ? Number(m[4]) : Number(m[2]) });
      chapter = segs[segs.length - 1].ch2;
      continue;
    }
    m = s.match(/^(\d+)(?:-(\d+))?$/);
    if (m && !name && chapter !== null) {
      // "9-12" right after "32장 1-2절" → more verses of the same chapter.
      segs.push({ book, ch: chapter, v1: Number(m[1]), ch2: chapter, v2: m[2] ? Number(m[2]) : Number(m[1]) });
      continue;
    }
    if (m && name) {
      // "요한복음 3" / "요한복음 3-4" with no verses → whole chapters.
      const ch = Number(m[1]);
      segs.push({ book, ch, v1: null, ch2: m[2] ? Number(m[2]) : ch, v2: null });
      chapter = segs[segs.length - 1].ch2;
      continue;
    }
    throw new Error(`can't read passage: ${raw}`);
  }
  if (!segs.length) throw new Error(`no passage in: ${label}`);

  // Merge pieces of the same single chapter into one span.
  const merged: Seg[] = [];
  for (const g of segs) {
    const last = merged[merged.length - 1];
    if (
      last &&
      last.book === g.book &&
      last.ch === last.ch2 &&
      g.ch === g.ch2 &&
      last.ch === g.ch &&
      last.v1 !== null &&
      g.v1 !== null
    ) {
      last.v1 = Math.min(last.v1, g.v1);
      last.v2 = Math.max(last.v2!, g.v2!);
    } else merged.push({ ...g });
  }
  return merged.map((g) => {
    if (g.v1 === null) return g.ch === g.ch2 ? `${g.book} ${g.ch}` : `${g.book} ${g.ch}-${g.ch2}`;
    if (g.ch !== g.ch2) return `${g.book} ${g.ch}:${g.v1}-${g.ch2}:${g.v2}`;
    return g.v1 === g.v2 ? `${g.book} ${g.ch}:${g.v1}` : `${g.book} ${g.ch}:${g.v1}-${g.v2}`;
  });
}

// English book names as Ordinary writes them → the Korean name koreanPassageToRefs reads.
const KOREAN_OF: Record<string, string> = Object.fromEntries(
  Object.entries(BOOKS).map(([ko, en]) => [en, ko]).concat([["Psalms", "시편"], ["Song of Songs", "아가"]]),
);

/** "Matthew 1:18-25" / "1 John 2:1" / "Psalms 23" → this app's passageRefs (same rules as Korean). */
export function englishPassageToRefs(label: string): string[] {
  const names = Object.keys(KOREAN_OF).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`\\b(${names.map((n) => n.replace(/ /g, "\\s+")).join("|")})\\s*(?=\\d)`, "g");
  const korean = label.replace(pattern, (m: string, name: string) => `${KOREAN_OF[name.replace(/\s+/g, " ")]} `);
  if (korean === label) throw new Error(`no book in: ${label}`);
  return koreanPassageToRefs(korean.replace(/\s*(&|and)\s*/g, ", "));
}

/**
 * "Ordinary Sunday Sermon | Matthew 1:18-25 | Pastor Joseph Lee" → passage + preacher. Null when the
 * title carries no passage (a special service, a testimony).
 */
export function parseOrdinarySermonTitle(title: string): { passage: string; refs: string[]; preacher: string | null } | null {
  const parts = title.split("|").map((s) => s.trim());
  for (const part of parts) {
    try {
      const refs = englishPassageToRefs(part);
      const preacher = parts.find((p) => /pastor|director|rev\.?|elder|minister/i.test(p)) ?? null;
      return { passage: part, refs, preacher };
    } catch {
      // not the passage part
    }
  }
  return null;
}

/** The Sunday a video posted at `iso` belongs to (Pacific): that day if Sunday, else the Sunday before. */
export function sundayOf(iso: string): string {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(iso));
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() - t.getUTCDay());
  return t.toISOString().slice(0, 10);
}

// --- 주보 board (bo_table=m6_8) ---
// 2026-12-27: the 주일설교 board still showed 12-20 on Sunday morning while the 주보 (posted Saturday
// noon, "작성일 26-12-26 12:01") already had the passage on its cover. The 주보 is two images; the
// loop reads them with macOS's own OCR (scripts/church/ocr.swift) and picks the passage off the cover.

export const JUBO_BOARD_URL = "https://www.disciplecc.org/_chboard/bbs/board.php?bo_table=m6_8";

/** The 주보 post for a Sunday: its title is "2026년 12월 27일". */
export function findJuboPost(listHtml: string, sunday: string): number | null {
  const [y, m, d] = sunday.split("-").map(Number);
  const want = `${y}년 ${m}월 ${d}일`;
  for (const a of listHtml.matchAll(/wr_id=(\d+)["'][^>]*>([^<]*)</g)) {
    if (a[2].replace(/\s+/g, " ").trim() === want) return Number(a[1]);
  }
  return null;
}

/** Bulletin image URLs in a 주보 post, in order (cover side first). */
export function juboImages(postHtml: string): string[] {
  const urls = [...postHtml.matchAll(/<img[^>]+src=["']([^"']*\/_data\/[^"']*\/file\/m6_8\/[^"']+\.(?:jpe?g|png))["']/gi)].map((m) => m[1]);
  return [...new Set(urls)];
}

export type OcrLine = { x: number; top: number; height: number; text: string };

export function parseOcrOutput(out: string): OcrLine[] {
  return out
    .split("\n")
    .map((l) => l.split("\t"))
    .filter((p) => p.length >= 4)
    .map(([x, top, height, ...t]) => ({ x: Number(x), top: Number(top), height: Number(height), text: t.join("\t").trim() }));
}

/**
 * The cover's sermon: the passage line ("신명기 1장 31절"), the title (the biggest type on the cover),
 * and the preacher (the "설교 …목사" line of the order of worship). Null if no passage is found.
 */
export function sermonFromBulletin(lines: OcrLine[]): { title: string; passage: string; preacher: string | null } | null {
  const isPassage = (t: string) => {
    if (!/\d\s*(장|편|:)/.test(t)) return false;
    try {
      koreanPassageToRefs(t);
      return true;
    } catch {
      return false;
    }
  };
  const passageLine = lines.find((l) => isPassage(l.text));
  if (!passageLine) return null;
  const sameSide = lines.filter((l) => (l.x < 0.5) === (passageLine.x < 0.5) && l !== passageLine);
  const title = sameSide
    .filter((l) => l.top > passageLine.top && /[가-힣A-Za-z]/.test(l.text) && !/www\.|주후|\d{4}년/.test(l.text))
    .sort((a, b) => b.height - a.height)[0];
  const preacherLine = lines.find((l) => /^설\s*교\s+/.test(l.text));
  return {
    title: title?.text ?? "주일 설교",
    passage: passageLine.text.replace(/\s+/g, " ").trim(),
    preacher: preacherLine ? preacherLine.text.replace(/^설\s*교\s+/, "").trim() : null,
  };
}

/** The Sunday this Saturday-night/Sunday-morning run is for: today if Sunday, else the next Sunday. */
export function upcomingSunday(todayYmd: string): string {
  const [y, m, d] = todayYmd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + ((7 - t.getUTCDay()) % 7));
  return t.toISOString().slice(0, 10);
}
