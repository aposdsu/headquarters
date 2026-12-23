import { forgetStoppedShares } from "../../calendar-sharing.ts";
import { deleteOldEmailRecords } from "../../email/retention.ts";
import type { Work } from "../handlers.ts";

export default {
  daily: [
    // Records of email older than the 12 months notifications are kept.
    { order: 35, task: ({ db }) => deleteOldEmailRecords(db) },
    // Who HQ asked Google to stop sharing a calendar with, once it has.
    { order: 36, task: ({ db }) => forgetStoppedShares(db) },
  ],
} satisfies Work;
