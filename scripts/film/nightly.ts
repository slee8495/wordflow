// Nightly "영상으로 보기" film maker — runs on the operator's Mac (launchd 02:00, see
// scripts/film/nightly.sh), never on Vercel.
//
// 1. Works out what the operator's profile will read next: the reading on screen now plus the next
//    AHEAD (3) curriculum readings after the last revealed one (2026-11-25: no seasons any more).
// 2. For each without a ready film: reuses the saved script if one exists (a passage seen on an
//    earlier cycle), otherwise asks `claude -p` once for a scene script; narrates each sentence
//    with the app's own /api/speak voice; renders stills + motion locally (render.py); uploads the
//    mp4/poster to Vercel Blob; marks the films row ready.
// 3. Every ready film that is no longer in that window gets its video deleted from Blob — the
//    script stays, so coming back around the curriculum just re-renders it.
//
// Usage: npx tsx --env-file=.env.local scripts/film/nightly.ts [--item <curriculumItemId> [--force]] [--dry]
// FILM_ALLOW_CLAUDE=0 (set by nightly.sh when the control tower says skip) → no new scripts this run.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { del, put } from "@vercel/blob";
import { db } from "@/db";
import {
  churchWeeks,
  curriculumItems,
  films,
  profiles,
  readings,
  users,
  type ChurchWeek,
  type CurriculumItem,
  type FilmScript,
} from "@/db/schema";
import { peekCurrentCurriculumItem } from "@/lib/generateReading";
import { fetchNltPassage } from "@/lib/bible";
import { spellOutKoreanNumbers } from "@/lib/koreanNumbers";
import { formatPassageRefKorean } from "@/lib/passageRef";
import { POSE_RULE, sceneProblems } from "@/lib/filmPose";
import { dateStringInTimezone } from "@/lib/date";
import { DISCIPLE_SEASON } from "@/lib/disciple";
import { churchAudienceProfileIds, notify, operatorProfileId } from "@/lib/notify";

// How many readings past the current one to keep filmed. 2026-11-25 the user tried 10, then went back
// to 3: "10일치는 너무 무리인듯 하다 맥북한테도 … 부족하다 싶으면 그때 다시 늘리자".
const AHEAD = Number(process.env.FILM_AHEAD ?? 3);
const HOME = path.join(os.homedir(), ".slstudio/wordflow-film");
const WORK = path.join(HOME, "work");
const PY = path.join(HOME, "venv/bin/python");
const SPEAK_URL = process.env.FILM_SPEAK_URL ?? "https://wordflow.sl-studio.dev/api/speak";
const CLAUDE = process.env.CLAUDE_BIN ?? "claude";

const STYLE =
  "Photorealistic cinematic film still, shot on ARRI Alexa 65 with anamorphic lens, historically accurate " +
  "biblical-era Near East, authentic Near Eastern people with olive and brown skin, coarse undyed wool and linen " +
  "robes, natural skin texture, real dust and wear, natural light, muted earthy color grade, subtle film grain, " +
  "epic biblical drama, simple uncluttered composition";

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(5, 16), ...a);

// ---------- what to have ready ----------

async function operatorProfile() {
  const email = process.env.FILM_PROFILE_EMAIL ?? process.env.ADMIN_EMAIL;
  if (!email) throw new Error("FILM_PROFILE_EMAIL / ADMIN_EMAIL not set");
  const [row] = await db
    .select({ profile: profiles })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId))
    .where(eq(users.email, email))
    .limit(1);
  if (!row) throw new Error("operator profile not found");
  return row.profile;
}

// 교회 (2026-12-21 user: "일요일 새벽 루프때 이거 먼저 작업하고 나머지"): each service keeps one row —
// this week's 디사이플 한어 예배 passage and the latest Ordinary sermon passage — and their films stay
// until the next week's row replaces them. 한어 예배 first: it's the one needed Sunday morning.
export type ChurchGroup = { week: ChurchWeek; items: CurriculumItem[] };

export async function churchGroups(): Promise<ChurchGroup[]> {
  const weeks = await db.select().from(churchWeeks);
  weeks.sort((a, b) => (a.church === "disciple" ? 0 : 1) - (b.church === "disciple" ? 0 : 1));
  const out: ChurchGroup[] = [];
  for (const week of weeks) {
    const ids = week.passages.map((p) => p.curriculumItemId);
    if (!ids.length) continue;
    const items = await db.select().from(curriculumItems).where(inArray(curriculumItems.id, ids));
    out.push({ week, items: ids.map((id) => items.find((i) => i.id === id)).filter((i): i is CurriculumItem => !!i) });
  }
  return out;
}

export async function computeTargets(): Promise<CurriculumItem[]> {
  const profile = await operatorProfile();
  const out: CurriculumItem[] = [];
  const push = (it: CurriculumItem | null | undefined) => {
    if (it && !out.some((o) => o.id === it.id)) out.push(it);
  };

  push(await peekCurrentCurriculumItem(profile));

  const [total] = await db
    .select({ n: sql<number>`count(*)` })
    .from(curriculumItems)
    .where(isNull(curriculumItems.season));
  const len = Number(total?.n ?? 0);
  const [last] = await db
    .select({ orderIndex: curriculumItems.orderIndex })
    .from(readings)
    .innerJoin(curriculumItems, eq(curriculumItems.id, readings.curriculumItemId))
    .where(and(eq(readings.profileId, profile.id), eq(readings.revealed, true), isNull(curriculumItems.season)))
    .orderBy(desc(readings.createdAt))
    .limit(1);
  let pos = last ? last.orderIndex : profile.cursorPosition - 1;
  let regular = 0;
  for (let guard = 0; regular < AHEAD && guard < 20 && len > 0; guard++) {
    pos = (pos + 1) % len;
    const [it] = await db
      .select()
      .from(curriculumItems)
      .where(and(eq(curriculumItems.orderIndex, pos), isNull(curriculumItems.season)))
      .limit(1);
    if (it && !out.some((o) => o.id === it.id)) regular++;
    push(it);
  }
  return out;
}

// ---------- script (the only Claude step) ----------

function sentences(text: string): string[] {
  // Closing quotes AND brackets stay with their sentence: "…했다.)" used to leave a lone ")" that
  // /api/speak rejects, so 여호수아 16-17장 failed two nights running (2026-12-02/03).
  const parts = (text.match(/[^.!?]+[.!?]+["'‘’“”)\]」』]*|[^.!?]+$/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
  // Anything with nothing speakable (stray punctuation) joins the sentence before it.
  const out: string[] = [];
  for (const s of parts) {
    if (out.length && !/[\p{L}\p{N}]/u.test(s)) out[out.length - 1] += s;
    else out.push(s);
  }
  return out;
}

const norm = (s: string) => s.replace(/\s+/g, "");

async function koreanStoryFor(item: CurriculumItem): Promise<string | null> {
  const [r] = await db
    .select({ ko: readings.passageTextKoStory })
    .from(readings)
    .where(eq(readings.curriculumItemId, item.id))
    .limit(1);
  if (r?.ko) return r.ko;
  if (item.season !== DISCIPLE_SEASON) return null;
  // A Disciple Sunday passage keeps its Korean text on its church_weeks row.
  const weeks = await db
    .select({ passages: churchWeeks.passages })
    .from(churchWeeks)
    .orderBy(desc(churchWeeks.sundayDate))
    .limit(20);
  for (const w of weeks) {
    const p = w.passages.find((x) => x.curriculumItemId === item.id);
    if (p?.content.passageTextKoStory) return p.content.passageTextKoStory;
  }
  return null;
}

function claudeJson(prompt: string): unknown {
  const res = spawnSync(CLAUDE, ["-p", prompt, "--model", "opus", "--output-format", "text"], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    timeout: 20 * 60 * 1000,
  });
  if (res.status !== 0) throw new Error(`claude -p failed: ${res.stderr?.slice(0, 500)}`);
  const s = res.stdout;
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("claude -p returned no JSON");
  return JSON.parse(s.slice(a, b + 1));
}

// Splits `text` into exactly drafts.length scenes at sentence boundaries, each cut placed where
// the drafts' running length says it should be. Null when the drafts are too far from the text
// (more than 15% longer or shorter) for their image prompts to still match what is narrated.
function realignToText(drafts: string[], text: string): string[] | null {
  const total = norm(text).length;
  const draftLens = drafts.map((d) => norm(d).length);
  const draftTotal = draftLens.reduce((a, b) => a + b, 0);
  if (!total || !draftTotal || Math.abs(draftTotal - total) / total > 0.15) return null;
  const sents = sentences(text);
  if (sents.length < drafts.length) return null;

  // Running length (normalised) at the end of each sentence.
  const ends: number[] = [];
  let acc = 0;
  for (const s of sents) ends.push((acc += norm(s).length));

  const out: string[] = [];
  let start = 0;
  let draftAcc = 0;
  for (let i = 0; i < drafts.length; i++) {
    if (i === drafts.length - 1) {
      out.push(sents.slice(start).join(" "));
      break;
    }
    draftAcc += draftLens[i];
    const target = (draftAcc / draftTotal) * total;
    // Leave at least one sentence for every scene still to come.
    const maxEnd = sents.length - (drafts.length - 1 - i);
    let end = start + 1;
    while (end < maxEnd && Math.abs(ends[end] - target) < Math.abs(ends[end - 1] - target)) end++;
    out.push(sents.slice(start, end).join(" "));
    start = end;
  }
  return norm(out.join("")) === norm(text) ? out : null;
}

async function writeScript(item: CurriculumItem): Promise<FilmScript> {
  const existingKo = await koreanStoryFor(item);
  const en = await fetchNltPassage(item.passageRef).catch(() => null);
  const prompt = [
    `You are the director of a photorealistic Bible film for the reading app Wordflow. Passage: ${item.passageRef}.`,
    existingKo
      ? `This is the Korean narration, already shown in the app — use it EXACTLY, word for word, do not change it:\n${existingKo}`
      : `First translate the passage into natural, easy Korean story prose (쉬운성경 style, plain 평서체 '-다' endings, every verse included, nothing invented, faithful to the NLT):`,
    en ? `NLT text:\n${en}` : "",
    `Then split that Korean narration, in order and without changing a single character, into consecutive scenes (one scene per ~2-4 sentences; ${item.season === DISCIPLE_SEASON ? "1 to 14 scenes — a passage of a verse or two may be a single scene" : "3 to 14 scenes"}). Concatenating every scene's "text" must give back the full narration.`,
    `For each scene write an English image prompt for a photorealistic still (an AI image model will render it): one concrete, filmable moment — who, where, action, light, camera framing. Historically accurate setting and costume for this book's era. Real people, never cartoon. Describe only what IS in the frame; never write "no X" (the image model adds anything you name). For laws, poetry or letters, show the people who lived them (a family, a farmer, a scribe, a congregation) rather than abstractions. Depict God only through light, fire, cloud or wind, never as a person. Keep violence implied, never gore. Keep recurring characters described consistently across scenes.`,
    POSE_RULE,
    `Reply with ONLY this JSON: {"title": "<Korean passage name · short Korean theme>", "scenes": [{"text": "<Korean narration for this scene>", "prompt": "<English image prompt>"}]}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const raw = claudeJson(prompt) as { title?: string; scenes?: { text?: string; prompt?: string }[] };
  const scenes = (raw.scenes ?? []).filter((s) => s.text?.trim() && s.prompt?.trim());
  if (scenes.length < (item.season === DISCIPLE_SEASON ? 1 : 2)) throw new Error("script has too few scenes");
  const joined = norm(scenes.map((s) => s.text!).join(""));
  let texts = scenes.map((s) => s.text!.trim());
  if (existingKo && joined !== norm(existingKo)) {
    // Claude drifted somewhere — a dropped particle, a changed quote mark. The whole passage used
    // to be skipped for that (신명기 31장, 2026-11-29: "그림이 안그려져 있다"). The narration must be
    // the app's own text, but the image prompts are still good, so re-cut the app's text at
    // sentence boundaries in the same proportions as Claude's scenes and keep its prompts.
    const realigned = realignToText(texts, existingKo);
    if (!realigned) throw new Error("script narration does not match the app's Korean text");
    log("realign", item.passageRef, "(narration drifted; re-cut from the app's text)");
    texts = realigned;
  }
  return fixPoses(item, {
    title: raw.title?.trim() || formatPassageRefKorean(item.passageRef),
    style: STYLE,
    scenes: scenes.map((s, i) => ({ text: texts[i], prompt: s.prompt!.trim(), seed: 100 + i })),
  });
}

// Rewrites any image prompt that would draw a kiss or a bow as a person lying down (see
// src/lib/filmPose.ts). Returns the script unchanged when nothing needs fixing.
function fixPoses(item: CurriculumItem, script: FilmScript): FilmScript {
  const bad = script.scenes.map((s, i) => ({ i, s, why: sceneProblems(s) })).filter((b) => b.why.length);
  if (!bad.length) return script;
  log("poses  ", item.passageRef, bad.map((b) => `#${b.i} ${b.why.join("+")}`).join(", "));
  const prompt = [
    `These English image prompts for a photorealistic Bible film (${item.passageRef}) must be rewritten.`,
    POSE_RULE,
    `Keep everything else in each prompt the same — people, costume, place, light, framing. Describe only what IS in the frame.`,
    JSON.stringify(bad.map((b) => ({ i: b.i, narration: b.s.text, prompt: b.s.prompt }))),
    `Reply with ONLY this JSON: {"prompts": [{"i": <same i>, "prompt": "<rewritten English image prompt>"}]}`,
  ].join("\n\n");
  const raw = claudeJson(prompt) as { prompts?: { i?: number; prompt?: string }[] };
  const scenes = script.scenes.map((s) => ({ ...s }));
  for (const p of raw.prompts ?? []) {
    if (typeof p.i === "number" && scenes[p.i] && p.prompt?.trim()) {
      scenes[p.i].prompt = p.prompt.trim();
      // Kept wording (a toppled idol, a fallen body) is not asked about again.
      scenes[p.i].poseChecked = true;
    }
  }
  const still = scenes.filter((s) => sceneProblems(s).length).length;
  if (still) throw new Error(`${still} image prompt(s) still draw a kiss or a lying bow`);
  return { ...script, scenes };
}

// ---------- narration ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function narrate(text: string, dir: string): Promise<string> {
  const spoken = spellOutKoreanNumbers(text);
  const file = path.join(dir, createHash("sha1").update(spoken).digest("hex").slice(0, 16) + ".mp3");
  if (fs.existsSync(file)) return file;
  // Second half of the attempts send a cleaned copy (no brackets / quote marks / odd symbols): a
  // stray mark the voice can't read must not cost the whole film (사사기 8장, 2026-12-07).
  const plain = spoken.replace(/[()\[\]{}<>「」『』《》〈〉"'‘’“”*_#~|]/g, " ").replace(/\s+/g, " ").trim();
  for (let attempt = 0; attempt < 6; attempt++) {
    const say = attempt >= 3 && plain ? plain : spoken;
    const res = await fetch(`${SPEAK_URL}?text=${encodeURIComponent(say)}`, { redirect: "follow" });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("audio")) {
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      await sleep(1600); // stay under /api/speak's 40-per-minute limit on fresh generations
      return file;
    }
    log(`  tts ${res.status}, retrying`);
    await sleep(res.status === 429 ? 30000 : 5000);
  }
  throw new Error(`tts failed for: ${text.slice(0, 40)}`);
}

// ---------- render + upload ----------

// Marks each still in the work dir with the hash of what drew it (style + prompt + seed); a still
// whose mark differs from `script` is deleted so render.py draws it again. A work dir from before
// these marks is read through the plan.json its last render used.
function stampStills(itemId: number, script: FilmScript) {
  const wd = path.join(WORK, String(itemId));
  const imgDir = path.join(wd, "images");
  const planFile = path.join(wd, "plan.json");
  const prev: { style: string; scenes: { prompt: string; seed: number }[] } | null = fs.existsSync(planFile)
    ? JSON.parse(fs.readFileSync(planFile, "utf8"))
    : null;
  fs.mkdirSync(imgDir, { recursive: true });
  script.scenes.forEach((sc, i) => {
    const img = path.join(imgDir, `${String(i).padStart(2, "0")}.png`);
    const sigFile = img.replace(/\.png$/, ".sig");
    const sig = stillSig(script.style, sc);
    const had = fs.existsSync(sigFile)
      ? fs.readFileSync(sigFile, "utf8")
      : prev?.scenes[i]
        ? stillSig(prev.style, prev.scenes[i])
        : null;
    if (had !== sig) fs.rmSync(img, { force: true });
    fs.writeFileSync(sigFile, sig);
  });
  fs.rmSync(path.join(wd, "script.sig"), { force: true });
}

export const stillSig = (style: string, sc: { prompt: string; seed: number }) =>
  createHash("sha1").update(JSON.stringify([style, sc.prompt, sc.seed])).digest("hex");

async function render(item: CurriculumItem, script: FilmScript) {
  const wd = path.join(WORK, String(item.id));
  const ttsDir = path.join(wd, "tts");
  fs.mkdirSync(ttsDir, { recursive: true });
  // A changed script must not reuse stills drawn from the old prompts. Each still carries the hash of
  // what drew it, so a script with one re-worded prompt re-draws just that one still.
  stampStills(item.id, script);

  const scenes = [];
  for (const sc of script.scenes) {
    const segments = [];
    for (const s of sentences(sc.text)) segments.push({ text: s, audio: await narrate(s, ttsDir) });
    scenes.push({ prompt: sc.prompt, seed: sc.seed, segments });
  }
  const plan = { workdir: wd, title: script.title, style: script.style, scenes };
  const planFile = path.join(wd, "plan.json");
  fs.writeFileSync(planFile, JSON.stringify(plan, null, 1));
  const r = spawnSync(PY, [path.join(__dirname, "render.py"), planFile], { stdio: "inherit" });
  if (r.status !== 0) throw new Error("render.py failed");

  const stamp = Date.now();
  const video = await put(`films/${item.id}/${stamp}.mp4`, fs.createReadStream(path.join(wd, "film.mp4")), {
    access: "public",
    contentType: "video/mp4",
    multipart: true,
    cacheControlMaxAge: 31536000,
  });
  const poster = await put(`films/${item.id}/${stamp}.jpg`, fs.readFileSync(path.join(wd, "poster.jpg")), {
    access: "public",
    contentType: "image/jpeg",
    cacheControlMaxAge: 31536000,
  });
  const cues = JSON.parse(fs.readFileSync(path.join(wd, "cues.json"), "utf8"));
  const { durationSec } = JSON.parse(fs.readFileSync(path.join(wd, "meta.json"), "utf8"));
  // Clips are big and only needed until upload; stills + narration stay for a cheap re-render.
  fs.rmSync(path.join(wd, "clips"), { recursive: true, force: true });
  fs.rmSync(path.join(wd, "film.mp4"), { force: true });
  return { videoUrl: video.url, posterUrl: poster.url, cues, durationSec };
}

// ---------- main ----------

// Returns true when a film was drawn (or re-drawn) by this call.
async function makeFilm(item: CurriculumItem, allowClaude: boolean, dry: boolean, force = false): Promise<boolean> {
  const [film] = await db.select().from(films).where(eq(films.curriculumItemId, item.id)).limit(1);
  // A saved script written before the pose rule (2026-12-19) may still draw a kiss or a lying bow —
  // such a film is re-drawn even if it is ready (only the changed stills are regenerated).
  const needsPoseFix = !!film?.script.scenes.some((s) => sceneProblems(s).length);
  if (film?.status === "ready" && film.videoUrl && !needsPoseFix && !force) {
    log(`ready   ${item.passageRef}`);
    return false;
  }
  if (dry) {
    log(`todo    ${item.passageRef} (${film ? (needsPoseFix ? "pose fix" : "has script") : "needs script"})`);
    return false;
  }

  let script = film?.script;
  if (script && needsPoseFix) {
    if (!allowClaude) {
      log(
        film?.status === "ready"
          ? `ready   ${item.passageRef} (pose fix waits for Claude)`
          : `skip    ${item.passageRef} (pose fix needs Claude, not allowed this run)`,
      );
      return false;
    }
    script = fixPoses(item, script);
    await db.update(films).set({ script, updatedAt: new Date() }).where(eq(films.curriculumItemId, item.id));
  }
  if (!script) {
    if (!allowClaude) {
      log(`skip    ${item.passageRef} (needs a script, Claude not allowed this run)`);
      return false;
    }
    log(`script  ${item.passageRef}`);
    script = await writeScript(item);
    await db
      .insert(films)
      .values({ curriculumItemId: item.id, status: "archived", script })
      .onConflictDoUpdate({ target: films.curriculumItemId, set: { script, updatedAt: new Date() } });
  }
  log(`render  ${item.passageRef} (${script.scenes.length} scenes)`);
  const out = await render(item, script);
  await db
    .update(films)
    .set({ status: "ready", ...out, updatedAt: new Date() })
    .where(eq(films.curriculumItemId, item.id));
  // A re-drawn film replaces an earlier upload — drop the old files.
  const old = [film?.videoUrl, film?.posterUrl].filter((u): u is string => !!u);
  if (old.length) await del(old).catch((e) => log("  blob delete failed", String(e)));
  log(`done    ${item.passageRef} ${Math.round(out.durationSec)}s`);
  return true;
}

async function purge(keepIds: number[], dry: boolean) {
  const stale = await db
    .select()
    .from(films)
    .where(keepIds.length ? and(eq(films.status, "ready"), notInArray(films.curriculumItemId, keepIds)) : eq(films.status, "ready"));
  for (const f of stale) {
    log(`archive item ${f.curriculumItemId}`);
    if (dry) continue;
    const urls = [f.videoUrl, f.posterUrl].filter((u): u is string => !!u);
    if (urls.length) await del(urls).catch((e) => log("  blob delete failed", String(e)));
    await db
      .update(films)
      .set({ status: "archived", videoUrl: null, posterUrl: null, cues: null, updatedAt: new Date() })
      .where(eq(films.id, f.id));
    fs.rmSync(path.join(WORK, String(f.curriculumItemId)), { recursive: true, force: true });
  }
  // Church films aren't kept at all once their week is replaced ("계속 저장 안해도 되. 그냥 덮어쓰면
  // 되") — not even the script, unlike curriculum films that come round again.
  const oldChurch = await db
    .select({ id: films.id, itemId: films.curriculumItemId })
    .from(films)
    .innerJoin(curriculumItems, eq(curriculumItems.id, films.curriculumItemId))
    .where(
      and(
        eq(curriculumItems.season, DISCIPLE_SEASON),
        eq(films.status, "archived"),
        ...(keepIds.length ? [notInArray(films.curriculumItemId, keepIds)] : []),
      ),
    );
  for (const f of oldChurch) {
    log(`delete  church film item ${f.itemId}`);
    if (!dry) await db.delete(films).where(eq(films.id, f.id));
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry");
  const allowClaude = process.env.FILM_ALLOW_CLAUDE !== "0";
  const only = args.includes("--item") ? Number(args[args.indexOf("--item") + 1]) : null;
  // --force (with --item): re-render a ready film, e.g. after its script was edited by hand.
  const force = !!only && args.includes("--force");

  let targets: CurriculumItem[];
  let groups: ChurchGroup[] = [];
  let regular: CurriculumItem[] = [];
  if (only) {
    targets = await db.select().from(curriculumItems).where(inArray(curriculumItems.id, [only]));
  } else {
    // Church passages go first, so a Sunday-morning run has them ready before anything else.
    groups = await churchGroups();
    const church = groups.flatMap((g) => g.items);
    regular = (await computeTargets()).filter((r) => !church.some((c) => c.id === r.id));
    targets = [...church, ...regular];
  }
  log("targets:", targets.map((t) => `${t.id}:${t.passageRef}`).join(", "));

  // A film that fails once (voice server hiccup, Claude drift) gets a second try at the end of the
  // same run instead of waiting a whole night — by then it may already have been read without
  // pictures (사사기 8장, 2026-12-07: "앞으로는 이렇게 누락되는 일 없게").
  const retry: CurriculumItem[] = [];
  const drawn: CurriculumItem[] = [];
  for (const item of targets) {
    try {
      if (await makeFilm(item, allowClaude, dry, force)) drawn.push(item);
    } catch (e) {
      retry.push(item);
      log(`FAILED  ${item.passageRef}:`, e instanceof Error ? e.message : e);
    }
    // A church notice goes out as soon as its films are done, not after the whole night.
    for (const g of groups) {
      if (item.id === g.items[g.items.length - 1]?.id && !retry.some((r) => g.items.includes(r))) await tellChurch(g, dry);
    }
  }
  const failedItems: CurriculumItem[] = [];
  for (const item of retry) {
    log(`retry   ${item.passageRef}`);
    try {
      if (await makeFilm(item, allowClaude, dry, force)) drawn.push(item);
    } catch (e) {
      failedItems.push(item);
      log(`FAILED  ${item.passageRef} (again):`, e instanceof Error ? e.message : e);
    }
  }
  if (!only) {
    for (const g of groups) await tellChurch(g, dry);
    await purge(targets.map((t) => t.id), dry);
    await tellFilms(regular, drawn, failedItems, dry);
  }
  process.exit(failedItems.length ? 1 : 0);
}

// ---------- the bell ----------

async function readyIds(items: CurriculumItem[]): Promise<Set<number>> {
  if (!items.length) return new Set();
  const rows = await db
    .select({ id: films.curriculumItemId })
    .from(films)
    .where(and(inArray(films.curriculumItemId, items.map((i) => i.id)), eq(films.status, "ready")));
  return new Set(rows.map((r) => r.id));
}

const ko = (it: CurriculumItem) => formatPassageRefKorean(it.passageRef);
const span = (list: CurriculumItem[]) => (list.length > 1 ? `${ko(list[0])} ~ ${ko(list[list.length - 1])}` : ko(list[0]));

// "일요일 아침에 디사이플 해당설교 구절 말씀 됐는지" — once per week per service.
async function tellChurch({ week, items }: ChurchGroup, dry: boolean) {
  if (dry || week.notifiedAt || !items.length) return;
  const ready = await readyIds(items);
  const allFilmed = items.every((c) => ready.has(c.id));
  const today = dateStringInTimezone("America/Los_Angeles");
  const ordinary = week.church === "ordinary";
  const when = week.sundayDate === today ? "오늘" : week.sundayDate > today ? "이번 주일" : "지난 주일";
  await notify(await churchAudienceProfileIds(), {
    kind: ordinary ? "ordinary" : "disciple",
    title: ordinary ? `🎧 Ordinary 설교 본문 영상이 준비됐어요` : `⛪ ${when} 디사이플 말씀이 준비됐어요`,
    body:
      `${week.passageLabel}${ordinary ? (week.preacher ? ` · ${week.preacher}` : "") : ` · ${week.sermonTitle}`}` +
      (allFilmed
        ? ordinary
          ? "\n영상으로 본문을 보고 설교를 들어 보세요."
          : "\n영상으로 미리 보고 예배 드리세요."
        : "\n영상은 아직이라, 본문·배경·적용을 글로 먼저 볼 수 있어요."),
    url: ordinary ? "/church#ordinary" : "/church",
  }).catch((e) => log("  notify failed", String(e)));
  await db.update(churchWeeks).set({ notifiedAt: new Date() }).where(eq(churchWeeks.id, week.id));
  week.notifiedAt = new Date();
  log(`told    church ${week.sundayDate} (${allFilmed ? "filmed" : "text only"})`);
}

// "아침에 그림 끝났으면 오늘 어디부터 어디까지 그려졌는지. 몇일치 현재 available 한지" — only on mornings
// something was drawn or failed.
async function tellFilms(regular: CurriculumItem[], drawn: CurriculumItem[], failed: CurriculumItem[], dry: boolean) {
  const newRegular = drawn.filter((d) => regular.some((r) => r.id === d.id));
  const failedRegular = failed.filter((d) => regular.some((r) => r.id === d.id));
  if (dry || (!newRegular.length && !failedRegular.length)) return;
  const profileId = await operatorProfileId();
  if (!profileId) return;
  const ready = await readyIds(regular);
  const readyList = regular.filter((r) => ready.has(r.id));
  const lines = [
    newRegular.length ? `새로 그린 영상: ${span(newRegular)} (${newRegular.length}편)` : null,
    readyList.length ? `지금 볼 수 있는 영상: ${readyList.length}일치 (${span(readyList)})` : "지금 볼 수 있는 영상이 없어요.",
    failedRegular.length ? `못 그린 것: ${failedRegular.map(ko).join(", ")} — 내일 새벽에 다시 해요.` : null,
  ].filter(Boolean);
  await notify([profileId], {
    kind: "film",
    title: newRegular.length ? `🎬 오늘 그림 완료 · ${span(newRegular)}` : "🎬 오늘 그림을 다 못 그렸어요",
    body: lines.join("\n"),
    url: "/",
  }).catch((e) => log("  notify failed", String(e)));
  log(`told    films (${newRegular.length} new, ${readyList.length} ready)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
