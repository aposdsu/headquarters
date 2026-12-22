"use client";

import { Camera, Trash2, Upload as UploadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { putFile, UploadRow, type Upload } from "@/components/add-file-dialog";
import { FileRow, FileRows } from "@/components/file-row";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { uploadDetail } from "@/lib/file-detail";
import { prepareUpload } from "@/lib/prepare-upload";
import type { UploadSettings } from "@/lib/uploads";
import { cn, within15s } from "@/lib/utils";
import type { FileAnswer, FormQuestion } from "@/server/task-form-model";
import { discardUpload, finishUpload, startUpload } from "../../actions";

// A File upload question: one image or PDF, uploaded as soon as it's chosen.
// The answer changes only once the upload is done, and a file already sent
// stays in HQ until the answers are sent without it, so Cancel keeps it.

const ACCEPT = "image/png,image/jpeg,application/pdf";
const FAILED = "Upload failed.";

/** A file in the form, with what its row says while the page is open. */
export type HeldFile = FileAnswer & {
  contentType?: string;
  size?: number;
  /** Already deleted from HQ; only its name is left. */
  deleted?: boolean;
};

/** Focuses the first control on screen in a question made of several. */
export function focusControl(question: HTMLElement | null) {
  const controls = question?.querySelectorAll<HTMLElement>("button, input");
  [...(controls ?? [])]
    .find((c) => c.getClientRects().length > 0)
    ?.focus({ preventScroll: true });
}

export function FileQuestion({
  q,
  taskId,
  value,
  sent,
  inDraft,
  settings,
  error,
  onChange,
  onBusy,
}: {
  q: FormQuestion;
  taskId: string;
  value: HeldFile | null;
  /** The file already in the answers sent, which only sending again deletes. */
  sent: string | null;
  /** Whether the draft saved in this browser names the file: a reload lists it. */
  inDraft: (fileId: string) => boolean;
  /** Null shows the question without letting anything upload. */
  settings: UploadSettings | null;
  error?: string;
  onChange: (file: HeldFile | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = `q-${q.id}`;
  const question = useRef<HTMLDivElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [row, setRow] = useState<Upload | null>(null);
  // The upload going on now; an older one's answers are ignored.
  const current = useRef<{ key: string; abort?: () => void } | null>(null);
  // A reload before sending brings this file back again, so it stays in HQ
  // until the answers are sent without it.
  const restored = useRef<string>(undefined);
  useKeptControl(question, {
    get: () => value,
    set: (kept) => {
      const file = kept as HeldFile | null;
      restored.current = file?.fileId;
      onChange(file);
    },
  });

  useEffect(
    () => () => {
      current.current?.abort?.();
      current.current = null;
    },
    [],
  );

  // Choosing, removing and finishing an upload each replace the button that had
  // the focus, so the one now in its place takes it.
  const used = useRef(false);
  useEffect(() => {
    if (used.current && document.activeElement === document.body) {
      focusControl(question.current);
    }
  }, [row?.state, value?.fileId]);

  const discard = (fileId?: string) => {
    if (
      fileId &&
      fileId !== sent &&
      fileId !== restored.current &&
      !inDraft(fileId)
    ) {
      void discardUpload(fileId).catch(() => undefined);
    }
  };

  function stop() {
    current.current?.abort?.();
    current.current = null;
    discard(row?.fileId);
    setRow(null);
    onBusy(false);
  }

  async function upload(file?: File) {
    if (!file || !settings) return;
    used.current = true;
    if (current.current) stop();
    const key = crypto.randomUUID();
    const mine: { key: string; abort?: () => void } = { key };
    current.current = mine;
    const live = () => current.current === mine;
    const patch = (part: Partial<Upload>) => {
      if (live()) setRow((r) => (r ? { ...r, ...part } : r));
    };
    const fail = (problem: string, retry?: File) => {
      if (!live()) return;
      patch({ state: "failed", problem, retry, fileId: undefined });
      current.current = null;
      onBusy(false);
    };
    setRow({
      key,
      name: file.name,
      state: "uploading",
      loaded: 0,
      total: file.size,
      contentType: file.type,
      thumbnail: null,
    });
    onBusy(true);
    let fileId: string | undefined;
    try {
      const prepared = await prepareUpload(file, "graphic", settings);
      if (!live()) return;
      if (!prepared.ok) return fail(prepared.reason);
      const { blob, type } = prepared;
      patch({ total: blob.size, contentType: type });
      // The form isn't saved by an upload, only by sending it.
      const link = await within15s(
        startUpload({ taskId, contentType: type, size: blob.size }),
        { read: true },
      );
      if (link.ok) fileId = link.data.fileId;
      if (!live()) return discard(fileId);
      if (!link.ok) {
        const reason =
          link.error === "invalid-input" ? link.fieldErrors.size?.[0] : null;
        return fail(reason ?? FAILED, reason ? undefined : file);
      }
      patch({ fileId });
      const put = await putFile(
        link.data.url,
        blob,
        type,
        (loaded) => patch({ loaded }),
        (abort) => {
          mine.abort = abort;
        },
      );
      if (!live()) return;
      const done =
        put &&
        (await within15s(finishUpload(link.data.fileId), { read: true }));
      if (!live()) return;
      if (!done || !done.ok) {
        discard(fileId);
        return fail(FAILED, file);
      }
      discard(value?.fileId);
      current.current = null;
      setRow(null);
      onBusy(false);
      onChange({
        fileId: link.data.fileId,
        name: file.name.slice(0, 200),
        contentType: type,
        size: blob.size,
      });
    } catch {
      discard(fileId);
      fail(FAILED, file);
    }
  }

  const chosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    void upload(file);
  };
  const describedBy = [
    `${id}-hint`,
    !settings && `${id}-off`,
    error && `${id}-error`,
  ]
    .filter(Boolean)
    .join(" ");
  const pick = () => chooser.current?.click();

  return (
    <div
      ref={question}
      id={id}
      role="group"
      aria-labelledby={`${id}-label`}
      aria-describedby={describedBy}
    >
      <p id={`${id}-label`} className="font-semibold">
        {q.label || <span className="text-fg-muted">Untitled question</span>}
        {!q.required && (
          <span className="font-normal text-fg-muted"> (Optional)</span>
        )}
      </p>
      <p id={`${id}-hint`} className={cn("mt-1 text-fg-muted", TYPE.small)}>
        {q.help && <span className="block">{q.help}</span>}
        {/* Placeholder copy, not yet worded by the designer. */}
        One image or PDF up to 10 MB. Only you and the people who approve this
        task can see it.
      </p>
      {/* The buttons open these, so nobody meets either one twice. */}
      <input
        ref={chooser}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={chosen}
      />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={chosen}
      />
      {!row && !value && (
        <div className="mt-2">
          <div className="flex gap-2 md:hidden">
            <Button
              className="flex-1"
              disabled={!settings}
              aria-describedby={describedBy}
              onClick={() => camera.current?.click()}
            >
              <Camera aria-hidden />
              Take a photo
            </Button>
            <Button
              className="flex-1"
              disabled={!settings}
              aria-describedby={describedBy}
              onClick={pick}
            >
              <UploadIcon aria-hidden />
              Choose file
            </Button>
          </div>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setOver(settings !== null);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              void upload(e.dataTransfer.files[0]);
            }}
            className={cn(
              "hidden flex-col items-center gap-2 rounded-md border p-6 text-center md:flex",
              over
                ? "border-accent-emphasis bg-accent-muted"
                : "border-dashed border-border-field bg-canvas-subtle",
            )}
          >
            <UploadIcon aria-hidden className="size-6 text-fg-muted" />
            <p>
              {over ? (
                "Drop to upload"
              ) : (
                <>
                  Drag a file here or{" "}
                  <button
                    type="button"
                    disabled={!settings}
                    aria-describedby={describedBy}
                    onClick={pick}
                    className="text-link disabled:text-fg-muted"
                  >
                    choose a file
                  </button>
                </>
              )}
            </p>
          </div>
        </div>
      )}
      {(row || value) && (
        <div className="mt-2">
          <FileRows>
            {row && (
              <UploadRow
                row={row}
                onRemove={() => {
                  used.current = true;
                  stop();
                }}
                onRetry={() => void upload(row.retry)}
              />
            )}
            {/* A replacement that failed leaves the file before it in place. */}
            {value && (!row || row.state === "failed") && (
              <FileRow
                kind={
                  value.contentType?.startsWith("image/") ? "image" : "document"
                }
                name={value.name}
                thumbnail={
                  !value.deleted && value.contentType?.startsWith("image/")
                    ? `/tasks/${taskId}/files/${value.fileId}`
                    : null
                }
                // Placeholder copy, not yet worded by the designer.
                detail={
                  value.deleted
                    ? "Deleted"
                    : value.contentType && value.size
                      ? uploadDetail(value.contentType, value.size)
                      : null
                }
                href={
                  value.deleted
                    ? undefined
                    : `/tasks/${taskId}/files/${value.fileId}`
                }
                actions={
                  <>
                    <Button
                      size="small"
                      aria-label={`Replace ${value.name}`}
                      aria-describedby={describedBy}
                      onClick={pick}
                    >
                      Replace
                    </Button>
                    <Button
                      variant="invisible"
                      size="icon"
                      aria-label={`Remove ${value.name}`}
                      onClick={() => {
                        used.current = true;
                        discard(value.fileId);
                        onChange(null);
                      }}
                    >
                      <Trash2 aria-hidden className="text-fg-muted" />
                    </Button>
                  </>
                }
              />
            )}
          </FileRows>
        </div>
      )}
      {!settings && (
        <p id={`${id}-off`} className={cn("mt-1 text-fg-muted", TYPE.small)}>
          Uploading is off in the preview.
        </p>
      )}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}
