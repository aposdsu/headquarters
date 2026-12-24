import { createErrorClient } from "../../errors.ts";
import { checkSharedFiles } from "../../shared-files/daily-check.ts";
import {
  FILE_NOTICE_KIND,
  sendFileNotice,
} from "../../shared-files/notices.ts";
import {
  FILE_THUMBNAIL_KIND,
  makeFileThumbnail,
} from "../../shared-files/thumbnail.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // Tells members of the files one person added.
    [FILE_NOTICE_KIND]: sendFileNotice,
    // The picture of a shared PDF's first page.
    [FILE_THUMBNAIL_KIND]: makeFileThumbnail,
  },
  daily: [
    // Shared files and minutes that stopped opening for anyone, or open
    // again, and minutes that changed.
    { order: 95, task: checkSharedFiles(createErrorClient(process.env)) },
  ],
} satisfies Work;
