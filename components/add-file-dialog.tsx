"use client";

import {
  Check,
  CircleAlert,
  Link as LinkIcon,
  LoaderCircle,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FileRow, FileRows, type FileKind } from "@/components/file-row";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TYPE } from "@/components/ui/type";
import {
  fileKind,
  fileSize,
  linkDetail,
  uploadDetail,
} from "@/lib/file-detail";
import { prepareUpload } from "@/lib/prepare-upload";
import {
  refusal,
  wrongKind,
  type Level,
  type UploadSettings,
} from "@/lib/uploads";
import { cn, within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { LinkToAdd } from "@/server/links/previews";

// The Add file dialog: upload one or several files into HQ's own storage, or
// attach a link HQ has checked anyone can open. Uploads happen here, so the
// form behind it never waits on one. Switching sides clears the other, and
// closing it deletes any upload that wasn't added.

/** A file the dialog hands back when "Add file" is pressed. */
export type AddedFile =
  | {
      type: "upload";
      fileId: string;
      name: string;
      detail: string;
      kind: FileKind;
      /** The image itself, while the page is open; null for a document. */
      thumbnail: string | null;
    }
  | {
      type: "link";
      url: string;
      name: string;
      detail: string;
      kind: "link";
      thumbnail: string | null;
    };

/** What uploading needs from the screen: its actions and its rules. */
export type UploadRules = {
  level: Level;
  settings: UploadSettings;
  /** A signed link to upload one file of this type and size. */
  start: (file: {
    contentType: string;
    size: number;
  }) => Promise<ActionResult<{ fileId: string; url: string }>>;
  finish: (fileId: string) => Promise<ActionResult<unknown>>;
  /** Deletes an upload that won't be added. */
  discard: (fileId: string) => Promise<unknown>;
};

export type Upload = {
  key: string;
  name: string;
  state: "uploading" | "done" | "failed";
  loaded: number;
  total: number;
  contentType: string;
  /** Why it failed, for the row. */
  problem?: string;
  /** Upload failed partway: worth trying again. */
  retry?: File;
  fileId?: string;
  thumbnail: string | null;
  abort?: () => void;
};

type LinkState =
  | { state: "empty" }
  | { state: "typed" }
  | { state: "checking" }
  | { state: "checked"; url: string; result: LinkToAdd };

const ACCEPT = "image/png,image/jpeg,application/pdf";
const FAILED = "Couldn't upload.";

// What a link's check found, in the check row's two lines.
const PROBLEMS: Record<
  Exclude<LinkToAdd["opens"], "public">,
  [string, string]
> = {
  "sign-in": [
    "It asks people to sign in.",
    "Share it so anyone with the link can view, then paste it again.",
  ],
  "not-found": [
    "That page doesn't exist.",
    "Check the link, or ask whoever sent it for a new one.",
  ],
  unreachable: ["The app couldn't reach it.", "Check the link and try again."],
  "not-a-link": [
    "That isn't a link.",
    "Paste a whole address, starting with https://.",
  ],
};

/** PUTs the bytes to the signed link, reporting progress; resolves to whether it worked. */
export function putFile(
  url: string,
  blob: Blob,
  type: string,
  onProgress: (loaded: number) => void,
  onAbort: (abort: () => void) => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", type);
    request.upload.onprogress = (e) => onProgress(e.loaded);
    request.onload = () =>
      resolve(request.status >= 200 && request.status < 300);
    request.onerror = () => resolve(false);
    request.onabort = () => resolve(false);
    request.ontimeout = () => resolve(false);
    // A minute is plenty for 10 MB on a slow phone; past it the row says so.
    request.timeout = 60_000;
    onAbort(() => request.abort());
    request.send(blob);
  });
}

export function AddFileDialog({
  open,
  onOpenChange,
  uploadHint,
  rules,
  checkLink,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What this place takes, under the drop area. */
  uploadHint: string;
  rules: UploadRules;
  checkLink: (url: string) => Promise<ActionResult<LinkToAdd>>;
  /** Adds the files; answers null once added, or why it couldn't. */
  onAdd: (files: AddedFile[]) => Promise<string | null>;
}) {
  const [side, setSide] = useState<"upload" | "link">("upload");
  const [uploads, setUploads] = useState<Upload[]>([]);
  const uploadsRef = useRef<Upload[]>([]);
  const [address, setAddress] = useState("");
  const [link, setLink] = useState<LinkState>({ state: "empty" });
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const checkRound = useRef(0);

  const change = (next: (rows: Upload[]) => Upload[]) => {
    uploadsRef.current = next(uploadsRef.current);
    setUploads(uploadsRef.current);
  };
  const patch = (key: string, part: Partial<Upload>) =>
    change((rows) => rows.map((r) => (r.key === key ? { ...r, ...part } : r)));

  /** Stops an upload and deletes whatever of it HQ made. */
  const drop = (row: Upload) => {
    row.abort?.();
    if (row.fileId) void rules.discard(row.fileId).catch(() => undefined);
    if (row.thumbnail) URL.revokeObjectURL(row.thumbnail);
    change((rows) => rows.filter((r) => r.key !== row.key));
  };
  const clearUploads = () => uploadsRef.current.forEach(drop);
  const clearLink = () => {
    checkRound.current++;
    setAddress("");
    setLink({ state: "empty" });
  };

  async function upload(file: File, key = crypto.randomUUID()) {
    const isImage = file.type.startsWith("image/");
    change((rows) => [
      ...rows.filter((r) => r.key !== key),
      {
        key,
        name: file.name,
        state: "uploading",
        loaded: 0,
        total: file.size,
        contentType: file.type,
        thumbnail: null,
      },
    ]);
    if (!["image/png", "image/jpeg", "application/pdf"].includes(file.type)) {
      // Its size doesn't matter: a smaller one would be refused too.
      const problem = refusal(file.type, 0, rules.settings) ?? wrongKind();
      return patch(key, { state: "failed", problem });
    }
    const prepared = await prepareUpload(file, rules.level, rules.settings);
    if (!prepared.ok) {
      return patch(key, { state: "failed", problem: prepared.reason });
    }
    const { blob, type } = prepared;
    patch(key, {
      total: blob.size,
      contentType: type,
      thumbnail: isImage ? URL.createObjectURL(blob) : null,
    });
    try {
      const link = await within15s(
        rules.start({ contentType: type, size: blob.size }),
        { read: true },
      );
      if (!uploadsRef.current.some((r) => r.key === key)) return;
      if (!link.ok) {
        const reason =
          link.error === "invalid-input" ? link.fieldErrors.size?.[0] : null;
        return patch(key, {
          state: "failed",
          problem: reason ?? FAILED,
          retry: reason ? undefined : file,
        });
      }
      patch(key, { fileId: link.data.fileId });
      const sent = await putFile(
        link.data.url,
        blob,
        type,
        (loaded) => patch(key, { loaded }),
        (abort) => patch(key, { abort }),
      );
      if (!uploadsRef.current.some((r) => r.key === key)) return;
      const done =
        sent &&
        (await within15s(rules.finish(link.data.fileId), { read: true }));
      if (!done || !done.ok) {
        void rules.discard(link.data.fileId).catch(() => undefined);
        return patch(key, {
          state: "failed",
          problem: FAILED,
          retry: file,
          fileId: undefined,
        });
      }
      patch(key, { state: "done", loaded: blob.size, abort: undefined });
    } catch {
      patch(key, { state: "failed", problem: FAILED, retry: file });
    }
  }

  async function check(raw: string) {
    const typed = raw.trim();
    if (!typed) return setLink({ state: "empty" });
    const round = ++checkRound.current;
    setLink({ state: "checking" });
    let result: LinkToAdd = {
      opens: "unreachable",
      name: null,
      site: null,
      thumbnail: null,
    };
    try {
      const answer = await within15s(checkLink(typed), { read: true });
      if (answer.ok) result = answer.data;
    } catch {
      // Unreachable, as above.
    }
    if (round === checkRound.current) {
      setLink({ state: "checked", url: typed, result });
    }
  }

  const close = (next: boolean) => {
    if (next || adding) return;
    clearUploads();
    clearLink();
    setSide("upload");
    setFailure(null);
    onOpenChange(false);
  };

  const ready = uploads.filter((u) => u.state === "done");
  const busy = uploads.some((u) => u.state === "uploading");
  const passed =
    link.state === "checked" && link.result.opens === "public" ? link : null;
  // The button counts every file on its way in, and waits for all of them.
  const coming = uploads.filter((u) => u.state !== "failed").length;
  const count = side === "upload" ? coming : passed ? 1 : 0;
  const canAdd = side === "upload" ? ready.length > 0 && !busy : !!passed;

  async function add() {
    if (!canAdd || adding) return;
    const files: AddedFile[] =
      side === "upload"
        ? ready.map((u) => ({
            type: "upload",
            fileId: u.fileId!,
            name: u.name,
            detail: uploadDetail(u.contentType, u.total),
            kind: u.contentType.startsWith("image/") ? "image" : "document",
            thumbnail: u.thumbnail,
          }))
        : [
            {
              type: "link",
              url: passed!.url,
              name: passed!.result.name!,
              detail: linkDetail(passed!.result.site!),
              kind: "link",
              thumbnail: passed!.result.thumbnail,
            },
          ];
    setAdding(true);
    setFailure(null);
    const problem = await onAdd(files);
    setAdding(false);
    if (problem) return setFailure(problem);
    // Handed over: closing no longer deletes them.
    change(() => []);
    clearLink();
    setSide("upload");
    onOpenChange(false);
  }

  const label =
    side === "upload" && count > 1 ? `Add ${count} files` : "Add file";

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title="Add file"
        // Closing over an upload or a link adds nothing, so it doesn't ask.
        changed={false}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={adding}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              disabled={!canAdd}
              busy={adding}
              onClick={() => void add()}
            >
              {adding ? "Adding…" : label}
            </Button>
          </>
        }
      >
        {failure && (
          <Flash variant="danger" className="mb-4">
            {failure}
          </Flash>
        )}
        {/* Its name is placeholder copy, not yet worded by the designer. */}
        <SegmentedControl
          label="Add a file by"
          fill
          value={side}
          options={[
            { value: "upload", label: "Upload", icon: Upload },
            { value: "link", label: "Link", icon: LinkIcon },
          ]}
          onChange={(next) => {
            if (next === side) return;
            if (next === "link") clearUploads();
            else clearLink();
            setSide(next);
          }}
        />
        <div className="mt-4">
          {side === "upload" ? (
            <>
              {/* The buttons open it, so nobody meets it as a second control. */}
              <input
                ref={picker}
                id="add-file-input"
                type="file"
                multiple
                accept={ACCEPT}
                aria-label="Choose files"
                className="hidden"
                onChange={(e) => {
                  const chosen = [...(e.target.files ?? [])];
                  e.target.value = "";
                  chosen.forEach((f) => void upload(f));
                }}
              />
              <Button
                className="w-full md:hidden"
                onClick={() => picker.current?.click()}
              >
                <Upload aria-hidden />
                Choose files
              </Button>
              <p className={cn("mt-1 text-fg-muted md:hidden", TYPE.small)}>
                {uploadHint}
              </p>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(true);
                }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(false);
                  [...e.dataTransfer.files].forEach((f) => void upload(f));
                }}
                className={cn(
                  "hidden flex-col items-center gap-2 rounded-md border p-6 text-center md:flex",
                  over
                    ? "border-accent-emphasis bg-accent-muted"
                    : "border-dashed border-border-field bg-canvas-subtle",
                )}
              >
                <Upload aria-hidden className="size-6 text-fg-muted" />
                <p>
                  {over ? (
                    "Drop to upload"
                  ) : (
                    <>
                      Drag files here or{" "}
                      <button
                        type="button"
                        onClick={() => picker.current?.click()}
                        className="font-semibold text-link underline"
                      >
                        choose files
                      </button>
                    </>
                  )}
                </p>
                <p className={cn("text-fg-muted", TYPE.small)}>{uploadHint}</p>
              </div>
              {uploads.length > 0 && (
                <div className="mt-4">
                  <FileRows>
                    {uploads.map((u) => (
                      <UploadRow
                        key={u.key}
                        row={u}
                        onRemove={() => drop(u)}
                        onRetry={() => u.retry && void upload(u.retry, u.key)}
                      />
                    ))}
                  </FileRows>
                </div>
              )}
            </>
          ) : (
            <LinkSide
              address={address}
              link={link}
              onType={(value) => {
                checkRound.current++;
                setAddress(value);
                setLink(value.trim() ? { state: "typed" } : { state: "empty" });
              }}
              onCheck={(value) => void check(value)}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function UploadRow({
  row,
  onRemove,
  onRetry,
}: {
  row: Upload;
  onRemove: () => void;
  onRetry: () => void;
}) {
  const kind: FileKind = row.contentType.startsWith("image/")
    ? "image"
    : "document";
  if (row.state === "failed") {
    return (
      <FileRow
        kind={kind}
        name={row.name}
        detail={row.problem}
        failed
        actions={
          <Button
            variant="invisible"
            size="icon"
            aria-label={`Dismiss ${row.name}`}
            onClick={onRemove}
          >
            <X aria-hidden className="text-fg-muted" />
          </Button>
        }
      >
        {row.retry && (
          <Button size="small" className="mt-2" onClick={onRetry}>
            Try again
          </Button>
        )}
      </FileRow>
    );
  }
  if (row.state === "uploading") {
    return (
      <FileRow
        kind={kind}
        name={row.name}
        detail={`${fileKind(row.contentType)} · ${fileSize(row.loaded)} of ${fileSize(row.total)}`}
        thumbnail={row.thumbnail}
        actions={
          <Button
            variant="invisible"
            size="icon"
            aria-label={`Stop uploading ${row.name}`}
            onClick={onRemove}
          >
            <X aria-hidden className="text-fg-muted" />
          </Button>
        }
      >
        <span
          role="progressbar"
          aria-label={`Uploading ${row.name}`}
          aria-valuemin={0}
          aria-valuemax={row.total}
          aria-valuenow={row.loaded}
          className="mt-2 block h-1 overflow-hidden rounded-full bg-progress-track"
        >
          <span
            className="block h-full bg-accent-emphasis"
            style={{ width: `${(row.loaded / Math.max(1, row.total)) * 100}%` }}
          />
        </span>
      </FileRow>
    );
  }
  return (
    <FileRow
      kind={kind}
      name={row.name}
      detail={uploadDetail(row.contentType, row.total)}
      thumbnail={row.thumbnail}
      actions={
        <Button
          variant="invisible"
          size="icon"
          aria-label={`Remove ${row.name}`}
          onClick={onRemove}
        >
          <Trash2 aria-hidden className="text-fg-muted" />
        </Button>
      }
    />
  );
}

function LinkSide({
  address,
  link,
  onType,
  onCheck,
}: {
  address: string;
  link: LinkState;
  onType: (value: string) => void;
  onCheck: (value: string) => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Runs `then` once typing has paused for a second; null just cancels. */
  const later = (then: (() => unknown) | null) => {
    clearTimeout(timer.current);
    if (then) timer.current = setTimeout(then, 1_000);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div>
      <label htmlFor="add-file-link" className="block font-semibold">
        Link
      </label>
      <div className="relative mt-2">
        <LinkIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
        />
        <input
          id="add-file-link"
          type="url"
          inputMode="url"
          autoFocus
          value={address}
          maxLength={2048}
          placeholder="Paste a link to a file or page"
          onChange={(e) => {
            const value = e.target.value;
            onType(value);
            // A pause after typing (or an address dropped or filled in) is
            // checked too, not only a paste or leaving the field.
            later(() => value.trim() && onCheck(value));
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text/plain");
            e.preventDefault();
            later(null);
            onType(pasted);
            onCheck(pasted);
          }}
          onBlur={() => {
            later(null);
            if (link.state === "typed") onCheck(address);
          }}
          className={cn(fieldClass(), "pl-9")}
        />
      </div>
      <div aria-live="polite" className="mt-3">
        {link.state === "checking" && (
          <p className="flex items-center gap-2 text-fg-muted">
            <LoaderCircle
              aria-hidden
              className="size-4 animate-spin motion-reduce:animate-none"
            />
            Checking the link…
          </p>
        )}
        {link.state === "checked" &&
          (link.result.opens === "public" ? (
            <>
              <FileRows>
                <FileRow
                  kind="link"
                  name={link.result.name!}
                  detail={linkDetail(link.result.site!)}
                  thumbnail={link.result.thumbnail}
                />
              </FileRows>
              <p className="mt-4 flex items-center gap-2">
                <Check aria-hidden className="size-4 text-success-fg" />
                Anyone can open it
              </p>
            </>
          ) : (
            <div className="flex gap-2">
              <CircleAlert
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-danger-fg"
              />
              <p>
                <span className="block">{PROBLEMS[link.result.opens][0]}</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {PROBLEMS[link.result.opens][1]}
                </span>
              </p>
            </div>
          ))}
      </div>
    </div>
  );
}
