"use client";

import { RotateCcw, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { cn, within15s } from "@/lib/utils";
import {
  actionBar,
  actionBarButton,
  sideButton,
} from "../../../../groups/parts";
import {
  approveAnswers,
  reopenAnswers,
  sendBackAnswers,
} from "../../../actions";

// What a reviewer does with a member's answers: approve them or send them back
// with a note, and take an approval back.

type Target = { taskId: string; memberId: string };

type Done = { taskId: string; filesDeleted?: number };

type Result =
  | { ok: true; data: Done }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/** Runs an action and says how it went; what it refused comes back. */
async function run(
  action: Promise<Result>,
  done: string | ((data: Done) => string),
): Promise<Result | null> {
  let result: Result | null = null;
  try {
    result = await within15s(action);
  } catch {
    // A dropped or slow request: told below.
  }
  if (result?.ok) {
    toast.success(typeof done === "string" ? done : done(result.data));
  } else if (!result || result.error !== "invalid-input") {
    toast.error(
      result?.error === "closed"
        ? // Placeholder copy, not yet worded by the designer.
          "This has changed since you opened it. Check it again."
        : // Placeholder copy, not yet worded by the designer.
          "Couldn't save that. Check your connection and try again.",
    );
  }
  return result;
}

export function Decide({
  taskId,
  memberId,
  name,
  submittedAt,
}: Target & {
  name: string;
  /** When the answers shown were sent, so newer ones aren't decided unseen. */
  submittedAt: string;
}) {
  const [approving, setApproving] = useState(false);
  const [sendingBack, setSendingBack] = useState(false);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const target = { taskId, memberId, submittedAt };

  async function approve() {
    setApproving(true);
    await run(approveAnswers(target), ({ filesDeleted }) =>
      filesDeleted ? `Approved. ${name}'s files were deleted.` : "Approved.",
    );
    setApproving(false);
  }

  async function sendBack() {
    setSendingBack(true);
    const result = await run(
      sendBackAnswers({ ...target, note }),
      "Sent back.",
    );
    setSendingBack(false);
    if (result?.ok || (result && result.error === "closed")) setOpen(false);
    else if (result) setError(result.fieldErrors?.note?.[0]);
  }

  const openDialog = () => {
    setNote("");
    setError(undefined);
    setOpen(true);
  };

  return (
    <>
      <div
        data-bottom-bar
        className={cn(actionBar, "max-lg:gap-2 lg:flex lg:flex-col lg:gap-2")}
      >
        <Button
          variant="primary"
          busy={approving}
          onClick={approve}
          className={actionBarButton}
        >
          {approving ? "Approving…" : "Approve"}
        </Button>
        <Button
          disabled={approving}
          onClick={openDialog}
          className={cn(actionBarButton, "md:max-lg:hidden")}
        >
          Send back…
        </Button>
      </div>
      {/* Tablets keep only Approve in the bar. */}
      <Button
        disabled={approving}
        onClick={openDialog}
        className={cn(sideButton, "max-md:hidden lg:hidden")}
      >
        <Undo2 aria-hidden />
        Send back…
      </Button>
      <Dialog open={open} onOpenChange={(o) => !sendingBack && setOpen(o)}>
        <DialogContent
          title={`Send back to ${name}?`}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={sendingBack}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={sendingBack}
                onClick={() => void sendBack()}
              >
                Send back
              </Button>
            </>
          }
        >
          <Field
            id="send-back-note"
            label="What needs to change?"
            error={error}
          >
            {(props) => (
              <textarea
                {...props}
                required
                rows={4}
                maxLength={500}
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  setError(undefined);
                }}
                className={cn(
                  fieldClass(error),
                  "h-auto py-1.5 md:h-auto lg:h-auto",
                )}
              />
            )}
          </Field>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function Reopen({
  name,
  fileDeleted,
  className,
  ...target
}: Target & {
  name: string;
  /** Approving them deleted a file they sent. */
  fileDeleted: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function reopen() {
    setBusy(true);
    await run(reopenAnswers(target), "Reopened.");
    setBusy(false);
    setOpen(false);
  }

  return (
    <>
      <Button onClick={() => setOpen(true)} className={className}>
        <RotateCcw aria-hidden />
        Reopen…
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent
          title={`Reopen ${name}'s answers?`}
          description={
            <>
              <span className="block">
                They go back to waiting for approval, and the task is no longer
                done. {name} is told.
              </span>
              {fileDeleted && (
                <span className="mt-3 block">
                  The file they sent was deleted when it was approved, and it
                  doesn&apos;t come back. If you need it again, send the answers
                  back after you reopen them.
                </span>
              )}
            </>
          }
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={busy}
                onClick={() => void reopen()}
              >
                Reopen
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}
