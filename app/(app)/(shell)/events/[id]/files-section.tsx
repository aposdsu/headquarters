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
  const [{ files, photos }, uploadSettings] = await Promise.all([
    listEventFiles(db, eventId),
    getUploadSettings(db),
  ]);
  return (
    <FilesBox
      eventId={eventId}
      files={files}
      photos={photos}
      editable={editable}
      started={started}
      uploadSettings={uploadSettings}
    />
  );
}
