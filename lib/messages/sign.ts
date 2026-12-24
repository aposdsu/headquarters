// How HQ and the messages service prove to each other who's speaking: tokens
// and passes that open a connection, signed calls, and signed file addresses.
//
// One secret makes a separate key for each use, so nothing signed for one can
// be used as another. Signing uses the current secret; checking takes the
// current or the next one, so the secret can be changed without stopping
// messages. Web Crypto only, so the same code runs in Node and in a Worker.

import { z } from "zod";
import { at, fileName, id, keptType } from "./shapes.ts";

/** `MESSAGES_SECRET`, and `MESSAGES_SECRET_NEXT` while it's being changed. */
export type Secrets = { current: string; next?: string };

/** What a key is for; each has a key of its own. */
export type KeyUse = "token" | "call" | "pass" | "file" | "restore";

const TOKEN_MS = 60_000;
/** How long a connection and its passes last from the token they go back to. */
export const PASS_MS = 12 * 60 * 60_000;
const CALL_MS = 5 * 60_000;
/** How far apart two computers' clocks may be. */
const SKEW_MS = 60_000;
/** Access that ended at a time takes anything signed in up to this long after it too. */
const ENDED_MS = 5_000;
const SHORTEST_SECRET = 32;

const utf8 = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** The bytes, or null when it isn't base64url. */
function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) return null;
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** The secrets to check with, in order. A blank next one counts as not set. */
function usable(secrets: Secrets): string[] {
  const all = secrets.next
    ? [secrets.current, secrets.next]
    : [secrets.current];
  if (all.some((secret) => (secret ?? "").length < SHORTEST_SECRET)) {
    throw new Error(
      `MESSAGES_SECRET, and MESSAGES_SECRET_NEXT when it's set, need at least ${SHORTEST_SECRET} characters.`,
    );
  }
  return all;
}

async function keyFor(secret: string, use: KeyUse): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    utf8.encode(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(),
      info: utf8.encode(use),
    },
    material,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"],
  );
}

async function sign(
  secrets: Secrets,
  use: KeyUse,
  text: string,
): Promise<string> {
  const key = await keyFor(usable(secrets)[0], use);
  const mac = await crypto.subtle.sign("HMAC", key, utf8.encode(text));
  return toBase64Url(new Uint8Array(mac));
}

/** Compares in constant time, because Web Crypto's `verify` does. */
async function isSigned(
  secrets: Secrets,
  use: KeyUse,
  text: string,
  signature: string,
): Promise<boolean> {
  const all = usable(secrets);
  const mac = fromBase64Url(signature);
  if (!mac) return false;
  for (const secret of all) {
    const key = await keyFor(secret, use);
    if (await crypto.subtle.verify("HMAC", key, mac, utf8.encode(text)))
      return true;
  }
  return false;
}

// ---- Tokens and passes ----

const tokenFields = {
  memberId: id,
  name: z.string().max(500),
  /** The address of the HQ that made it: a connection has to come from there. */
  origin: z.string().min(1).max(500),
  issuedAt: at,
  expiresAt: at,
};
const token = z.object(tokenFields);
/** `signedInAt` is when the token it goes back to was made, however many passes ago. */
const pass = z.object({ ...tokenFields, signedInAt: at });

/** Who a checked token or pass is for. */
export type SignIn = {
  memberId: string;
  name: string;
  origin: string;
  /** When HQ made the token it goes back to. */
  signedInAt: number;
  /** When the connection has to end: 12 hours after that. */
  endsAt: number;
};

function signIn(read: z.output<typeof token>, signedInAt: number): SignIn {
  return {
    memberId: read.memberId,
    name: read.name,
    origin: read.origin,
    signedInAt,
    endsAt: signedInAt + PASS_MS,
  };
}

async function seal(
  secrets: Secrets,
  use: KeyUse,
  payload: object,
): Promise<string> {
  const text = toBase64Url(utf8.encode(JSON.stringify(payload)));
  return `${text}.${await sign(secrets, use, text)}`;
}

/** The payload if it's signed for this use and fits, or null. */
async function open<S extends z.ZodType>(
  secrets: Secrets,
  use: KeyUse,
  sealed: string,
  schema: S,
): Promise<z.output<S> | null> {
  const [text, signature, ...rest] = sealed.split(".");
  if (!text || !signature || rest.length > 0) return null;
  // Nothing in it is read before the signature is checked.
  if (!(await isSigned(secrets, use, text, signature))) return null;
  const bytes = fromBase64Url(text);
  if (!bytes) return null;
  const read = schema.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
  return read.success ? read.data : null;
}

/**
 * A token that opens a connection within 60 seconds. `origin` is HQ's own
 * address from its settings, never one a request named.
 */
export function signToken(
  secrets: Secrets,
  who: { memberId: string; name: string; origin: string },
  now: number,
): Promise<string> {
  return seal(secrets, "token", {
    memberId: who.memberId,
    name: who.name,
    origin: who.origin,
    issuedAt: now,
    expiresAt: now + TOKEN_MS,
  } satisfies z.input<typeof token>);
}

export async function checkToken(
  secrets: Secrets,
  sealed: string,
  now: number,
): Promise<SignIn | null> {
  const read = await open(secrets, "token", sealed, token);
  if (!read || read.issuedAt > now + SKEW_MS) return null;
  if (now > read.issuedAt + TOKEN_MS || now > read.expiresAt) return null;
  return signIn(read, read.issuedAt);
}

/**
 * A pass that reconnects without asking HQ. It takes a checked sign-in and
 * keeps the time of the first token, so passes can't stretch the 12 hours.
 */
export function signPass(
  secrets: Secrets,
  who: SignIn,
  now: number,
): Promise<string> {
  return seal(secrets, "pass", {
    memberId: who.memberId,
    name: who.name,
    origin: who.origin,
    issuedAt: now,
    expiresAt: who.signedInAt + PASS_MS,
    signedInAt: who.signedInAt,
  } satisfies z.input<typeof pass>);
}

export async function checkPass(
  secrets: Secrets,
  sealed: string,
  now: number,
): Promise<SignIn | null> {
  const read = await open(secrets, "pass", sealed, pass);
  if (!read || read.signedInAt > now + SKEW_MS) return null;
  if (now > read.signedInAt + PASS_MS || now > read.expiresAt) return null;
  return signIn(read, read.signedInAt);
}

/**
 * Who a connection is for, from the token or pass it offered and the browser's
 * `Origin` header, or null when it has to be refused. Whether their access has
 * ended since is for the service to compare, with `accessEnded`.
 */
export async function checkSignIn(
  secrets: Secrets,
  sealed: string,
  origin: string | null,
  now: number,
): Promise<SignIn | null> {
  const who =
    (await checkToken(secrets, sealed, now)) ??
    (await checkPass(secrets, sealed, now));
  return who && who.origin === origin ? who : null;
}

/**
 * Whether access that ended at `endedAt` ends this sign-in: one that goes back
 * to a token made before then, or in the 5 seconds after.
 */
export function accessEnded(signedInAt: number, endedAt: number): boolean {
  return signedInAt <= endedAt + ENDED_MS;
}

/** When a browser that's still signed in can ask HQ for a token that works. */
export function signInAgainAt(endedAt: number): number {
  return endedAt + ENDED_MS + 1;
}

// ---- Calls between HQ and the service ----

export const SIGNATURE_HEADER = "X-App-Signature";
export const TIME_HEADER = "X-App-Time";

/** `path` is everything after the host, a query included. */
export type CallParts = { method: string; path: string; body?: string };

async function callText(call: CallParts, time: string): Promise<string> {
  const body = await crypto.subtle.digest(
    "SHA-256",
    utf8.encode(call.body ?? ""),
  );
  return JSON.stringify([
    call.method.toUpperCase(),
    call.path,
    time,
    toBase64Url(new Uint8Array(body)),
  ]);
}

/** The two headers that sign a call. */
export async function signCall(
  secrets: Secrets,
  call: CallParts,
  now: number,
  use: "call" | "restore" = "call",
): Promise<Record<typeof SIGNATURE_HEADER | typeof TIME_HEADER, string>> {
  const time = String(now);
  return {
    [SIGNATURE_HEADER]: await sign(secrets, use, await callText(call, time)),
    [TIME_HEADER]: time,
  };
}

/** Whether the call was signed with this key in the last 5 minutes. */
export async function checkCall(
  secrets: Secrets,
  call: CallParts,
  headers: Pick<Headers, "get">,
  now: number,
  use: "call" | "restore" = "call",
): Promise<boolean> {
  const signature = headers.get(SIGNATURE_HEADER);
  const time = headers.get(TIME_HEADER);
  if (!signature || !time || !/^\d{1,16}$/.test(time)) return false;
  if (Math.abs(now - Number(time)) > CALL_MS) return false;
  return isSigned(secrets, use, await callText(call, time), signature);
}

// ---- File addresses ----

/** What a file's address lets whoever has it do, until when. */
export const fileGrant = z.object({
  /** PUT sends this one file; GET shows it. */
  method: z.enum(["PUT", "GET"]),
  key: z.string().min(1).max(500),
  until: at,
  size: z.int().nonnegative(),
  type: keptType,
  name: fileName,
  /** Whether it's saved to the device instead of opened. */
  download: z.boolean(),
});
export type FileGrant = z.infer<typeof fileGrant>;

/** What's signed for an address, and the only text its key signs. */
export const grantText = (grant: FileGrant) =>
  JSON.stringify([
    grant.method,
    grant.key,
    grant.until,
    grant.size,
    grant.type,
    grant.name,
    grant.download,
  ]);

export function signFile(secrets: Secrets, grant: FileGrant): Promise<string> {
  return sign(secrets, "file", grantText(grant));
}

/** Whether this is exactly what was signed, and its time isn't up. */
export async function checkFile(
  secrets: Secrets,
  grant: FileGrant,
  signature: string,
  now: number,
): Promise<boolean> {
  return (
    now <= grant.until &&
    (await isSigned(secrets, "file", grantText(grant), signature))
  );
}
