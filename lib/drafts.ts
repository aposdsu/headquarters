// Work a member hasn't sent yet, kept in this browser's localStorage so it's
// there when they come back. Every draft's key starts with a kind listed here,
// which is how signing out finds them all: the next person on a shared
// computer mustn't be able to read them.

const KINDS = ["group-email-draft", "task-form-draft"] as const;

type Store = Pick<Storage, "removeItem" | "key" | "length">;

/** Where a draft is kept: its kind, whose it is, then what it's for. */
export function draftKey(
  kind: (typeof KINDS)[number],
  memberId: string,
  ...about: string[]
): string {
  return [kind, memberId, ...about].join(":");
}

/** Deletes every draft in the browser, whoever's it is. */
export function dropDrafts(store: Store) {
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
  for (const key of keys) {
    if (KINDS.some((kind) => key?.startsWith(`${kind}:`))) {
      store.removeItem(key!);
    }
  }
}
