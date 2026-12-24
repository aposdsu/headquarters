import { askAgainAtItsTime } from "../../google/ask-again.ts";
import { ASK_AGAIN_KIND } from "../../stopped.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // Time to ask Google whether it still refuses an account.
    [ASK_AGAIN_KIND]: askAgainAtItsTime(),
  },
} satisfies Work;
