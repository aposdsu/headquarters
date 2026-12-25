// Work a member hasn't sent yet, kept in this browser's localStorage so it's
// there when they come back, or in one tab's sessionStorage (a blog post's
// latest words). Every draft's key starts with a kind listed here,
// which is how signing out finds them all: the next person on a shared
// computer mustn't be able to read them.

const KINDS = [
  "group-email-draft",
  "task-form-draft",
  "blog-words",
  "blog-new-post",
  "blog-finished",
] as const;

/**
 * Whose drafts a system admin's are. They're apart from members': a member
 * signing out in this browser leaves them, and a system admin signing out
 * deletes only them.
 */
export const SYSTEM_ADMIN_OWNER = "system-admin";

type Store = Pick<Storage, "removeItem" | "key" | "length">;

/** Where a draft is kept: its kind, whose it is, then what it's for. */
export function draftKey(
  kind: (typeof KINDS)[number],
  memberId: string,
  ...about: string[]
): string {
  return [kind, memberId, ...about].join(":");
}

/** Deletes `owner`'s drafts in the store, and nobody else's. */
export function dropOwnDrafts(store: Store, owner: string) {
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
  for (const key of keys) {
    const [kind, member] = key?.split(":") ?? [];
    if (KINDS.some((k) => k === kind) && member === owner) {
      store.removeItem(key!);
    }
  }
}

/** Deletes every draft in the store, whoever's it is, except `owner`'s if given. */
export function dropDrafts(store: Store, owner?: string) {
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
  for (const key of keys) {
    const [kind, member] = key?.split(":") ?? [];
    if (owner !== undefined && member === owner) continue;
    if (KINDS.some((k) => k === kind) && member !== undefined) {
      store.removeItem(key!);
    }
  }
}
