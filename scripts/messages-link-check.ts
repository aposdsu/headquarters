// Reads real websites through the previews' copy of the messages service, one
// read for each, and prints what each gave as a table. Started by hand from the
// `messages-link-check` workflow, which holds the previews' secret. Never the
// live copy: `previewOnly` refuses any other address before a call is made.
//
//   node scripts/messages-link-check.ts
//
// Reads from the environment: MESSAGES_URL (the previews' copy), the secret
// under MESSAGES_SECRET_DEV, optional PAGES ("name | address" per line) and
// ECHO_PAGE (an address of a page whose title shows the headers it was asked
// with). The secret is never printed.

import { appendFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import {
  allow,
  command,
  Tab,
  type Person,
} from "../workers/messages/load/people.ts";

export type Page = { name: string; url: string };
export type Card = { site: string; title: string; video: boolean };
export type Row = Page & { card?: Card | null; failed?: string };

const PREVIEWS = "app-messages-dev";
const ANSWER_MS = 15_000;

/** Pages anyone can open, none of them private or the chapter's own. */
export const DEFAULT_PAGES: readonly Page[] = [
  { name: "Zoom", url: "https://zoom.us/" },
  { name: "Google Meet", url: "https://meet.google.com/landing" },
  {
    name: "Google Doc nobody shared",
    url: "https://docs.google.com/document/d/1/edit",
  },
  {
    name: "Google Maps",
    url: "https://www.google.com/maps/place/San+Diego+State+University",
  },
  { name: "YouTube", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
  { name: "Instagram profile", url: "https://www.instagram.com/instagram/" },
  { name: "Google Forms", url: "https://docs.google.com/forms/d/e/1/viewform" },
  { name: "Facebook", url: "https://www.facebook.com/facebook" },
  { name: "TikTok", url: "https://www.tiktok.com/@tiktok" },
];

/** The previews' copy's address, or an error for anything else. */
export function previewOnly(address: string): string {
  const url = URL.parse(address);
  if (
    url?.protocol !== "https:" ||
    !new RegExp(`^${PREVIEWS}\\.[a-z0-9-]+\\.workers\\.dev$`).test(url.hostname)
  )
    throw new Error(
      `Only the previews' copy (${PREVIEWS}) may be read through. Set MESSAGES_URL to its https address.`,
    );
  return url.origin;
}

/** Lines of "name | address". Each address once, so no site is read twice. */
export function parsePages(text: string): Page[] {
  const pages = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const cut = line.indexOf("|");
      const name = line.slice(0, cut).trim();
      const url = line.slice(cut + 1).trim();
      if (cut < 0 || !name || !/^https:\/\/\S+$/.test(url))
        throw new Error(`"${line}" isn't "name | https://address".`);
      return { name, url };
    });
  if (new Set(pages.map(({ url }) => url)).size !== pages.length)
    throw new Error("An address is listed twice. Each is read once.");
  return pages;
}

/** What a page that echoes its request's headers says `CF-Worker` is. */
export function cfWorkerIn(title: string | null): string | null {
  return /cf-worker\W+([^\s;,]+)/i.exec(title ?? "")?.[1] ?? null;
}

const cell = (text: string) =>
  text.replaceAll("|", "\\|").replaceAll("\n", " ");

export function tableOf(rows: readonly Row[]): string {
  const lines = rows.map(({ name, url, card, failed }) => {
    const gave = failed
      ? `no card: ${failed}`
      : card
        ? `${card.video ? "video card" : "card"}: ${card.title} (${card.site})`
        : "plain link";
    return `| ${cell(name)} | ${cell(url)} | ${cell(gave)} |`;
  });
  return [
    "| Page | Address | What it gave |",
    "| --- | --- | --- |",
    ...lines,
  ].join("\n");
}

async function main(env: Record<string, string | undefined>): Promise<string> {
  const address = previewOnly(env.MESSAGES_URL ?? "");
  const secret = env.MESSAGES_SECRET_DEV;
  if (!secret) throw new Error("MESSAGES_SECRET_DEV isn't set.");
  const pages = env.PAGES?.trim() ? parsePages(env.PAGES) : [...DEFAULT_PAGES];
  const echo = env.ECHO_PAGE?.trim();
  const reads: Page[] = parsePages(
    [...pages, ...(echo ? [{ name: "Header echo", url: echo }] : [])]
      .map(({ name, url }) => `${name} | ${url}`)
      .join("\n"),
  );

  const who: Person = { memberId: crypto.randomUUID(), name: "Link Check" };
  const call = async (name: string, about: string, body: object) => {
    const { signCall } = await import("../lib/messages/sign.ts");
    const path = `/v1/${name}s/${about}`;
    const text = JSON.stringify(body);
    const answer = await fetch(address + path, {
      method: "PUT",
      body: text,
      headers: {
        "User-Agent": "app-hq",
        ...(await signCall(
          { current: secret },
          { method: "PUT", path, body: text },
          Date.now(),
        )),
      },
    });
    if (!answer.ok) throw new Error(`The service answered ${answer.status}.`);
  };
  await allow({ call } as never, [who]);
  const tab = await Tab.open({ address, secret } as never, who);
  const rows: Row[] = [];
  for (const page of reads) {
    const event = await Promise.race([
      tab.ask(command("read-link", { address: page.url })),
      wait(ANSWER_MS).then(() => null),
    ]);
    if (event?.type === "link") rows.push({ ...page, card: event.card });
    else
      rows.push({
        ...page,
        failed: event ? `refused (${event.type})` : "no answer in 15 seconds",
      });
  }
  tab.close();

  const echoed = echo ? rows.at(-1) : undefined;
  const value = echoed?.card ? cfWorkerIn(echoed.card.title) : null;
  return [
    tableOf(rows),
    "",
    echo
      ? `CF-Worker: ${value ?? "not shown by the echo page's title"}`
      : "CF-Worker: no echo page was given.",
  ].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.env)
    .then((text) => {
      console.log(text);
      if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : "It failed.");
      process.exitCode = 1;
    });
}
