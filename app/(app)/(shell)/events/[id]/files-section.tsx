import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { listEventFiles } from "@/server/event-files";
import { getUploadSettings } from "@/server/storage/files";
import { FilesBox } from "./files-box";

/** The event page's Files and Photos boxes, with what they need loaded. */
export async function FilesSection({
  eventId,
  editable,
  started,
}: {
  eventId: string;
  editable: boolean;
  started: boolean;
}) {
  const db = getDb();
  const [{ files, photos }, uploadSettings, { timeZone }] = await Promise.all([
    listEventFiles(db, eventId),
    getUploadSettings(db),
    getChapterSettings(db),
  ]);
  // "Mar 15", in the chapter's time zone, for files removed to save space.
  const removed = Object.fromEntries(
    files.flatMap((f) =>
      f.removedOn
        ? [[f.id, formatChapterTime(f.removedOn, timeZone, "MMM d")]]
        : [],
    ),
  );
  return (
    <FilesBox
      eventId={eventId}
      files={files}
      removed={removed}
      photos={photos}
      editable={editable}
      started={started}
      uploadSettings={uploadSettings}
    />
  );
}
