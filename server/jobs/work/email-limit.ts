import { EMAIL_LIMIT_KIND, retryHeldEmails } from "../../email/limit.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // Time to ask Gmail again, after it said it takes no more email.
    [EMAIL_LIMIT_KIND]: retryHeldEmails,
  },
} satisfies Work;
