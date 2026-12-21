import { HOLD_KIND, passOnHold } from "../../waitlist.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // The end of a spot held on a waiting list: unanswered, it goes to the next.
    [HOLD_KIND]: passOnHold,
  },
} satisfies Work;
