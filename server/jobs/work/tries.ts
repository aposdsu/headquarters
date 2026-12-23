import { dropOldTries } from "../../rate-limit.ts";
import type { Work } from "../handlers.ts";

export default {
  daily: [
    // Counts of tries whose time is over.
    { order: 170, task: dropOldTries },
  ],
} satisfies Work;
