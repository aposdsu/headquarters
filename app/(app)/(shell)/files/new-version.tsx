"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { within15s } from "@/lib/utils";
import { finishVersion, startVersion } from "./actions";
import { FAILED, GONE, type ManagedFile } from "./file-actions";
import { FileInput, UploadProgress } from "./upload-progress";
import { isStuck, useDriveUpload } from "./use-drive-upload";

/**
 * "Upload a new version…": `choose` opens the device's file chooser for a
 * file, and `dialog` uploads what was chosen in its place.
 */
export function useNewVersion() {
  const input = useRef<HTMLInputElement>(null);
  const item = useRef<ManagedFile | null>(null);
  const [chosen, setChosen] = useState<{
    item: ManagedFile;
    file: File;
  } | null>(null);
  return {
    choose(of: ManagedFile) {
      item.current = of;
      input.current?.click();
    },
    dialog: (
      <>
        <FileInput
          ref={input}
          onChoose={(file) =>
            item.current && setChosen({ item: item.current, file })
          }
        />
        {chosen && (
          <NewVersionDialog {...chosen} onClose={() => setChosen(null)} />
        )}
      </>
    ),
  };
}

function NewVersionDialog({
  item,
  file,
  onClose,
}: {
  item: ManagedFile;
  file: File;
  onClose: () => void;
}) {
  // Drive swaps the file's content when the last piece arrives, so that waits
  // for "Update file", and cancelling leaves the file as it was.
  const { upload, begin, retry, arrived, finish, fail, keep } = useDriveUpload(
    (chosen) => startVersion({ fileId: item.id, ...chosen }),
    { holdLast: true },
  );
  const [updating, setUpdating] = useState(false);

  const first = useRef(() => begin(file));
  useEffect(() => void first.current(), []);

  async function update() {
    if (updating) return;
    setUpdating(true);
    try {
      if (!(await finish())) return;
      const result = await within15s(finishVersion({ fileId: item.id }));
      if (result.ok) {
        if (result.data.status !== "updated") return fail(result.data.status);
        keep();
        toast.success("Updated. The link stays the same.");
        onClose();
      } else {
        toast.error(result.error === "not-found" ? GONE.file : FAILED);
      }
    } catch {
      toast.error(FAILED);
    } finally {
      setUpdating(false);
    }
  }

  const over = isStuck(upload);
  const interrupt = (e: Event) => updating && e.preventDefault();
  return (
    <Dialog open onOpenChange={(next) => !next && !updating && onClose()}>
      <DialogContent
        title={`New version of ${item.name}`}
        // Closing over an upload changes nothing, so it doesn't ask.
        changed={false}
        onInteractOutside={interrupt}
        onEscapeKeyDown={interrupt}
        hideX={over}
        footer={
          over ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <DialogClose asChild>
                <Button disabled={updating}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={updating}
                disabled={upload.state !== "ready"}
                onClick={() => void update()}
              >
                {updating ? "Updating…" : "Update file"}
              </Button>
            </>
          )
        }
      >
        {upload.state === "cant" ? (
          <Flash variant="danger">
            {upload.gone ? (
              GONE.file
            ) : (
              <>
                <span className="block font-semibold">
                  You can&apos;t add files right now.
                </span>
                <span className="block">
                  Ask an admin if you think you should.
                </span>
              </>
            )}
          </Flash>
        ) : (
          upload.state !== "empty" && (
            <UploadProgress
              upload={upload}
              // Content that's all in Drive only needs recording.
              onRetry={() =>
                void (upload.state === "too-fast" && arrived()
                  ? update()
                  : retry())
              }
              orLink={false}
              onChoose={(next) => void begin(next)}
            />
          )
        )}
      </DialogContent>
    </Dialog>
  );
}
