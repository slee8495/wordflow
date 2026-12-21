"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useUiLanguage } from "./UiLanguageProvider";
import { useUser } from "./UserProvider";

const TABS = [
  { href: "/", key: "nav.today" },
  { href: "/reading", key: "nav.reading" },
] as const;

export function AppNav() {
  const pathname = usePathname();
  const { t, uiLang } = useUiLanguage();
  const { church } = useUser();

  const tabs: { href: string; label: string }[] = TABS.map((tab) => ({ href: tab.href, label: t(tab.key) }));
  // 교회 (디사이플교회 + Ordinary) — only for the operator and their family plan.
  if (church) tabs.push({ href: "/church", label: uiLang === "en" ? "Church" : "교회" });

  return (
    <nav className="flex gap-1">
      {tabs.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
              active
                ? "bg-[var(--clay-deep)] text-[var(--paper-raised)]"
                : "text-[var(--ink-soft)] hover:text-[var(--ink)]"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
