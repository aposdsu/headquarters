import { deleteOldVersions } from "../../blog/daily.ts";
import { PUBLISH_KIND, publishScheduled } from "../../blog/publish.ts";
import {
  REBUILD_KIND,
  rebuild,
  rebuildPublicFiles,
} from "../../blog/rebuild.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // A scheduled post, at its time.
    [PUBLISH_KIND]: publishScheduled,
    // The RSS feed and the list of public posts, after a public post changed.
    [REBUILD_KIND]: rebuild,
  },
  daily: [
    { order: 150, task: ({ db }) => deleteOldVersions(db) },
    // Writes the first, empty files, and picks up a member's new name.
    { order: 160, task: ({ db }) => rebuildPublicFiles(db) },
  ],
} satisfies Work;
