import {
  createBounceCheckHandler,
  createBounceCheckTask,
} from "../../email/bounces.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // 30 minutes after a batch of email: read Gmail's failure notices.
    "bounce-check": createBounceCheckHandler(),
  },
  daily: [
    // Failure notices that arrived since the last check. There can be many, so
    // it comes after everything else.
    { order: 900, task: createBounceCheckTask() },
  ],
} satisfies Work;
