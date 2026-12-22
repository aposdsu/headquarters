import type { BlogFields } from "@/lib/blog";

/**
 * The words a member left the editor with, kept in this tab until the post is
 * opened again: the page can be read before the save sent on leaving lands,
 * and with no connection that save never does.
 */
type Left = {
  fields: BlogFields;
  /** The last save known when leaving; null when another was on its way or failed. */
  after: string | null;
  /** When these words reached the server, once it said so. */
  landed: string | null;
};

const key = (id: string) => `blog-left:${id}`;

export function keepLeftWords(id: string, left: Left) {
  try {
    sessionStorage.setItem(key(id), JSON.stringify(left));
  } catch {
    // No room or no storage: the save sent on leaving is all there is.
  }
}

export function forgetLeftWords(id: string) {
  try {
    sessionStorage.removeItem(key(id));
  } catch {}
}

function read(id: string): Left | null {
  try {
    return JSON.parse(sessionStorage.getItem(key(id)) ?? "null") as Left | null;
  } catch {
    return null;
  }
}

/** The save on leaving was answered, so a later save elsewhere is newer. */
export function leftWordsLanded(id: string, fields: string, landed: string) {
  const left = read(id);
  if (left && JSON.stringify(left.fields) === fields) {
    keepLeftWords(id, { ...left, landed });
  }
}

/** Takes the words back, unless the post as opened, saved at `savedAt`, is as new. */
export function takeLeftWords(id: string, savedAt: string): BlogFields | null {
  const left = read(id);
  forgetLeftWords(id);
  if (!left) return null;
  const newer = left.landed
    ? savedAt < left.landed
    : left.after === null || savedAt <= left.after;
  return newer ? left.fields : null;
}
