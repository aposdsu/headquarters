import { expect, test } from "vitest";
import { draftKey, dropDrafts } from "../../lib/drafts.ts";

function storeOf(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (key: string) => void map.delete(key),
    keys: () => [...map.keys()],
  };
}

test("dropping drafts removes every kind, for every member, and nothing else", () => {
  const store = storeOf({
    theme: "dark",
    [draftKey("group-email-draft", "a")]: "1",
    [draftKey("task-form-draft", "a", "t1")]: "2",
    [draftKey("task-form-draft", "a", "t2")]: "3",
    [draftKey("task-form-draft", "b", "t1")]: "4",
    "task-form-drafts-view": "table",
  });
  dropDrafts(store);
  expect(store.keys()).toEqual(["theme", "task-form-drafts-view"]);
});
