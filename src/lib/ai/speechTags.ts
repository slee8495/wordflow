import { gateway, generateText } from "ai";

// Grok TTS takes no performance prompt (the `instructions` option is ignored — xAI says so in the
// response warnings). The only way to make it act is to put speech tags inside the text itself:
// inline [pause] [long-pause] [laugh] [sigh] [breath], and wrapping <whisper> <slow> <soft>.
// There are no emotion tags (angry, sad…). A cheap model places them per chunk, once — the audio
// is cached in Blob after that, so this runs only on a fresh generation.
// <whisper> is never asked for and is stripped if the tagger adds it anyway: a sudden whisper in
// the middle of a reading sounded wrong (2026-12-08 user: "꼭 한번씩 속삭이면서 읽네").
const TAGGER_MODEL = "anthropic/claude-haiku-4.5";

const INLINE = ["pause", "long-pause", "laugh", "sigh", "breath"];
const WRAPPING = ["whisper", "slow", "soft"];

const TAG_RE = new RegExp(`\\[(?:${INLINE.join("|")})\\]|</?(?:${WRAPPING.join("|")})>`, "g");

const PROMPT =
  "You are directing an audiobook narrator. Add speech tags to the passage below so the dialogue " +
  "is performed, not just read. Allowed tags ONLY:\n" +
  "- inline, placed at a point: [pause] [long-pause] [laugh] [sigh] [breath]\n" +
  "- wrapping a complete phrase: <slow>…</slow> <soft>…</soft>\n" +
  "Rules: never add, remove, reorder or change a single character of the passage — only insert tags. " +
  "Use them sparingly and only where the moment calls for it (a sneer → [laugh], a weary line → " +
  "[sigh] or <slow>, tenderness or fear → <soft>, a beat before a reveal → [pause]). Never " +
  "whisper. Plain narration usually needs nothing. A passage with nothing to perform comes back " +
  "unchanged. Reply with the tagged passage only, no commentary.\n\nPassage:\n";

// Whitespace and quote style don't change what's spoken — and the tagger reliably straightens the
// Korean retellings' curly quotes (“ ” → "), which without this rejected nearly every Korean chunk.
const squash = (s: string) =>
  s.replace(/\s+/g, "").replace(/[“”„‟″]/g, '"').replace(/[‘’‚‛′]/g, "'");

// The words must come back exactly as given — a tagger that "fixes" a sentence would put words
// in the narrator's mouth that aren't on the page. Anything off and the plain text is spoken.
export function validTagged(original: string, tagged: string): boolean {
  if (squash(tagged.replace(TAG_RE, "")) !== squash(original)) return false;
  for (const tag of WRAPPING) {
    const opens = tagged.split(`<${tag}>`).length - 1;
    const closes = tagged.split(`</${tag}>`).length - 1;
    if (opens !== closes) return false;
  }
  return true;
}

// "whisper" stays in WRAPPING so a reply that uses it still validates — then it's removed here.
export const stripWhisper = (s: string) => s.replace(/<\/?whisper>/g, "");

export async function addSpeechTags(text: string): Promise<string> {
  try {
    const { text: tagged } = await generateText({
      model: gateway(TAGGER_MODEL),
      prompt: PROMPT + text,
      temperature: 0,
      abortSignal: AbortSignal.timeout(10_000),
    });
    const out = tagged.trim();
    return validTagged(text, out) ? stripWhisper(out) : text;
  } catch {
    // Tagging is polish — a failure still reads the passage, just without the acting.
    return text;
  }
}
