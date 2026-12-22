import { deleteOldEmailRecords } from "../../email/retention.ts";
import type { Work } from "../handlers.ts";

export default {
  daily: [
    // Records of email older than the 12 months notifications are kept.
    { order: 35, task: ({ db }) => deleteOldEmailRecords(db) },
  ],
} satisfies Work;
