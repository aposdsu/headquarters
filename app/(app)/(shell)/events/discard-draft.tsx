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
  before,
  failed: onFailed,
}: {
  /** The draft being asked about; null while closed. */
  id: string | null;
  onClose: () => void;
  onDiscarded: (id: string) => void;
  /** Runs first, and is waited for: the form stops saving the draft. */
  before?: () => Promise<void>;
  /** Runs when the draft couldn't be discarded. */
  failed?: () => void;
}) {
  // What was counted for a draft, with whose it is, so another one never shows it.
  const [counted, setCounted] = useState<{ id: string; files: number } | null>(
    null,
  );
  const [working, setWorking] = useState(false);
  const [failedFor, setFailedFor] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let current = true;
    void describeDraft({ id }).then((result) => {
      if (current && result.ok) {
        setCounted({ id, files: result.data.files });
      }
    });
    return () => {
      current = false;
    };
  }, [id]);

  async function discard() {
    if (!id || working) return;
    setWorking(true);
    setFailedFor(null);
    try {
      await before?.();
      const result = await within15s(discardDraft({ id }));
      // A draft that's gone already is as discarded as one just deleted.
      if (result.ok || result.error === "not-found") {
        onDiscarded(id);
        return;
      }
      setFailedFor(id);
      onFailed?.();
    } catch {
      setFailedFor(id);
      onFailed?.();
    } finally {
      setWorking(false);
    }
  }

  const files = counted?.id === id ? counted.files : null;
  const failed = failedFor === id;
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
        footerWeight="equal"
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
