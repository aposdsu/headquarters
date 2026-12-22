// What a member had typed when they were signed out, kept in this tab's
// sessionStorage while they sign in again. Other people may use the same
// device, so a copy says whose it is, is dropped for anyone else, and is
// deleted after half an hour.

export type KeptField = {
  name: string;
  value: unknown;
  /** What the field was about, for one that says so, such as a file's name. */
  about?: string;
};

export type KeptForm = {
  /** Which form on the page it is. */
  id: string;
  /**
   * For a form in a dialog: a hash of what it held before anything was typed.
   * The same dialog can open for another record, which mustn't get these values.
   */
  opened: string | null;
  fields: KeptField[];
};

type Kept = { owner: string; until: number; forms: KeptForm[] };

type Store = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

const PREFIX = "hq:kept-forms:";
export const KEPT_FOR_MS = 30 * 60 * 1000;

/** Keeps a page's forms for `owner`, in place of any other kept copy. */
export function keepForms(
  store: Store,
  page: string,
  owner: string,
  forms: KeptForm[],
  now = Date.now(),
) {
  dropKept(store);
  if (forms.length === 0) return;
  const kept: Kept = { owner, until: now + KEPT_FOR_MS, forms };
  try {
    store.setItem(PREFIX + page, JSON.stringify(kept));
  } catch {
    // Storage is full or turned off: signing in still works, without the copy.
  }
}

/** The page's kept forms, dropping a copy that's someone else's or too old. */
export function readKept(
  store: Store,
  page: string,
  owner: string,
  now = Date.now(),
): KeptForm[] {
  const kept = parse(store.getItem(PREFIX + page));
  if (kept && kept.owner === owner && now < kept.until) return kept.forms;
  store.removeItem(PREFIX + page);
  return [];
}

/** Drops every kept copy, except `page`'s when given and still fresh. */
export function dropKept(store: Store, page?: string, now = Date.now()) {
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
  for (const key of keys) {
    if (!key?.startsWith(PREFIX)) continue;
    if (page !== undefined && key === PREFIX + page) {
      const kept = parse(store.getItem(key));
      if (kept && now < kept.until) continue;
    }
    store.removeItem(key);
  }
}

/**
 * Drops copies that are too old. Returns how long until the next one is, in
 * milliseconds, or null when nothing is kept.
 */
export function dropExpired(store: Store, now = Date.now()): number | null {
  let next: number | null = null;
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
  for (const key of keys) {
    if (!key?.startsWith(PREFIX)) continue;
    const kept = parse(store.getItem(key));
    if (kept && now < kept.until) {
      next = Math.min(next ?? Infinity, kept.until - now);
    } else {
      store.removeItem(key);
    }
  }
  return next;
}

function parse(text: string | null): Kept | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as Kept;
  } catch {
    return null;
  }
}

/** Whether a field may hold a password, a sign-in code, a card number or another secret. */
export function isSecretField(field: {
  type: string;
  autocomplete: string;
  name: string;
  /** The field says so itself, with `data-never-kept`. */
  neverKept: boolean;
}): boolean {
  return (
    field.neverKept ||
    field.type === "password" ||
    // A shown password is a text field, so its autocomplete and label count too.
    /password|one-time-code|(^|\s)cc-/i.test(field.autocomplete) ||
    /password|passcode|backup code/i.test(field.name)
  );
}

/** A short hash (cyrb53), so a form's starting values are compared, not kept. */
export function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507);
  a ^= Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507);
  b ^= Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
