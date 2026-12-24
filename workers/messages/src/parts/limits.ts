import type { Part } from "../part.ts";

/** Where the limits keep what they've counted. */
export default {
  name: "limits",
  steps: {
    counts: `ALTER TABLE members ADD COLUMN counts TEXT;
    ALTER TABLE chats ADD COLUMN spent_day INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE chats ADD COLUMN spent_rows INTEGER NOT NULL DEFAULT 0`,
  },
} satisfies Part;
