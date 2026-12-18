import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import { groupEmails, members } from "../db/schema.ts";
import type { GoogleDeps } from "../google/client.ts";
import { andList, audienceNames, groupEmailKey } from "../group-email.ts";
import type { Handlers } from "../jobs/outbox.ts";
import { memberName, shownFirstName } from "../members/name.ts";
import { escapeHtml, sendEmails, type Email } from "./send.ts";

// The copies of a group email: one per member, from HQ's sending account, with
// their first name filled in and replies going to the officer who wrote it.
// Group emails aren't a notification kind, so they carry no unsubscribe link.

export const GROUP_EMAIL_KIND = "group-email";

/** The email's id, and the members it goes to, fixed when it was sent. */
export const groupEmailPayload = z.object({
  id: z.uuid(),
  memberIds: z.array(z.uuid()),
});

const FIRST_NAME = /\{first name\}/g;

// The editor's elements in the email's own styles, inline, as mail apps need.
const STYLES: Record<string, string> = {
  p: "margin:0 0 16px",
  h3: "margin:0 0 16px;font-size:20px;line-height:28px;font-weight:600",
  ul: "margin:0 0 16px;padding-left:24px",
  ol: "margin:0 0 16px;padding-left:24px",
  table: "margin:0 0 16px;border-collapse:collapse",
  th: "border:1px solid #D1D9E0;padding:4px 8px;text-align:left",
  td: "border:1px solid #D1D9E0;padding:4px 8px",
  img: "max-width:100%;height:auto",
  a: "color:#0969DA;text-decoration:underline",
};

/** The saved message's HTML with the email's styles on each element. */
export function emailHtml(body: string): string {
  return body.replace(
    /<(p|h3|ul|ol|table|th|td|img|a)(?=[\s>])/g,
    (tag, name: string) => `${tag} style="${STYLES[name]}"`,
  );
}

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

const attribute = (tag: string, name: string) =>
  decode(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "");

/**
 * The saved message as plain text: list items as "- ", links as their text
 * then the address in brackets, images as their description.
 */
export function emailText(body: string): string {
  return decode(
    body
      .replace(/<a\s[^>]*>([\s\S]*?)<\/a>/g, (whole, text: string) => {
        const href = attribute(whole, "href");
        return href ? `${text} (${href})` : text;
      })
      .replace(/<img\s[^>]*>/g, (tag) => attribute(tag, "alt"))
      .replace(/<br>/g, "\n")
      .replace(/<li>/g, "- ")
      .replace(/<\/(li|tr)>/g, "\n")
      .replace(/<\/(th|td)>/g, "  ")
      .replace(/<\/(p|h3|ul|ol|table)>/g, "\n\n")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** One member's copy. */
export function groupEmailCopy(input: {
  to: { name: string; address: string; firstName: string };
  subject: string;
  body: string;
  sender: { name: string; firstName: string; email: string | null } | null;
  audience: string[];
  app: string;
}): Email {
  const { to, subject, body, sender, audience, app } = input;
  const reach = sender ? `Reply to reach ${sender.firstName}.` : "";
  const footer = [
    `${sender?.name ?? "An officer"} sent this${
      audience.length ? ` to ${andList(audience)}` : ""
    } through ${app}.`,
    reach,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    kind: GROUP_EMAIL_KIND,
    to: { name: to.name, address: to.address },
    subject,
    // A function, so a "$" in a name is never read as a replacement pattern.
    html: emailHtml(body).replace(FIRST_NAME, () => escapeHtml(to.firstName)),
    text: emailText(body).replace(FIRST_NAME, () => to.firstName),
    ...(sender?.email
      ? { replyTo: `"${sender.name.replace(/["\\]/g, "")}" <${sender.email}>` }
      : {}),
    footer,
  };
}

/**
 * Sends one group email's copies. They all go under one job key, so a retry
 * skips everyone already emailed; members removed since it was sent get none.
 */
export function groupEmailHandlers(
  deps: { google?: GoogleDeps } = {},
): Handlers {
  return {
    [GROUP_EMAIL_KIND]: async ({ payload, db }) => {
      const { id, memberIds } = groupEmailPayload.parse(payload);
      const emails = await groupEmailCopies(db, id, memberIds);
      await sendEmails({ db, jobKey: groupEmailKey(id), emails }, deps.google);
    },
  };
}

async function groupEmailCopies(
  db: Database,
  id: string,
  memberIds: string[],
): Promise<Email[]> {
  const [row] = await db
    .select({
      subject: groupEmails.subject,
      body: groupEmails.body,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      email: members.email,
    })
    .from(groupEmails)
    .leftJoin(members, eq(members.id, groupEmails.sentByMemberId))
    .where(eq(groupEmails.id, id));
  if (!row || memberIds.length === 0) return [];
  // The sender's account can be deleted since; the email keeps going out.
  const named =
    row.firstName === null
      ? null
      : { ...row, firstName: row.firstName, lastName: row.lastName ?? "" };
  const sender = named && {
    name: memberName(named),
    firstName: shownFirstName(named),
    email: named.email,
  };
  const audience = (await audienceNames(db, [id])).get(id)!;
  const app = appName(await getChapterSettings(db));
  const to = await db
    .select({
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      email: members.email,
    })
    .from(members)
    .where(and(inArray(members.id, memberIds), isNull(members.removedAt)));
  return to.flatMap((m) =>
    m.email
      ? [
          groupEmailCopy({
            to: {
              name: memberName(m),
              address: m.email,
              firstName: shownFirstName(m),
            },
            subject: row.subject,
            body: row.body,
            sender,
            audience,
            app,
          }),
        ]
      : [],
  );
}
