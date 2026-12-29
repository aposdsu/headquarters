import { deleteOldLogs } from "../../logs/clean-up.ts";
import type { Work } from "../handlers.ts";

export default {
  daily: [{ order: 170, task: ({ db }) => deleteOldLogs(db) }],
} satisfies Work;
