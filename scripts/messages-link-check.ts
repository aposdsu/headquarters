// Reads real websites through the previews' copy of the messages service, one
// read for each, and prints what each gave as a table. Started by hand from the
// `messages-link-check` workflow, which holds the previews' secret. Never the
// live copy: `previewOnly` refuses any other address before a call is made.
//
//   node scripts/messages-link-check.ts
//
// Reads from the environment: MESSAGES_URL (the previews' copy), the secret
// under MESSAGES_SECRET_DEV, optional PAGES ("name | address" per line). The secret is never printed.

import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  CONNECT_PATH,
  offerProtocols,
  readEvent,
} from "../lib/messages/contract.ts";
import { signToken } from "../lib/messages/sign.ts";
import { callMessages } from "../server/messages/service.ts";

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

/** A made-up address for HQ: the service only compares it with the token's. */
const ORIGIN = "https://hq.made-up.test";

async function connect(
  address: string,
  secret: string,
  who: { memberId: string; name: string },
): Promise<WebSocket> {
  const token = await signToken(
    { current: secret },
    { ...who, origin: ORIGIN },
    Date.now(),
  );
  // Node takes headers here, which a browser doesn't.
  const options = {
    protocols: offerProtocols(token),
    headers: { Origin: ORIGIN, "User-Agent": "app-hq" },
  } as unknown as string[];
  const socket = new WebSocket(
    address.replace(/^http/, "ws") + CONNECT_PATH,
    options,
  );
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener(
      "error",
      () => reject(new Error("The service refused the connection.")),
      { once: true },
    );
  });
  return socket;
}

/** One read of one page, or null when nothing comes back in time. */
async function ask(socket: WebSocket, address: string) {
  const requestId = crypto.randomUUID();
  return new Promise<
    NonNullable<ReturnType<typeof readEvent> & { ok: true }>["value"] | null
  >((resolve) => {
    const timer = setTimeout(() => resolve(null), ANSWER_MS);
    socket.addEventListener("message", function listen({ data }) {
      if (data === "pong") return;
      const read = readEvent(String(data));
      if (!read.ok) return;
      const event = read.value;
      if (!("requestId" in event) || event.requestId !== requestId) return;
      clearTimeout(timer);
      socket.removeEventListener("message", listen);
      resolve(event);
    });
    socket.send(JSON.stringify({ type: "read-link", requestId, address }));
  });
}

async function main(env: Record<string, string | undefined>): Promise<string> {
  const address = previewOnly(env.MESSAGES_URL ?? "");
  const secret = env.MESSAGES_SECRET_DEV;
  if (!secret) throw new Error("MESSAGES_SECRET_DEV isn't set.");
  const pages = env.PAGES?.trim() ? parsePages(env.PAGES) : [...DEFAULT_PAGES];
  const reads = parsePages(
    pages.map(({ name, url }) => `${name} | ${url}`).join("\n"),
  );

  const memberId = crypto.randomUUID();
  const name = "Link Check";
  await callMessages({ address, secrets: { current: secret } }, "member", {
    about: memberId,
    body: {
      version: 1,
      name,
      mayUse: true,
      maySend: true,
      showSeen: true,
      showOnline: true,
      blocked: [],
      devices: [],
      push: false,
    },
  });
  const socket = await connect(address, secret, { memberId, name });
  const rows: Row[] = [];
  for (const page of reads) {
    const event = await ask(socket, page.url);
    if (event?.type === "link") rows.push({ ...page, card: event.card });
    else
      rows.push({
        ...page,
        failed: event ? `refused (${event.type})` : "no answer in 15 seconds",
      });
  }
  socket.close(1000);

  return tableOf(rows);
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
