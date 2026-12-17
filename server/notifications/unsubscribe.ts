import { createHmac, timingSafeEqual } from "node:crypto";
import { now } from "../clock.ts";
import { appUrl } from "../jobs/qstash.ts";
import { SETTING_IDS, type SettingKind } from "./kinds.ts";

// The "Turn off these emails" link: it names a member and a kind, signed so
// nobody can make one for someone else, and works signed out. Nothing is
// stored, so an email costs no database write for its link.

const WORKS_FOR_SECONDS = 365 * 24 * 60 * 60;

export function unsubscribeToken(
  memberId: string,
  kind: SettingKind,
  issuedAt: Date = now(),
): string {
  const data = Buffer.from(
    `${memberId}.${kind}.${Math.floor(issuedAt.getTime() / 1000)}`,
  ).toString("base64url");
  return `${data}.${sign(data)}`;
}

/** Who and what a link is for, or null when it was changed or is too old. */
export function readUnsubscribeToken(
  token: string,
): { memberId: string; kind: SettingKind } | null {
  const [data, signature, extra] = token.split(".");
  if (!data || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(data));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  const [memberId, name, issued] = Buffer.from(data, "base64url")
    .toString()
    .split(".");
  const kind = SETTING_IDS.find((id) => id === name);
  const age = now().getTime() / 1000 - Number(issued);
  if (!memberId || !kind || !(age <= WORKS_FOR_SECONDS)) return null;
  return { memberId, kind };
}

/** The page the email's footer links to, and where the mail app's one click goes. */
export function unsubscribeUrls(memberId: string, kind: SettingKind) {
  const page = appUrl(`/unsubscribe/${unsubscribeToken(memberId, kind)}`);
  return { url: page, oneClickUrl: `${page}/one-click` };
}

function sign(data: string): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) {
    throw new Error(
      "BETTER_AUTH_SECRET is not set, so unsubscribe links can't be signed.",
    );
  }
  return createHmac("sha256", secret)
    .update(`unsubscribe:${data}`)
    .digest("base64url");
}
