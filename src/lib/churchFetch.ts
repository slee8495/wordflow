// Mac-only: reading disciplecc.org pages and files the way the loop does. The church site's
// firewall answers 406 to clients that don't look like a browser; a plain fetch with a Safari-like
// UA gets through (2026-12), and a throwaway headless Chrome is the fallback for pages.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CHURCH_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15 Wordflow/1.0";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export async function fetchChurchPage(url: string, looksRight: (html: string) => boolean = () => true): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": CHURCH_UA, "Accept-Language": "ko,en;q=0.8" } }).catch(() => null);
  if (res?.ok) {
    const html = await res.text();
    if (looksRight(html)) return html;
  }
  // Chrome: own throwaway profile, quits by itself after printing the page (CONTROL_TOWER.md 5).
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "wordflow-chrome-"));
  try {
    const out = spawnSync(
      CHROME,
      ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, "--dump-dom", url],
      { encoding: "utf8", timeout: 90_000, maxBuffer: 20 * 1024 * 1024 },
    );
    if (out.status !== 0 || !out.stdout) throw new Error(`page ${res?.status ?? "fetch failed"}, chrome ${out.status}`);
    return out.stdout;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

export async function fetchChurchFile(url: string, referer: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { "User-Agent": CHURCH_UA, Referer: referer } });
  if (!res.ok) throw new Error(`file ${res.status}: ${url}`);
  return Buffer.from(await res.arrayBuffer());
}
