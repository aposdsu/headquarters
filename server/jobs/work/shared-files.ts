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
} satisfies Work;
