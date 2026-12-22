"use client";

import { useEffect, useState } from "react";
import { formatPassageRefEnglish, formatPassageRefKorean } from "@/lib/passageRef";
import type { ChurchPassage } from "@/db/schema";
import { FilmPlayer, type Film } from "../FilmPlayer";
import { HighlightedText, Section } from "../ReadingSections";
import { usePlayback } from "../PlaybackProvider";
import { useUiLanguage } from "../UiLanguageProvider";
import { useUser } from "../UserProvider";
import { AuthScreen } from "../AuthScreen";
import { LandingScreen } from "../LandingScreen";

// 교회 tab (2026-12-21 user): Sunday morning, open this and the 디사이플교회 sermon passage plays as a
// film, with 배경 and 적용 underneath exactly as on Today — "미리 말씀을 읽어보고 예배로 들어갈 수가
// 있거든". Below it, the newest Ordinary (EM) sermon and worship video.

type Week = {
  sundayDate: string;
  sermonTitle: string;
  preacher: string | null;
  passageLabel: string;
  sourceUrl: string | null;
  passages: ChurchPassage[];
};
type Media = { videoId: string; title: string; url: string; publishedAt: string | null } | null;
type ChurchData = { week: Week | null; ordinary: { sermon: Media; worship: Media; week: Week | null } };

const sid = (itemId: number, part: string) => `church-${itemId}-${part}`;

function dateLabel(ymd: string, lang: "ko" | "en") {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "ko" ? "ko-KR" : "en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function PassageBlock({ p, lang }: { p: ChurchPassage; lang: "ko" | "en" }) {
  const { sourceId, speakState, activeChunkIndex, playText, pause, resume, stop } = usePlayback();
  const [film, setFilm] = useState<Film | null>(null);
  const [view, setView] = useState<"verses" | "story">("story");
  const c = p.content;
  const pick = (en: string | null, ko: string) => (lang === "en" ? (en ?? ko) : ko);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/film?item=${p.curriculumItemId}`)
      .then((res) => (res.ok ? res.json() : { film: null }))
      .then(({ film }: { film: Film | null }) => {
        if (!cancelled) setFilm(film);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [p.curriculumItemId]);

  const speak = (part: string, label: string, text: string | null, start?: number) => {
    if (text?.trim()) playText(sid(p.curriculumItemId, part), label, text, start, lang);
  };
  const stateOf = (part: string) => (sourceId === sid(p.curriculumItemId, part) ? speakState : null);
  const toggle = () => (speakState === "paused" ? resume() : pause());

  const context = pick(c.historicalContextEn, c.historicalContext);
  const message = pick(c.personalMessageEn, c.personalMessage);
  const passage =
    lang === "en" ? c.passageTextEn : view === "story" ? (c.passageTextKoStory ?? c.passageTextKoVerses) : (c.passageTextKoVerses ?? c.passageTextKoStory);
  const range = lang === "en" ? formatPassageRefEnglish(p.passageRef) : formatPassageRefKorean(p.passageRef);
  const contextTitle = lang === "en" ? "Background" : "배경 설명";
  const messageTitle = lang === "en" ? "For today" : "적용";
  const passageTitle = lang === "en" ? "Passage" : "본문";

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl bg-[var(--clay-deep)] px-4 py-3 text-[var(--paper-raised)]">
        <p className="text-xs opacity-80">{range}</p>
        <h2 className="text-lg font-semibold">{pick(c.themeEn, c.theme)}</h2>
      </div>

      {film && lang === "ko" ? (
        <FilmPlayer film={film} vttUrl={`/api/film/vtt?item=${p.curriculumItemId}`} onPlay={stop} pause={speakState === "playing"} />
      ) : (
        passage && (
          <Section
            title={passageTitle}
            subtitle={range}
            onSpeak={() => speak("passage", passageTitle, passage)}
            speakState={stateOf("passage")}
            onPauseToggle={toggle}
            onStop={stop}
          >
            {lang === "ko" && (
              <div className="mb-2 flex gap-1.5">
                {(["story", "verses"] as const).map((v) => (
                  <button
                    key={v}
                    onClick={() => setView(v)}
                    className={`rounded-full px-2.5 py-1 text-xs ${
                      view === v ? "bg-[var(--clay-deep)] text-[var(--paper-raised)]" : "bg-[var(--clay-tint)] text-[var(--ink-soft)]"
                    }`}
                  >
                    {v === "story" ? "이야기로" : "절별로"}
                  </button>
                ))}
              </div>
            )}
            <HighlightedText
              text={passage}
              isActiveSection={sourceId === sid(p.curriculumItemId, "passage")}
              activeChunkIndex={activeChunkIndex}
              onSentenceClick={(i) => speak("passage", passageTitle, passage, i)}
            />
            {lang === "ko" && !film && (
              <p className="mt-2 text-xs text-[var(--ink-soft)] opacity-70">
                영상은 새벽 루프가 그리는 중이에요. 준비되면 🔔 로 알려 드려요.
              </p>
            )}
          </Section>
        )
      )}

      <Section
        title={contextTitle}
        onSpeak={() => speak("context", contextTitle, context)}
        speakState={stateOf("context")}
        onPauseToggle={toggle}
        onStop={stop}
      >
        <HighlightedText
          text={context}
          isActiveSection={sourceId === sid(p.curriculumItemId, "context")}
          activeChunkIndex={activeChunkIndex}
          onSentenceClick={(i) => speak("context", contextTitle, context, i)}
        />
      </Section>

      <Section
        title={messageTitle}
        onSpeak={() => speak("message", messageTitle, message)}
        speakState={stateOf("message")}
        onPauseToggle={toggle}
        onStop={stop}
      >
        <HighlightedText
          text={message}
          isActiveSection={sourceId === sid(p.curriculumItemId, "message")}
          activeChunkIndex={activeChunkIndex}
          onSentenceClick={(i) => speak("message", messageTitle, message, i)}
        />
      </Section>
    </div>
  );
}

function VideoCard({ label, media, lang }: { label: string; media: Media; lang: "ko" | "en" }) {
  if (!media) return null;
  return (
    <a
      href={media.url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper-raised)] p-3 shadow-sm hover:border-[var(--clay)]"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`https://i.ytimg.com/vi/${media.videoId}/mqdefault.jpg`}
        alt=""
        className="aspect-video w-32 shrink-0 rounded-lg object-cover"
      />
      <div className="min-w-0">
        <p className="text-xs font-semibold text-[var(--clay-deep)]">{label}</p>
        <p className="text-sm leading-snug text-[var(--ink)]">{media.title}</p>
        {media.publishedAt && (
          <p className="mt-1 text-xs text-[var(--ink-soft)]">
            {new Intl.DateTimeFormat(lang === "en" ? "en-US" : "ko-KR", { month: "long", day: "numeric", timeZone: "America/Los_Angeles" }).format(
              new Date(media.publishedAt),
            )}
          </p>
        )}
      </div>
    </a>
  );
}

export default function ChurchPage() {
  const { status, name, plan, church } = useUser();
  const { uiLang } = useUiLanguage();
  const [data, setData] = useState<ChurchData | null>(null);
  const [error, setError] = useState(false);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!name || !plan?.hasAccess || !church) return;
    fetch("/api/church")
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.json();
      })
      .then((d: ChurchData) => setData(d))
      .catch(() => setError(true));
  }, [name, plan?.hasAccess, church]);

  // Arriving from the bell with #ordinary: scroll there once the content is in.
  useEffect(() => {
    if (data && typeof window !== "undefined" && window.location.hash === "#ordinary") {
      document.getElementById("ordinary")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [data]);

  if (status === "signedOut") return <LandingScreen />;
  if (name === null) return <AuthScreen />;
  // Every label follows the app-language setting (2026-12-21 user: in English, "최신 찬양" stayed Korean).
  const tr = (ko: string, en: string) => (uiLang === "en" ? en : ko);
  if (!church) return <p className="text-sm text-[var(--ink-soft)]">{tr("이 화면은 아직 열려 있지 않아요.", "This page isn't open yet.")}</p>;

  const week = data?.week ?? null;
  const passages = week?.passages ?? [];
  const current = passages[Math.min(index, passages.length - 1)];
  // The church writes its passage in Korean ("요한복음 8:12절"); in English show our own refs.
  const label = (w: Week) =>
    uiLang === "en" && w.passages.length ? w.passages.map((p) => formatPassageRefEnglish(p.passageRef)).join(", ") : w.passageLabel;

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-1">
        <p className="text-xs font-semibold tracking-wide text-[var(--clay-deep)]">
          ⛪ {tr("디사이플교회 주일 말씀", "Disciple Church · Sunday sermon")}
        </p>
        {week ? (
          <>
            <h1 className="text-xl font-semibold text-[var(--ink)]">{week.sermonTitle}</h1>
            <p className="text-sm text-[var(--ink-soft)]">
              {dateLabel(week.sundayDate, uiLang)} · {label(week)}
              {week.preacher ? ` · ${week.preacher}` : ""}
            </p>
          </>
        ) : (
          !error &&
          data && (
            <p className="text-sm text-[var(--ink-soft)]">
              {tr(
                "아직 이번 주일 본문이 없어요. 토요일에 교회 게시판에 올라오면 일요일 새벽에 준비해 둘게요.",
                "No passage for this Sunday yet. Once the church posts it on Saturday, it'll be ready early Sunday morning.",
              )}
            </p>
          )
        )}
        {!data && !error && <p className="text-sm text-[var(--ink-soft)]">{tr("불러오는 중…", "Loading…")}</p>}
        {error && (
          <p className="text-sm text-red-600 dark:text-red-400">
            {tr("불러오지 못했어요. 잠시 뒤 다시 열어 주세요.", "Couldn't load this. Please try again in a moment.")}
          </p>
        )}
      </section>

      {passages.length > 1 && (
        <div className="flex gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--paper-raised)] p-1">
          {passages.map((p, i) => (
            <button
              key={p.curriculumItemId}
              onClick={() => setIndex(i)}
              className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium ${
                i === index ? "bg-[var(--clay-deep)] text-[var(--paper-raised)]" : "text-[var(--ink-soft)] hover:bg-[var(--clay-tint)]"
              }`}
            >
              {uiLang === "en" ? formatPassageRefEnglish(p.passageRef) : formatPassageRefKorean(p.passageRef)}
            </button>
          ))}
        </div>
      )}

      {current && <PassageBlock key={current.curriculumItemId} p={current} lang={uiLang} />}

      {data && (
        <section id="ordinary" className="mt-4 flex scroll-mt-20 flex-col gap-2">
          <p className="text-xs font-semibold tracking-wide text-[var(--clay-deep)]">🎧 Ordinary (EM)</p>
          {data.ordinary.sermon || data.ordinary.worship ? (
            <>
              <VideoCard label={tr("이번 주 설교", "This week's sermon")} media={data.ordinary.sermon} lang={uiLang} />
              {data.ordinary.week && (
                <>
                  <p className="mt-2 text-sm text-[var(--ink-soft)]">
                    {tr("설교 본문", "Sermon passage")} · {label(data.ordinary.week)}
                    {data.ordinary.week.preacher ? ` · ${data.ordinary.week.preacher}` : ""}
                  </p>
                  {data.ordinary.week.passages.map((p) => (
                    <PassageBlock key={p.curriculumItemId} p={p} lang={uiLang} />
                  ))}
                </>
              )}
              <VideoCard label={tr("최신 찬양", "Latest worship")} media={data.ordinary.worship} lang={uiLang} />
            </>
          ) : (
            <p className="text-sm text-[var(--ink-soft)]">
              {tr(
                "일요일 오후부터 새 설교·찬양을 찾아요. 올라오면 🔔 로 알려 드려요.",
                "New sermons and worship are checked from Sunday afternoon. You'll get a 🔔 when they're up.",
              )}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
