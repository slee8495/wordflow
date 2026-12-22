"use client";

import { splitIntoChunks } from "@/lib/speak";

// Shared by the Today tab and the 교회 tab, so a Sunday passage reads exactly like a Today reading.

export type SpeakState = "loading" | "playing" | "paused";

// Renders text as per-sentence spans, highlighting the one currently being read aloud when this
// section is the active speaker. Clicking a sentence jumps playback to it.
export function HighlightedText({
  text,
  isActiveSection,
  activeChunkIndex,
  onSentenceClick,
}: {
  text: string;
  isActiveSection: boolean;
  activeChunkIndex: number | null;
  onSentenceClick: (index: number) => void;
}) {
  const chunks = splitIntoChunks(text);
  return (
    <p className="text-sm leading-relaxed whitespace-pre-line">
      {chunks.map((chunk, i) => (
        <span
          key={i}
          role="button"
          tabIndex={0}
          onClick={() => onSentenceClick(i)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSentenceClick(i);
            }
          }}
          className={
            isActiveSection && i === activeChunkIndex
              ? "cursor-pointer rounded bg-[var(--clay-deep)] font-semibold text-[var(--paper-raised)] transition-colors"
              : "cursor-pointer transition-colors hover:bg-[var(--clay-tint)]"
          }
        >
          {chunk}
          {i < chunks.length - 1 ? " " : ""}
        </span>
      ))}
    </p>
  );
}

export function Section({
  title,
  subtitle,
  children,
  onSpeak,
  speakState,
  onPauseToggle,
  onStop,
}: {
  title: string;
  subtitle?: string | null;
  children: React.ReactNode;
  onSpeak?: () => void;
  speakState?: SpeakState | null;
  onPauseToggle?: () => void;
  onStop?: () => void;
}) {
  return (
    <section className="rounded-xl border border-[var(--line)] bg-[var(--paper-raised)] p-4 shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-[var(--ink-soft)]">
          {title}
          {subtitle && <span className="ml-2 font-normal text-[var(--ink-soft)] opacity-70">{subtitle}</span>}
        </h2>
        {onSpeak &&
          (!speakState ? (
            <button onClick={onSpeak} className="text-base" aria-label={`Listen to ${title}`}>
              🔊
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={onPauseToggle}
                disabled={speakState === "loading"}
                className="text-base disabled:opacity-50"
                aria-label={speakState === "paused" ? `Resume ${title}` : `Pause ${title}`}
              >
                {speakState === "loading" ? "…" : speakState === "paused" ? "▶️" : "⏸️"}
              </button>
              <button onClick={onStop} className="text-base" aria-label={`Stop ${title}`}>
                ⏹️
              </button>
            </div>
          ))}
      </div>
      {children}
    </section>
  );
}
