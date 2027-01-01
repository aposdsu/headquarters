"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import { AddFileDialog, type AddedFile } from "@/components/add-file-dialog";
import { FileRow, FileRows, type FileKind } from "@/components/file-row";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import type { UploadSettings } from "@/lib/uploads";
import { cn } from "@/lib/utils";
import type { EventFile, NewEventFile } from "@/server/event-files";
import { RemoveFileDialog, removeSavedLink } from "./[id]/remove-file-dialog";
import {
  checkEventLink,
  discardEventFileUpload,
  finishEventFileUpload,
  startEventFileUpload,
} from "./file-actions";

// The event form's Files field, straight under the description: the files
// added so far, and "Add file". Files chosen while the form is open join the
// event when it's saved; removing a saved one deletes it at once, after a
// confirmation.

export const UPLOAD_HINT =
  "Flyers and photos (PNG or JPG), or PDFs up to 10 MB.";

type Added = AddedFile & { key: string };

export const kindOf = (file: EventFile): FileKind =>
  file.type === "link" ? "link" : file.thumbnail ? "image" : "document";

export function EventFilesField({
  eventId,
  saved: initiallySaved,
  uploadSettings,
  onChange,
  startWith = [],
  onAdded,
}: {
  eventId: string;
  /** The event's files when the form opened. */
  saved: EventFile[];
  uploadSettings: UploadSettings;
  /** The files to add when the form is saved. */
  onChange: (files: NewEventFile[]) => void;
  /** Files already added, when a draft is opened. */
  startWith?: AddedFile[];
  /** The files added so far, as the field shows them, for a draft to keep. */
  onAdded?: (files: AddedFile[]) => void;
}) {
  const [saved, setSaved] = useState(initiallySaved);
  const [added, setAdded] = useState<Added[]>(() =>
    startWith.map((f) => ({ ...f, key: crypto.randomUUID() })),
  );
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<EventFile | null>(null);

  const update = (next: Added[]) => {
    setAdded(next);
    onAdded?.(next.map(({ key: _key, ...file }) => file));
    onChange(
      next.map((f) =>
        f.type === "upload"
          ? { type: "upload", fileId: f.fileId, name: f.name }
          : { type: "link", url: f.url },
      ),
    );
  };

  /** A file added since the form opened just goes; a link can come back. */
  const removeAdded = (file: Added) => {
    const rest = added.filter((f) => f.key !== file.key);
    update(rest);
    if (file.type === "upload") {
      void discardEventFileUpload(file.fileId).catch(() => undefined);
      return;
    }
    toast(
      "Link removed.",
      withUndo(() => update([...rest, file])),
    );
  };

  const shown = saved.filter((file) => !file.removedOn);
  const count = shown.length + added.length;
  return (
    <div>
      <p className="font-semibold">
        <span>Files</span>{" "}
        <span className="font-normal text-fg-muted">(Optional)</span>
      </p>
      <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
        Anyone who can see the event can open them.
      </p>
      {count > 0 && (
        <div className="mt-2">
          <FileRows>
            {shown.map((file) => (
              <FileRow
                key={file.id}
                kind={kindOf(file)}
                name={file.name}
                detail={file.detail}
                thumbnail={file.thumbnail}
                href={file.href}
                actions={
                  <Button
                    variant="invisible"
                    size="icon"
                    aria-label={`Remove ${file.name}`}
                    onClick={() =>
                      file.type === "link"
                        ? void removeSavedLink(eventId, file, (present) =>
                            setSaved((all) =>
                              present
                                ? [...all, file]
                                : all.filter((f) => f.id !== file.id),
                            ),
                          )
                        : setRemoving(file)
                    }
                  >
                    <Trash2 aria-hidden className="text-fg-muted" />
                  </Button>
                }
              />
            ))}
            {added.map((file) => (
              <FileRow
                key={file.key}
                kind={file.kind}
                name={file.name}
                detail={file.detail}
                thumbnail={file.thumbnail}
                href={file.type === "link" ? file.url : undefined}
                actions={
                  <Button
                    variant="invisible"
                    size="icon"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => removeAdded(file)}
                  >
                    <Trash2 aria-hidden className="text-fg-muted" />
                  </Button>
                }
              />
            ))}
          </FileRows>
        </div>
      )}
      <Button className="mt-2 w-full md:w-auto" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Add file
      </Button>
      <AddFileDialog
        open={open}
        onOpenChange={setOpen}
        uploadHint={UPLOAD_HINT}
        rules={{
          level: "graphic",
          settings: uploadSettings,
          start: (file) => startEventFileUpload(eventId, file),
          finish: finishEventFileUpload,
          discard: discardEventFileUpload,
        }}
        checkLink={checkEventLink}
        onAdd={async (files) => {
          update([
            ...added,
            ...files.map((f) => ({ ...f, key: crypto.randomUUID() })),
          ]);
          return null;
        }}
      />
      <RemoveFileDialog
        eventId={eventId}
        file={removing}
        onClose={() => setRemoving(null)}
        onRemoved={(file) =>
          setSaved((all) => all.filter((f) => f.id !== file.id))
        }
      />
    </div>
  );
}
