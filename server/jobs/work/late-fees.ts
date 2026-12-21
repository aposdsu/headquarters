import { addLateFees } from "../../late-fees.ts";
import type { Work } from "../handlers.ts";

export default {
  daily: [
    // Late fees for dues still owed once their grace period has ended.
    { order: 50, task: async ({ db }) => void (await addLateFees(db)) },
  ],
} satisfies Work;
