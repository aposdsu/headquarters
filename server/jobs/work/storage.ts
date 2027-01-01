import { runDailyStorageCheck } from "../../storage/check.ts";
import { DELETE_OBJECT_KIND, deleteStoredObject } from "../../storage/files.ts";
import { sweepLinkPictures } from "../../links/pictures.ts";
import {
  sweepUnconfirmedUploads,
  sweepUnusedUploads,
} from "../../storage/sweep.ts";
import { sweepTaskUploads } from "../../task-uploads.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // A deleted file's object in R2, once the deletion has committed.
    [DELETE_OBJECT_KIND]: deleteStoredObject,
  },
  daily: [
    // Uploads never confirmed after a day, and at the end files in R2 with no
    // record.
    {
      order: 10,
      task: async ({ db }) => void (await sweepUnconfirmedUploads(db)),
    },
    // Finished uploads no saved page or draft uses, from forms never saved.
    {
      order: 12,
      task: async ({ db }) => void (await sweepUnusedUploads(db)),
    },
    // Files members sent with a form, once its task has closed.
    {
      order: 15,
      task: async ({ db }) => void (await sweepTaskUploads(db)),
    },
    // Copies of link previews' pictures that nobody has opened lately.
    {
      order: 16,
      task: async ({ db }) => void (await sweepLinkPictures(db)),
    },
    {
      order: 20,
      task: async ({ db }) => void (await runDailyStorageCheck(db)),
    },
  ],
} satisfies Work;
