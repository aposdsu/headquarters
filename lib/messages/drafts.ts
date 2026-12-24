// What a member has typed in Messages and not sent, and the messages waiting to
// go, kept in this tab's sessionStorage so another page or a reload doesn't lose
// them. Other people may use the same device, so the copy says whose it is, is
// dropped for anyone else, and once they're signed out it lasts half an hour.
//
// Signing out drops it straight away (lib/leave.ts), so this file loads nothing
// from the contract but its types.

import { KEPT_FOR_MS } from "../kept-forms.ts";
import type { CommandOf } from "./contract.ts";
import type { FileView } from "./shapes.ts";

/** A message the service hasn't answered yet, with all it takes to send it again. */
export type UnsentMessage = {
  /** The same each time it's sent, so it's never there twice. */
  id: string;
  chatId: string;
  text: string;
  extras: Partial<
    Omit<
      CommandOf<"send">,
      "type" | "requestId" | "chatId" | "messageId" | "text"
    >
  >;
  /** What the files it names are, to draw their space until it has gone. */
  files?: FileView[];
  at: number;
  state: "sending" | "waiting" | "failed";
};

export type Picked = Readonly<Record<string, Readonly<Record<string, string>>>>;

export type Typed = {
  /** What's in each chat's box, by the chat's id. */
  drafts: Readonly<Record<string, string>>;
  /** Whom they picked for each name in a draft, by chat: two can have one name. */
  picked?: Picked;
  /** In the order they were written. */
  unsent: readonly UnsentMessage[];
};

type Kept = Typed & {
  owner: string;
  /** When it goes, once they're signed out. Null while they're signed in. */
  until: number | null;
};

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "hq:messages-typed";
const NOTHING: Typed = { drafts: {}, unsent: [] };

let forgotten = false;

/** Keeps everything `owner` has typed, in place of what was kept before. */
export function keepTyped(
  store: Store,
  owner: string,
  { drafts, unsent, picked }: Typed,
  now = Date.now(),
) {
  if (forgotten) return;
  const before = read(store);
  // Typing on after being signed out doesn't start the half hour again.
  const until = before?.owner === owner ? before.until : null;
  const typed =
    until !== null && now >= until ? NOTHING : { drafts, unsent, picked };
  write(store, { owner, until, ...typed });
}

/**
 * What `owner` had typed, dropping a copy that's someone else's or too old.
 * Call it on a page HQ made for them: they're signed in, so it's kept again
 * without a limit.
 */
export function readTyped(
  store: Store,
  owner: string,
  now = Date.now(),
): Typed {
  const kept = read(store);
  if (!kept || kept.owner !== owner || isOld(kept, now)) {
    dropTyped(store);
    return NOTHING;
  }
  if (kept.until !== null) write(store, { ...kept, until: null });
  const { drafts, unsent, picked } = kept;
  return { drafts, unsent, ...(picked && { picked }) };
}

/** Starts the half hour, once: the member's session has ended. */
export function limitTyped(store: Store, owner: string, now = Date.now()) {
  const kept = read(store) ?? { owner, until: null, ...NOTHING };
  if (kept.owner === owner) startLimit(store, kept, now);
}

/**
 * The same for whoever's it is, on a page for someone who's signed out. Their
 * session may have ended while no page of theirs was open to notice.
 */
export function limitAnyTyped(store: Store, now = Date.now()) {
  const kept = read(store);
  if (kept) startLimit(store, kept, now);
}

function startLimit(store: Store, kept: Kept, now: number) {
  if (kept.until === null) write(store, { ...kept, until: now + KEPT_FOR_MS });
}

/**
 * Drops what's too old. Returns how long until what's left is, in
 * milliseconds, or null when nothing has to go.
 */
export function dropExpiredTyped(
  store: Store,
  now = Date.now(),
): number | null {
  const kept = read(store);
  if (!kept || kept.until === null) return null;
  if (!isOld(kept, now)) return kept.until - now;
  // The words go. That they're signed out stays, so a page still open can't
  // keep more of them for longer.
  write(store, { owner: kept.owner, until: kept.until, ...NOTHING });
  return null;
}

/** Drops it all, whoever's it is, except `owner`'s if given. */
export function dropTyped(store: Store, owner?: string) {
  if (owner !== undefined && read(store)?.owner === owner) return;
  store.removeItem(KEY);
}

/**
 * For signing out: drops it all, and keeps nothing more until another page
 * loads. A page saves its last words as it closes, which would bring them back.
 */
export function forgetTyped(store: Store) {
  forgotten = true;
  dropTyped(store);
}

const isOld = ({ until }: Kept, now: number) => until !== null && now >= until;

function write(store: Store, kept: Kept) {
  const isEmpty =
    kept.unsent.length === 0 && Object.keys(kept.drafts).length === 0;
  if (isEmpty && kept.until === null) return store.removeItem(KEY);
  try {
    store.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Storage is full or turned off. It's still on screen, only not kept, and
    // an older copy would bring back what they've since changed.
    store.removeItem(KEY);
  }
}

function read(store: Store): Kept | null {
  try {
    return JSON.parse(store.getItem(KEY) ?? "null") as Kept | null;
  } catch {
    return null;
  }
}
