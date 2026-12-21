import { runDailyStorageCheck } from "../../storage/check.ts";
import { DELETE_OBJECT_KIND, deleteStoredObject } from "../../storage/files.ts";
import { sweepUnconfirmedUploads } from "../../storage/sweep.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // A deleted file's object in R2, once the deletion has committed.
    [DELETE_OBJECT_KIND]: deleteStoredObject,
  },
  daily: [
    // Uploads never confirmed after a day, then files in R2 with no record.
    {
      order: 10,
      task: async ({ db }) => void (await sweepUnconfirmedUploads(db)),
    },
    {
      order: 20,
      task: async ({ db }) => void (await runDailyStorageCheck(db)),
    },
  ],
} satisfies Work;
