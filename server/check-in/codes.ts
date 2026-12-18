import { createHmac, timingSafeEqual } from "node:crypto";

// The check-in code on the organiser's screen. It changes every 20 seconds
// and is signed with the event's own secret key, which never leaves the
// server, so nobody can make one up or change the event or time it carries.
// A code stays valid for 10 seconds after the next one shows, so a member
// mid-scan isn't refused; after that a photo of it no longer works.
//
// Scanning a code gives the member a pass: proof, signed the same way, that
// this member scanned a fresh code at this moment. It lets them take their
// time over the location prompt, and is no use to anyone else.

export const CODE_STEP_MS = 20_000;
export const CODE_GRACE_MS = 10_000;
/** How long a member has after scanning to share their location. */
export const PASS_MS = 3 * 60_000;

const MAC_BYTES = 12;

function mac(key: string, ...parts: (string | number)[]): Buffer {
  return createHmac("sha256", key)
    .update(parts.join("|"))
    .digest()
    .subarray(0, MAC_BYTES);
}

function uuidBytes(id: string): Buffer {
  return Buffer.from(id.replaceAll("-", ""), "hex");
}

function uuidFrom(bytes: Buffer): string {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The 20-second step a moment falls in. */
export function codeStep(at: Date): number {
  return Math.floor(at.getTime() / CODE_STEP_MS);
}

/** When the code for this moment gives way to the next. */
export function nextCodeAt(at: Date): Date {
  return new Date((codeStep(at) + 1) * CODE_STEP_MS);
}

/** The code for this event at this moment, safe to put in a link. */
export function makeCode(eventId: string, key: string, at: Date): string {
  const step = codeStep(at);
  const stepBytes = Buffer.alloc(4);
  stepBytes.writeUInt32BE(step);
  return Buffer.concat([
    uuidBytes(eventId),
    stepBytes,
    mac(key, "code", eventId, step),
  ]).toString("base64url");
}

/** The event a code says it's for, before it's checked. Null when it isn't a code at all. */
export function readCode(
  code: string,
): { eventId: string; step: number } | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return null;
  const bytes = Buffer.from(code, "base64url");
  // The last character carries two spare bits that decoding ignores, so one
  // code has several spellings; only the one HQ wrote counts.
  if (bytes.toString("base64url") !== code) return null;
  return {
    eventId: uuidFrom(bytes.subarray(0, 16)),
    step: bytes.readUInt32BE(16),
  };
}

export type CodeCheck = "valid" | "expired" | "forged";

/** Whether the code was signed with this event's key, and is the current one or the one just before it. */
export function checkCode(code: string, key: string, at: Date): CodeCheck {
  const read = readCode(code);
  if (!read) return "forged";
  const given = Buffer.from(code, "base64url").subarray(20);
  if (!timingSafeEqual(given, mac(key, "code", read.eventId, read.step))) {
    return "forged";
  }
  const current = codeStep(at);
  // Only HQ signs codes, so the next step's code can only come from a server
  // whose clock runs a moment ahead of this one's.
  if (read.step === current || read.step === current + 1) return "valid";
  const intoStep = at.getTime() - current * CODE_STEP_MS;
  if (read.step === current - 1 && intoStep < CODE_GRACE_MS) return "valid";
  return "expired";
}

// The same code to type, for members who can't scan it: six characters,
// leaving out the ones that read alike (0 and O, 1 and I).
const TYPED = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

type Coded = { id: string; key: string };

/**
 * Each event's code to type for a 20-second step. A typed code alone says
 * which event it's for, so no two events get the same one: whichever comes
 * later in the list draws again.
 */
export function typedCodes(
  events: readonly Coded[],
  step: number,
): Map<string, string> {
  const codes = new Map<string, string>();
  const taken = new Set<string>();
  for (const { id, key } of events) {
    let code = "";
    for (let draw = 0; !code || taken.has(code); draw++) {
      code = [...mac(key, "typed", id, step, draw).subarray(0, 6)]
        .map((byte) => TYPED[byte % TYPED.length])
        .join("");
    }
    taken.add(code);
    codes.set(id, code);
  }
  return codes;
}

/** The event whose current code, or the one just before it, a member typed. */
export function matchTypedCode(
  typed: string,
  events: readonly Coded[],
  at: Date,
): string | null {
  const given = typed.replace(/\s/g, "").toUpperCase();
  const current = codeStep(at);
  const steps = [current, current + 1];
  if (at.getTime() - current * CODE_STEP_MS < CODE_GRACE_MS) {
    steps.push(current - 1);
  }
  for (const step of steps) {
    for (const [id, code] of typedCodes(events, step)) {
      if (code === given) return id;
    }
  }
  return null;
}

/** A member's pass after scanning a valid code. */
export function makePass(
  eventId: string,
  memberId: string,
  key: string,
  scannedAt: Date,
): string {
  const t = scannedAt.getTime();
  return `${t.toString(36)}.${mac(key, "pass", eventId, memberId, t).toString("base64url")}`;
}

/** Whether this member's pass for this event is genuine and recent. */
export function checkPass(
  pass: string,
  eventId: string,
  memberId: string,
  key: string,
  at: Date,
): CodeCheck {
  const match = /^([0-9a-z]{1,12})\.([A-Za-z0-9_-]{16})$/.exec(pass);
  if (!match) return "forged";
  const t = parseInt(match[1]!, 36);
  const given = Buffer.from(match[2]!, "base64url");
  if (!timingSafeEqual(given, mac(key, "pass", eventId, memberId, t))) {
    return "forged";
  }
  const age = at.getTime() - t;
  return age >= 0 && age <= PASS_MS ? "valid" : "expired";
}
