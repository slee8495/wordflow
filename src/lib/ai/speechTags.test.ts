// npx tsx --test src/lib/ai/speechTags.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripWhisper, validTagged } from "./speechTags";

test("whispers are dropped, words and other tags kept", () => {
  assert.equal(stripWhisper("“<whisper>촛불은 왜?</whisper>” [pause] <soft>난</soft>"), "“촛불은 왜?” [pause] <soft>난</soft>");
});

const ko = "“촛불은 왜?” 데이지가 말했다. “난 항상 놓쳐요.”";

test("tags added, words untouched → accepted", () => {
  assert.ok(validTagged(ko, "“촛불은 왜?” [pause] 데이지가 말했다. “<soft>난 항상 놓쳐요.</soft>”"));
});

test("curly quotes straightened by the tagger → still accepted", () => {
  assert.ok(validTagged(ko, '"촛불은 왜?" [sigh] 데이지가 말했다. "난 항상 놓쳐요."'));
});

test("a changed word → rejected", () => {
  assert.equal(validTagged(ko, "“촛불은 왜?” 데이지가 속삭였다. “난 항상 놓쳐요.”"), false);
});

test("a tag outside the allowed list → rejected", () => {
  assert.equal(validTagged(ko, "“촛불은 왜?” [angry] 데이지가 말했다. “난 항상 놓쳐요.”"), false);
});

test("an unclosed wrapping tag → rejected", () => {
  assert.equal(validTagged(ko, "“<whisper>촛불은 왜?” 데이지가 말했다. “난 항상 놓쳐요.”"), false);
});
