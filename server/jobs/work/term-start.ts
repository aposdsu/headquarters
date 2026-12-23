import { remindAboutTerms } from "../../term-notices.ts";
import { startDueTerms, termStartHandlers } from "../../term-start.ts";
import type { Work } from "../handlers.ts";

export default {
  // Just before midnight the night before a term: it starts with what last
  // term had.
  handlers: termStartHandlers(),
  // Before the other tasks, which read the term today is in.
  daily: [
    { order: 5, task: startDueTerms },
    // After that, so a term it has just started isn't asked about.
    { order: 95, task: remindAboutTerms },
  ],
} satisfies Work;
