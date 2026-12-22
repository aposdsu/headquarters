import type { BlogFields } from "./blog";

/** What an editor's words were based on, for the server to compare. */
export type Base = {
  /** The last save it knows of; null for a post it hasn't saved. */
  savedAt: string | null;
  /** The ids of saves it sent and never heard back from. */
  saves: string[];
};

/**
 * The latest words this tab has for a post. An editor can open on older ones:
 * its page may be read before the save sent on leaving lands, that save may
 * never land, and Back can build an editor again from the page's first data.
 * The server decides whether unsent words may replace what it has.
 */
export type Words = {
  fields: BlogFields;
  /** When they reached the server, by its clock; null until it says so. */
  landed: string | null;
  base: Base;
  saveId: string;
  /** The save sent on leaving was refused, which the editor hasn't said yet. */
  refused?: boolean;
};

const PREFIX = "blog-words:";
const key = (member: string, post: string) => `${PREFIX}${member}:${post}`;

export function readWords(member: string, post: string): Words | null {
  try {
    return JSON.parse(
      sessionStorage.getItem(key(member, post)) ?? "null",
    ) as Words | null;
  } catch {
    return null;
  }
}

export function keepWords(member: string, post: string, words: Words) {
  const k = key(member, post);
  try {
    // First, so older words don't stay when there's no room for these.
    sessionStorage.removeItem(k);
    sessionStorage.setItem(k, JSON.stringify(words));
  } catch {
    // No room or no storage: the saves are all there is.
  }
}

/** The server took these words, unless the tab has others still on their way. */
export function wordsLanded(
  member: string,
  post: string,
  words: Words & { landed: string },
) {
  const known = readWords(member, post);
  if (known?.landed && known.landed > words.landed) return;
  if (
    known &&
    !known.landed &&
    known.saveId !== words.saveId &&
    !words.base.saves.includes(known.saveId)
  ) {
    return;
  }
  keepWords(member, post, words);
}

const newPost = (member: string) => key(member, "new");

/**
 * The new post being written when the member turned out to be signed out.
 * Signing in opens the page afresh, and the next new post takes this one up.
 */
export function keepNewPost(member: string, post: string) {
  try {
    sessionStorage.setItem(newPost(member), post);
  } catch {
    // No storage: what was saved is in their drafts.
  }
}

/** It was saved after all, so the next new post is a new one. */
export function dropNewPost(member: string) {
  try {
    sessionStorage.removeItem(newPost(member));
  } catch {}
}

export function takeNewPost(member: string): string | null {
  try {
    const post = sessionStorage.getItem(newPost(member));
    dropNewPost(member);
    return post;
  } catch {
    return null;
  }
}

/** Leaves nothing for the next person to sign in here. */
export function forgetWords() {
  try {
    for (const k of Object.keys(sessionStorage)) {
      if (k.startsWith(PREFIX)) sessionStorage.removeItem(k);
    }
  } catch {}
}
