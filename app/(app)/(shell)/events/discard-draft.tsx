"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import { describeDraft, discardDraft } from "./actions";

/**
 * "Discard this draft?": says how many pictures and files go with it, then
 * deletes the draft. `onDiscarded` runs once it's gone.
 */
export function DiscardDraftDialog({
  id,
  onClose,
  onDiscarded,
}: {
  /** The draft being asked about; null while closed. */
  id: string | null;
  onClose: () => void;
  onDiscarded: (id: string) => void;
}) {
  const [files, setFiles] = useState<number | null>(null);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!id) return;
    let current = true;
    setFiles(null);
    setFailed(false);
    void describeDraft({ id }).then((result) => {
      if (current && result.ok) setFiles(result.data.files);
    });
    return () => {
      current = false;
    };
  }, [id]);

  async function discard() {
    if (!id || working) return;
    setWorking(true);
    setFailed(false);
    try {
      const result = await within15s(discardDraft({ id }));
      // A draft that's gone already is as discarded as one just deleted.
      if (result.ok || result.error === "not-found") {
        onDiscarded(id);
        return;
      }
      setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
    }
  }

  const held =
    files && files > 0
      ? `The draft, and the ${files} ${files === 1 ? "picture and file" : "pictures and files"} added to it, are deleted. This can't be undone.`
      : "The draft is deleted. This can't be undone.";
  return (
    <Dialog open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Discard this draft?"
        description={
          failed
            ? "Couldn't discard the draft. Check your connection and try again."
            : held
        }
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={working}>Cancel</Button>
            </DialogClose>
            <Button variant="danger" busy={working} onClick={discard}>
              {working ? "Discarding…" : "Discard draft"}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
