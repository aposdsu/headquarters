import { isPublisher } from "@/server/blog/access";
import { listCategories, listTags } from "@/server/blog/read";
import { websiteBlog } from "@/server/blog/rebuild";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import type { Database } from "@/server/db";
import type { Access } from "@/server/permissions/check";
import { getUploadSettings } from "@/server/storage/files";

/** What the editor needs besides the post. */
export async function loadEditor(db: Database, access: Access) {
  const [{ timeZone, workspaceDomain }, categories, tags, uploadSettings] =
    await Promise.all([
      getChapterSettings(db),
      listCategories(db),
      listTags(db),
      getUploadSettings(db),
    ]);
  return {
    memberId: access.memberId,
    publisher: isPublisher(access),
    timeZone,
    categories,
    tags,
    uploadSettings,
    address: websiteBlog(workspaceDomain).replace(/^https:\/\//, ""),
    nowIso: now().toISOString(),
  };
}
export type EditorData = Awaited<ReturnType<typeof loadEditor>>;
