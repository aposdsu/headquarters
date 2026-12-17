"use client";

import { Ellipsis, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { AddFileDialog } from "@/components/add-file-dialog";
import { FileRow } from "@/components/file-row";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import type { UploadSettings } from "@/lib/uploads";
import { cn, within15s } from "@/lib/utils";
import type { EventFile } from "@/server/event-files";
import { kindOf, UPLOAD_HINT } from "../event-files-field";
import {
  addFilesToEvent,
  checkEventLink,
  discardEventFileUpload,
  finishEventFileUpload,
  startEventFileUpload,
} from "../file-actions";
import { RemoveFileDialog, removeSavedLink } from "./remove-file-dialog";

// The event page's Files box and Photos box. Members see a box only when it
// has something; organisers always see Files, with "Add file" (the same
// dialog as the form's, which adds at once) and a trash button on each file.

const BOX = "overflow-hidden rounded-md border border-border-default bg-canvas";
const HEADER =
  "flex min-h-12 flex-wrap items-center gap-x-2 gap-y-2 border-b border-border-default bg-canvas-subtle px-4 py-3";

export function FilesBox({
  eventId,
  files,
  removed,
  photos,
  editable,
  started,
  uploadSettings,
}: {
  eventId: string;
  files: EventFile[];
  /** When each file removed to save space went ("Mar 15"), by id. */
  removed: Record<string, string>;
  photos: EventFile[];
  editable: boolean;
  /** Images added once the event started are its photos. */
  started: boolean;
  uploadSettings: UploadSettings;
}) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<EventFile | null>(null);
  const [removingPhoto, setRemovingPhoto] = useState<EventFile | null>(null);

  // 40px in the header on tablets, small on desktop, full width on phones.
  const add = (size: "control" | "small", className: string) => (
    <Button size={size} className={className} onClick={() => setOpen(true)}>
      <Plus aria-hidden />
      Add file
    </Button>
  );

  return (
    <>
      {(editable || files.length > 0) && (
        <section className={BOX} aria-labelledby="event-files-heading">
          <div className={HEADER}>
            <h2 id="event-files-heading" className={TYPE.sectionTitle}>
              Files
            </h2>
            <Counter>{files.filter((f) => !f.removedOn).length}</Counter>
            {editable && (
              <span className="ml-auto hidden md:block">
                {add("control", "lg:hidden")}
                {add("small", "hidden lg:inline-flex")}
              </span>
            )}
          </div>
          {files.length > 0 ? (
            <ul>
              {files.map((file) =>
                file.removedOn ? (
                  <li
                    key={file.id}
                    className={cn(
                      "px-4 py-2.5 text-fg-muted not-first:border-t not-first:border-border-muted md:py-3",
                      TYPE.small,
                    )}
                  >
                    Removed to save space {removed[file.id]}
                  </li>
                ) : (
                  <FileRow
                    key={file.id}
                    kind={kindOf(file)}
                    name={file.name}
                    detail={file.detail}
                    thumbnail={file.thumbnail}
                    href={file.href}
                    actions={
                      editable && (
                        <Button
                          variant="invisible"
                          size="icon"
                          aria-label={`Remove ${file.name}`}
                          onClick={() =>
                            file.type === "link"
                              ? void removeSavedLink(eventId, file)
                              : setRemoving(file)
                          }
                        >
                          <Trash2 aria-hidden className="text-fg-muted" />
                        </Button>
                      )
                    }
                  />
                ),
              )}
            </ul>
          ) : (
            <p className="flex min-h-11 items-center px-4 py-3 text-fg-muted">
              No files yet.
            </p>
          )}
          {editable && (
            <div className="border-t border-border-muted px-4 py-3 md:hidden">
              {add("control", "w-full")}
            </div>
          )}
        </section>
      )}
      {photos.length > 0 && (
        <section className={BOX} aria-labelledby="event-photos-heading">
          <div className={HEADER}>
            <h2 id="event-photos-heading" className={TYPE.sectionTitle}>
              Photos
            </h2>
            <Counter>{photos.length}</Counter>
          </div>
          <ul className="grid grid-cols-2 gap-2 p-4 md:grid-cols-4">
            {photos.map((photo) => (
              <li key={photo.id} className="relative">
                <a
                  href={photo.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={photo.name}
                  className="block aspect-[4/3] overflow-hidden rounded-md bg-canvas-subtle outline-1 -outline-offset-1 outline-border-muted"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- HQ's own hour-long links */}
                  <img
                    src={photo.href}
                    alt=""
                    className="size-full object-cover"
                  />
                </a>
                {editable && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="small"
                        aria-label={`More for ${photo.name}`}
                        className="absolute top-2 right-2"
                      >
                        <Ellipsis aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => setRemovingPhoto(photo)}
                      >
                        Remove photo…
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {editable && (
        <>
          <AddFileDialog
            open={open}
            onOpenChange={setOpen}
            uploadHint={UPLOAD_HINT}
            rules={{
              level: started ? "photo" : "graphic",
              settings: uploadSettings,
              start: (file) => startEventFileUpload(eventId, file),
              finish: finishEventFileUpload,
              discard: discardEventFileUpload,
            }}
            checkLink={checkEventLink}
            onAdd={async (added) => {
              // Placeholder copy, not yet worded by the designer.
              const failed = "Couldn't add the file. Try again.";
              try {
                const result = await within15s(
                  addFilesToEvent({
                    eventId,
                    files: added.map((f) =>
                      f.type === "upload"
                        ? { type: "upload", fileId: f.fileId, name: f.name }
                        : { type: "link", url: f.url },
                    ),
                  }),
                );
                if (result.ok) return null;
                return result.error === "invalid-input"
                  ? (result.fieldErrors.files?.[0] ?? failed)
                  : failed;
              } catch {
                return failed;
              }
            }}
          />
          <RemoveFileDialog
            eventId={eventId}
            file={removing}
            onClose={() => setRemoving(null)}
          />
          <RemoveFileDialog
            eventId={eventId}
            file={removingPhoto}
            photo
            onClose={() => setRemovingPhoto(null)}
          />
        </>
      )}
    </>
  );
}
