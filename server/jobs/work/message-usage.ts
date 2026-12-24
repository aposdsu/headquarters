import { createErrorClient } from "../../errors.ts";
import { checkMessageUsage } from "../../messages/usage.ts";
import type { Work } from "../handlers.ts";

export default {
  daily: [
    // What Messages used of Cloudflare's free plan, before the usage alerts
    // look at it.
    {
      order: 135,
      task: checkMessageUsage({ errors: createErrorClient(process.env) }),
    },
  ],
} satisfies Work;
