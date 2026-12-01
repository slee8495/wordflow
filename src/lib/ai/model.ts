// Cheaper model for the lazily-generated daily content (theme/summary/background/message —
// structured writing, doesn't need frontier reasoning).
export const MODEL = "anthropic/claude-haiku-4.5";

// Routed through AI Gateway's speech.() helper, not a plain model id string. Grok's "iris" is
// Brownie's voice (sl_strength); the reader picked it over Gemini's Aoede on 2026-12-01 (in
// Storyflow, and asked for the same voice here). Grok ignores performance prompts — acting comes
// from speech tags in the text (src/lib/ai/speechTags.ts). It returns MP3 directly.
export const SPEECH_MODEL_ID = "spacexai/grok-tts";
export const SPEECH_VOICE = "iris";
