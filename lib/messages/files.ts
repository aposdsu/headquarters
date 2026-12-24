// Where the photos and files of messages are kept, and the signed addresses
// that send one or show it. The messages service makes the addresses and checks
// them. A browser puts the service's own address in front.

import { fileGrant, type FileGrant } from "./sign.ts";

const PATH = "/v1/files/";

/** What a file belongs to, and so which part of the bucket it's in. */
export type FileHome =
  | { of: "chat" | "report"; about: string; id: string }
  /** The picture of a link's card: it's read before it's in any chat. */
  | { of: "link"; id: string };

/** Which of a photo's two copies. */
export type Copy = "full" | "small";

/** A file's key in the bucket. */
export function fileKey(home: FileHome, copy: Copy = "full"): string {
  const key =
    home.of === "link"
      ? `l/${home.id}`
      : `${home.of === "chat" ? "c" : "r"}/${home.about}/${home.id}`;
  return copy === "small" ? `${key}/s` : key;
}

/** Where a deleted file waits to be erased. No address leads there. */
export const awayKey = (key: string) => `k/${key}`;

const ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const REACHED = new RegExp(`^(?:[cr]/${ID}/${ID}(?:/s)?|l/${ID})$`);
const IN_CHAT = new RegExp(`^c/${ID}/(${ID})(/s)?$`);

/** Which file of a chat a key is, or null for any other key. */
export function sentFile(key: string): { id: string; copy: Copy } | null {
  const [, id, small] = IN_CHAT.exec(key) ?? [];
  return id ? { id, copy: small ? "small" : "full" } : null;
}

/** Whether a path is a file's address, signed or not. */
export const isFilePath = (pathname: string) =>
  pathname.startsWith(PATH) && REACHED.test(pathname.slice(PATH.length));

/** The path that carries a grant and its signature. */
export function filePath(grant: FileGrant, signature: string): string {
  const query = new URLSearchParams({
    until: String(grant.until),
    size: String(grant.size),
    type: grant.type,
    name: grant.name,
    ...(grant.download && { download: "1" }),
    signature,
  });
  return `${PATH}${grant.key}?${query}`;
}

/** What an address says it grants, still to be checked, or null when it isn't one. */
export function readFilePath(
  method: string,
  { pathname, searchParams }: URL,
): { grant: FileGrant; signature: string } | null {
  if (!isFilePath(pathname)) return null;
  const only = (name: string) => {
    const all = searchParams.getAll(name);
    return all.length === 1 ? all[0]! : null;
  };
  const number = (name: string) => {
    const text = only(name);
    return text !== null && /^\d{1,16}$/.test(text) ? Number(text) : null;
  };
  const signature = only("signature");
  const grant = fileGrant.safeParse({
    method,
    key: pathname.slice(PATH.length),
    until: number("until"),
    size: number("size"),
    type: only("type"),
    name: only("name"),
    download: only("download") === "1",
  });
  return grant.success && signature ? { grant: grant.data, signature } : null;
}

const HALF_DAY = 12 * 60 * 60_000;

/**
 * Until when an address for looking works: 12 to 24 hours, ending at fixed
 * times. So it's the same address all that time, and the browser's cache is used.
 */
export const shownUntil = (now: number) =>
  (Math.floor(now / HALF_DAY) + 2) * HALF_DAY;

/** How long an address for sending a file works. */
export const SEND_MS = 10 * 60_000;
