"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import type { EventFile } from "@/server/event-files";
import {
  addFilesToEvent,
  checkEventLink,
  removeFileFromEvent,
} from "../file-actions";

/** Takes a saved link off the event; Undo checks it again and puts it back. */
export async function removeSavedLink(
  eventId: string,
  file: EventFile,
  onChange?: (present: boolean) => void,
) {
  // Placeholder copy, not yet worded by the designer.
  const failed = "Couldn't remove the link. Try again.";
  try {
    const result = await within15s(
      removeFileFromEvent({ eventId, id: file.id }),
    );
    if (!result.ok) return void toast.error(failed);
  } catch {
    return void toast.error(failed);
  }
  onChange?.(false);
  toast("Link removed.", {
    action: {
      label: "Undo",
      onClick: async () => {
        await checkEventLink(file.href);
        const back = await addFilesToEvent({
          eventId,
          files: [{ type: "link", url: file.href }],
        });
        if (back.ok) onChange?.(true);
      },
    },
  });
}

// Removing a saved upload from an event deletes it, so it's confirmed first.
// A link has nothing to delete, so it goes at once, with Undo.

export function RemoveFileDialog({
  eventId,
  file,
  photo = false,
  onClose,
  onRemoved,
}: {
  eventId: string;
  /** The file to remove; the dialog is open while there is one. */
  file: EventFile | null;
  /** A photo from the Photos box. */
  photo?: boolean;
  onClose: () => void;
  onRemoved?: (file: EventFile) => void;
}) {
  const [saving, setSaving] = useState(false);

  async function remove(target: EventFile) {
    setSaving(true);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't remove the file. Try again.";
    try {
      const result = await within15s(
        removeFileFromEvent({ eventId, id: target.id }),
      );
      if (result.ok) {
        toast.success("Removed.");
        onRemoved?.(target);
        onClose();
      } else {
        toast.error(failed);
      }
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={file !== null}
      onOpenChange={(next) => !next && !saving && onClose()}
    >
      {file && (
        <DialogContent
          title={photo ? "Remove this photo?" : `Remove ${file.name}?`}
          description="It's deleted for everyone."
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={saving}
                onClick={() => void remove(file)}
              >
                {saving ? "Removing…" : photo ? "Remove photo" : "Remove file"}
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}
