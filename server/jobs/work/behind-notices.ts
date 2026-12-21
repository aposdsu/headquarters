import { createBehindNoticesTask } from "../../behind-notices.ts";
import type { Work } from "../handlers.ts";

export default {
  daily: [
    // Members behind on a requirement: a weekly summary, and one email before the term ends.
    { order: 110, task: createBehindNoticesTask() },
  ],
} satisfies Work;
