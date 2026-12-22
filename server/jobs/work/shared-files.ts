import { createErrorClient } from "../../errors.ts";
import { checkSharedFiles } from "../../shared-files/daily-check.ts";
import {
  FILE_THUMBNAIL_KIND,
  makeFileThumbnail,
} from "../../shared-files/thumbnail.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // The picture of a shared PDF's first page.
    [FILE_THUMBNAIL_KIND]: makeFileThumbnail,
  },
  daily: [
    // Shared files that stopped opening for anyone, or open again.
    { order: 95, task: checkSharedFiles(createErrorClient(process.env)) },
  ],
} satisfies Work;
