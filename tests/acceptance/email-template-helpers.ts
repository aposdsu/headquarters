// Builds a message with the app's own builder and reads it back the way a mail
// app would. Not a test file.
import { vi } from "vitest";
import { readMessage } from "../support/mail-reading.ts";
import { accountSetting } from "../support/google-accounts.ts";

export const SITE = "https://hq.example.test";
export const APP = "APO SDSU App";
export const CHAPTER = "Alpha Phi Omega";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

export type Mail = {
  kind: string;
  to: { address: string; name?: string };
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  unsubscribe?: { url: string };
  footer?: string;
  heading?: string;
  preheader?: string;
  action?: { label: string; url: string };
  align?: "auto" | "center" | "left";
};

export const mail = (extra: Partial<Mail> = {}): Mail => ({
  kind: "test",
  to: { address: "pat@example.test", name: "Pat Member" },
  subject: "Your weekly update",
  text: "Plain words for Pat.",
  html: "<p>Simple words for Pat.</p>",
  ...extra,
});

export function stubEnvironment() {
  vi.stubEnv("BETTER_AUTH_URL", SITE);
  for (const [name, value] of Object.entries(
    accountSetting("sending", "notifications@example.test", "1//0g-token"),
  ))
    vi.stubEnv(name, value);
}

/** A database with the chapter's name and app name set. */
export async function chapterDb() {
  const { createTestDb } = await load("tests/support/db.ts");
  const { chapterSettings } = await load("server/db/schema.ts");
  const t = await createTestDb();
  await t.db.insert(chapterSettings).values([
    { name: "name", value: CHAPTER },
    { name: "appName", value: APP },
  ]);
  return t;
}

/** The message as the recipient's mail app gets it. */
export async function built(db: unknown, email: Mail) {
  const { buildMessage } = await load("server/email/send.ts");
  const buffer: Buffer = await buildMessage(db, email);
  return readMessage(JSON.stringify({ raw: buffer.toString("base64url") }));
}

/** HTML as the reader sees it: no tags, no comments, entities undone. */
export function visible(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:zwnj|zwj|nbsp|#847|#8203|#xAD|shy);?/gi, " ")
    .replace(/&middot;/g, "\u00b7")
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Anchors in the HTML that point at `url`: their text, as read. */
export function linkTexts(html: string, url: string): string[] {
  const href = escaped(url.replaceAll("&", "&amp;"));
  const plain = escaped(url);
  return [
    ...html.matchAll(
      new RegExp(
        `<a\\s[^>]*href="(?:${href}|${plain})"[^>]*>([\\s\\S]*?)</a>`,
        "gi",
      ),
    ),
  ].map((m) => visible(m[1]));
}

/** The logo images in the HTML. */
export const logos = (html: string) =>
  [...html.matchAll(/<img\s[^>]*>/gi)]
    .map((m) => m[0])
    .filter((tag) => /mark-96\.png/.test(tag));

/** The text-align that applies at the last `marker` (the visible copy, after any title or preview text): the nearest one written before it. */
export function alignAt(html: string, marker: string): string | undefined {
  const at = html.lastIndexOf(marker);
  if (at < 0) return undefined;
  const before = [...html.slice(0, at).matchAll(/text-align:\s*(\w+)/gi)];
  return before.at(-1)?.[1].toLowerCase();
}
