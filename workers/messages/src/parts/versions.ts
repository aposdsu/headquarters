import type { Part } from "../part.ts";

/** The daily check: which chats aren't the same here and in HQ. */
export default {
  name: "versions",
  calls: {
    versions: ({ sql }, _about, { chats }) => {
      const held = new Map(
        sql
          .exec<{ id: string; version: number }>(
            "SELECT id, version FROM chats",
          )
          .toArray()
          .map(({ id, version }) => [id, version]),
      );
      const theirs = new Set(chats.map(({ id }) => id));
      return {
        send: chats
          .filter(({ id, version }) => held.get(id) !== version)
          .map(({ id }) => id),
        unknown: [...held.keys()].filter((id) => !theirs.has(id)),
      };
    },
  },
} satisfies Part;
