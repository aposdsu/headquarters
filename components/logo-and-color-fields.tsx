"use client";

import { Upload } from "lucide-react";
import { useId, useRef, useState } from "react";
import { LogoMark } from "@/components/logo-mark";
import { Button, wrapsLabel } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { markColors } from "@/lib/chapter-color";
import { prepareLogo } from "@/lib/prepare-logo";
import { cn, within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";

// The app's logo and color fields, shared by the chapter's General settings
// and the system admin's Name and logo, which save the same values. The logo
// uploads as soon as it's chosen and is kept only when the form is saved, so
// Cancel keeps the old one.

export const COLOR = /^#[0-9a-f]{6}$/i;
export const COLOR_ERROR = "Enter a color like #003087.";

/** The logo as the form has it: unchanged, a new upload, or removed. */
export type Logo =
  | { kind: "saved" }
  | { kind: "new"; fileId: string; preview: string; notSquare: boolean }
  | { kind: "removed" };

type Upload =
  | { state: "idle" }
  | { state: "uploading" }
  | { state: "failed"; file: File }
  | { state: "refused"; reason: string };

/** Asks for a link to upload a logo of this many bytes. */
export type StartLogoUpload = (
  size: number,
) => Promise<ActionResult<{ fileId: string; url: string }>>;

/**
 * The logo being chosen: what the form will save, its upload's state, and
 * the link the preview shows (null for the letter mark).
 */
export function useLogo(savedUrl: string | null, start: StartLogoUpload) {
  const [logo, setLogo] = useState<Logo>({ kind: "saved" });
  const [upload, setUpload] = useState<Upload>({ state: "idle" });

  async function send(file: File) {
    setUpload({ state: "uploading" });
    const prepared = await prepareLogo(file);
    if (!prepared.ok) {
      setUpload({ state: "refused", reason: prepared.reason });
      return;
    }
    try {
      const link = await within15s(start(prepared.blob.size), { read: true });
      if (!link.ok) {
        const reason =
          link.error === "invalid-input" ? link.fieldErrors.size?.[0] : null;
        setUpload(
          reason ? { state: "refused", reason } : { state: "failed", file },
        );
        return;
      }
      const put = await fetch(link.data.url, {
        method: "PUT",
        body: prepared.blob,
        headers: { "content-type": "image/png" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!put.ok) throw new Error(`Upload answered ${put.status}.`);
      if (logo.kind === "new") URL.revokeObjectURL(logo.preview);
      setLogo({
        kind: "new",
        fileId: link.data.fileId,
        preview: URL.createObjectURL(prepared.blob),
        notSquare: prepared.notSquare,
      });
      setUpload({ state: "idle" });
    } catch {
      setUpload({ state: "failed", file });
    }
  }

  const previewUrl =
    logo.kind === "new"
      ? logo.preview
      : logo.kind === "saved"
        ? savedUrl
        : null;
  return {
    logo,
    upload,
    previewUrl,
    uploading: upload.state === "uploading",
    send,
    remove: () => {
      setLogo({ kind: "removed" });
      setUpload({ state: "idle" });
    },
    reset: () => {
      setLogo({ kind: "saved" });
      setUpload({ state: "idle" });
    },
    /** What a save sends for the logo: nothing when it's unchanged. */
    saving: (): { logoFileId?: string | null } =>
      logo.kind === "new"
        ? { logoFileId: logo.fileId }
        : logo.kind === "removed"
          ? { logoFileId: null }
          : {},
  };
}

/** The logo preview, with Upload logo and Remove logo and the upload's states. */
export function LogoField({
  logo,
  name,
  color,
  hint,
  status,
  error,
  onChoose,
}: {
  logo: ReturnType<typeof useLogo>;
  /** The app's name, for the letter mark. */
  name: string;
  color: string;
  hint: string;
  /** The small line beside the preview, with a logo and without. */
  status: (hasLogo: boolean) => string;
  error?: string;
  /** A file was chosen, so an earlier error goes. */
  onChoose: () => void;
}) {
  const hintId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { upload, previewUrl } = logo;
  const hasLogo = previewUrl !== null;
  const choose = (file: File) => {
    onChoose();
    void logo.send(file);
  };
  const message =
    upload.state === "refused"
      ? upload.reason
      : upload.state === "failed"
        ? "Couldn't upload."
        : error;
  return (
    <div id="logo" role="group" aria-labelledby={`${hintId}-label`}>
      <p id={`${hintId}-label`} className="font-semibold">
        Logo
      </p>
      <p id={hintId} className={cn("mt-1 text-fg-muted", TYPE.small)}>
        {hint}
      </p>
      <div className="mt-2 flex items-start gap-3">
        <div
          className="flex size-[72px] shrink-0 items-center justify-center rounded-md border border-border-default bg-canvas-subtle"
          style={markColors(color)}
        >
          <LogoMark className="size-12" name={name} logoUrl={previewUrl} />
        </div>
        <div className="flex min-w-0 flex-col items-start gap-1">
          <div className="flex flex-wrap gap-2">
            <Button
              busy={upload.state === "uploading"}
              onClick={() => fileInput.current?.click()}
              aria-describedby={message ? `${hintId} ${hintId}-error` : hintId}
              className={wrapsLabel}
            >
              {upload.state !== "uploading" && <Upload aria-hidden />}
              {upload.state === "uploading" ? "Uploading…" : "Upload logo"}
            </Button>
            {hasLogo && (
              <Button
                variant="danger-outline"
                size="small"
                onClick={() => setConfirmRemove(true)}
              >
                Remove logo
              </Button>
            )}
          </div>
          <p className={cn("text-fg-muted", TYPE.small)}>{status(hasLogo)}</p>
          {logo.logo.kind === "new" && logo.logo.notSquare && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              Your logo isn&apos;t square, so the app fits it inside the square.
            </p>
          )}
        </div>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/png"
        aria-label="Logo file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) choose(file);
        }}
      />
      {message && (
        <div role="alert">
          <FieldError id={`${hintId}-error`}>{message}</FieldError>
          {upload.state === "failed" && (
            <Button
              size="small"
              className="mt-2"
              onClick={() => choose(upload.file)}
            >
              Try again
            </Button>
          )}
        </div>
      )}
      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogContent
          title="Remove the logo?"
          description="The app shows the letter mark until you upload another."
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                onClick={() => {
                  logo.remove();
                  setConfirmRemove(false);
                }}
              >
                Remove logo
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
}

/** The color's swatch, which opens the device's own picker, and its hex field. */
export function ColorField({
  label,
  hint,
  value,
  shown,
  error,
  onChange,
}: {
  label: string;
  hint: string;
  /** As typed. */
  value: string;
  /** The color the swatch shows: what's typed once it's a color. */
  shown: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field id="color" label={label} hint={hint} error={error}>
      {(props) => (
        <div className="flex items-center gap-2">
          <label className="relative flex size-11 shrink-0 items-center justify-center lg:size-10 pointer-coarse:size-11">
            {/* Placeholder copy. Kept apart from the field's label so the hex field is that label's only field. */}
            <span className="sr-only">Open the color picker</span>
            <input
              type="color"
              value={shown.toLowerCase()}
              onChange={(e) => onChange(e.target.value.toUpperCase())}
              className="peer absolute inset-0 size-full cursor-pointer opacity-0"
            />
            <span
              aria-hidden
              className="size-10 rounded-md border border-border-field outline-offset-2 outline-(--focus-ring) peer-focus-visible:outline-2"
              style={{ backgroundColor: shown }}
            />
          </label>
          <input
            {...props}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            className={cn(fieldClass(error), "w-34 min-w-0")}
          />
        </div>
      )}
    </Field>
  );
}
