import { POST_KIND, postScheduled } from "../../actions/announcements.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // A scheduled announcement, at its time.
    [POST_KIND]: postScheduled,
  },
} satisfies Work;
