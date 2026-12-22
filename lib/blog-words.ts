import type { BlogFields } from "./blog";

/**
 * The latest words this tab knows for a post. An editor can open on older ones:
 * its page may be read before the save sent on leaving lands, that save may
 * never land, and Back can build an editor again from the page's first data.
 */
export type Words = {
  fields: BlogFields;
  /** When they were typed, by this device's clock. */
  typedAt: number;
  /** When they reached the server, by its clock; null until it says so. */
  landed: string | null;
  /** The last save the server confirmed before them. */
  after: string | null;
  /** Whether an earlier save, of other words, may still land after `after`. */
  late: boolean;
};

/** How long after newer typing that earlier save can take to land. */
const LATE = 20_000;
const PREFIX = "blog-words:";
const key = (member: string, post: string) => `${PREFIX}${member}:${post}`;

function read(k: string): Words | null {
  try {
    return JSON.parse(sessionStorage.getItem(k) ?? "null") as Words | null;
  } catch {
    return null;
  }
}

function write(k: string, words: Words) {
  try {
    // First, so older words don't stay when there's no room for these.
    sessionStorage.removeItem(k);
    sessionStorage.setItem(k, JSON.stringify(words));
  } catch {
    // No room or no storage: the saves are all there is.
  }
}

/** Keeps words whose save hasn't been answered. */
export function keepWords(member: string, post: string, words: Words) {
  write(key(member, post), words);
}

/** The server has `fields` since `landed`. */
export function wordsLanded(
  member: string,
  post: string,
  {
    fields,
    typedAt,
    landed,
  }: Pick<Words, "fields" | "typedAt"> & { landed: string },
) {
  const k = key(member, post);
  const known = read(k);
  if (known?.landed && known.landed > landed) return;
  // An earlier save answered late: the newer words are still on their way.
  if (known && !known.landed && known.typedAt > typedAt) {
    if (!known.after || known.after < landed) {
      write(k, { ...known, after: landed });
    }
    return;
  }
  write(k, { fields, typedAt, landed, after: null, late: false });
}

/** This tab's words, when they're newer than a post saved at `savedAt`. */
export function newerWords(
  member: string,
  post: string,
  savedAt: string,
): Words | null {
  const words = read(key(member, post));
  if (!words) return null;
  const newer = words.landed
    ? savedAt < words.landed
    : (words.after !== null && savedAt <= words.after) ||
      (words.late && Date.parse(savedAt) < words.typedAt + LATE);
  return newer ? words : null;
}

/** Leaves nothing for the next person to sign in here. */
export function forgetWords() {
  try {
    for (const k of Object.keys(sessionStorage)) {
      if (k.startsWith(PREFIX)) sessionStorage.removeItem(k);
    }
  } catch {}
}
