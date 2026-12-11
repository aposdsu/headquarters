"use client";

import { CircleAlert, Upload } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { LogoMark } from "@/components/logo-mark";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { prepareLogo } from "@/lib/prepare-logo";
import { US_TIME_ZONES } from "@/lib/time-zones";
import { cn, within15s } from "@/lib/utils";
import { onChapterColor } from "@/lib/chapter-color";
import { saveGeneral, startLogoUpload } from "../../actions";

// DESIGN.md › Chapter settings › General and Components › Logo and color
// fields. The logo uploads as soon as it's chosen and is kept only when the
// form is saved, so Cancel keeps the old one.

type Fields = { name: string; timeZone: string; color: string };
type Errors = Partial<Record<keyof Fields | "logo", string>>;

/** The logo as the form has it: unchanged, a new upload, or removed. */
type Logo =
  | { kind: "saved" }
  | { kind: "new"; fileId: string; preview: string; notSquare: boolean }
  | { kind: "removed" };

type Upload =
  | { state: "idle" }
  | { state: "uploading" }
  | { state: "failed"; file: File }
  | { state: "refused"; reason: string };

const COLOR = /^#[0-9a-f]{6}$/i;
// Stored files belong to a record; the chapter's settings have no id of
// their own, so the logo belongs to the nil id.
const CHAPTER = "00000000-0000-0000-0000-000000000000";

function check({ name, color }: Fields): Errors {
  const errors: Errors = {};
  const trimmed = name.trim();
  if (!trimmed) errors.name = "Enter the chapter's name.";
  else if (trimmed.length > 24) {
    errors.name = "Keep the name to 24 characters or fewer.";
  }
  if (!COLOR.test(color.trim())) errors.color = "Enter a color like #003087.";
  return errors;
}

export function GeneralForm({
  saved,
  logoUrl,
  otherZones,
}: {
  saved: Fields;
  logoUrl: string | null;
  otherZones: { value: string; label: string }[];
}) {
  const [fields, setFields] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [logo, setLogo] = useState<Logo>({ kind: "saved" });
  const [upload, setUpload] = useState<Upload>({ state: "idle" });
  const [saving, setSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const set = (key: keyof Fields) => (value: string) => {
    const next = { ...fields, [key]: value };
    setFields(next);
    // Fields already shown as wrong are checked again as they change.
    if (checked) setErrors((e) => ({ ...check(next), logo: e.logo }));
  };

  const previewUrl =
    logo.kind === "new" ? logo.preview : logo.kind === "saved" ? logoUrl : null;
  const hasLogo = previewUrl !== null;
  const color = COLOR.test(fields.color.trim())
    ? fields.color.trim()
    : saved.color;
  const uploading = upload.state === "uploading";

  async function sendLogo(file: File) {
    setUpload({ state: "uploading" });
    const prepared = await prepareLogo(file);
    if (!prepared.ok) {
      setUpload({ state: "refused", reason: prepared.reason });
      return;
    }
    try {
      const link = await within15s(
        startLogoUpload({
          kind: "logo",
          contentType: "image/png",
          size: prepared.blob.size,
          belongsToType: "chapter-settings",
          belongsToId: CHAPTER,
        }),
      );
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

  function cancel() {
    setFields(saved);
    setErrors({});
    setChecked(false);
    setLogo({ kind: "saved" });
    setUpload({ state: "idle" });
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || uploading) return;
    const found = check(fields);
    setChecked(true);
    setErrors(found);
    const first = (["name", "color"] as const).find((k) => found[k]);
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(
        saveGeneral({
          name: fields.name.trim(),
          timeZone: fields.timeZone,
          color: fields.color.trim(),
          ...(logo.kind === "new" && { logoFileId: logo.fileId }),
          ...(logo.kind === "removed" && { logoFileId: null }),
        }),
      );
      if (result.ok) {
        setLogo({ kind: "saved" });
        setChecked(false);
        toast.success("Saved.");
      } else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({
          name: f.name?.[0],
          timeZone: f.timeZone?.[0],
          color: f.color?.[0],
          logo: f.fileId?.[0],
        });
      } else {
        throw new Error(result.error);
      }
    } catch {
      // Placeholder copy, after DESIGN.md › Error states › An action failed.
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={saving}
        disabled={uploading}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {saving ? "Saving…" : uploading ? "Uploading…" : "Save changes"}
      </Button>
      <Button
        variant={bar ? "invisible" : "default"}
        size={bar ? "bar" : "control"}
        onClick={cancel}
        disabled={saving}
      >
        Cancel
      </Button>
    </>
  );

  return (
    <form onSubmit={save} noValidate className="pb-[69px] lg:pb-0">
      <div className="flex flex-col gap-4">
        <Field
          id="name"
          label="Name"
          hint={`HQ calls itself "${fields.name.trim() || "…"} HQ" in the app bar, on the sign-in page and in emails. Keep it short so it fits the app bar.`}
          error={errors.name}
        >
          {(props) => (
            <input
              {...props}
              value={fields.name}
              onChange={(e) => set("name")(e.target.value)}
              autoComplete="off"
              className={field(errors.name)}
            />
          )}
        </Field>

        <Field
          id="timeZone"
          label="Time zone"
          hint="Event times, due dates and the audit log use it."
          error={errors.timeZone}
        >
          {(props) => (
            <select
              {...props}
              value={fields.timeZone}
              onChange={(e) => set("timeZone")(e.target.value)}
              className={cn(field(errors.timeZone), "md:w-80")}
            >
              {US_TIME_ZONES.map((z) => (
                <option key={z.value} value={z.value}>
                  {z.label}
                </option>
              ))}
              <hr />
              {otherZones.map((z) => (
                <option key={z.value} value={z.value}>
                  {z.label}
                </option>
              ))}
            </select>
          )}
        </Field>

        <LogoField
          previewUrl={previewUrl}
          hasLogo={hasLogo}
          notSquare={logo.kind === "new" && logo.notSquare}
          upload={upload}
          error={errors.logo}
          fileInput={fileInput}
          onChoose={(file) => {
            setErrors((e) => ({ ...e, logo: undefined }));
            void sendLogo(file);
          }}
          onRemove={() => setConfirmRemove(true)}
        />

        <Field
          id="color"
          label="Chapter color"
          hint="Used only for the logo mark, the app icon and the installed app's opening screen."
          error={errors.color}
        >
          {(props) => (
            <div className="flex items-center gap-2">
              <label className="relative flex size-11 shrink-0 items-center justify-center lg:size-10 pointer-coarse:size-11">
                {/* Placeholder copy. Kept apart from "Chapter color" so the hex field is that field's only label. */}
                <span className="sr-only">Open the color picker</span>
                <input
                  type="color"
                  value={color.toLowerCase()}
                  onChange={(e) => set("color")(e.target.value.toUpperCase())}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                />
                <span
                  aria-hidden
                  className="size-10 rounded-md border border-border-field"
                  style={{ backgroundColor: color }}
                />
              </label>
              <input
                {...props}
                value={fields.color}
                onChange={(e) => set("color")(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className={cn(field(errors.color), "w-[136px]")}
              />
            </div>
          )}
        </Field>
        <div>
          <div className="flex min-h-14 items-center gap-2 rounded-md border border-border-default bg-canvas-subtle px-3">
            <span
              className="contents"
              style={
                {
                  "--chapter": color,
                  "--on-chapter": onChapterColor(color),
                } as React.CSSProperties
              }
            >
              <LogoMark className="size-7" logoUrl={previewUrl} />
            </span>
            <span className="min-w-0 flex-1 truncate font-semibold">
              {fields.name.trim() || "…"} HQ
            </span>
            <span className="text-[13px] leading-[18px] text-fg-muted lg:text-xs">
              Preview
            </span>
          </div>
          <p className="mt-1 text-[13px] leading-[18px] text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]">
            HQ puts white or dark letters on the color, whichever is easier to
            read.
          </p>
        </div>
      </div>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div className="fixed inset-x-0 bottom-[calc(48px+env(safe-area-inset-bottom))] z-20 flex min-h-[69px] items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[480px]:bottom-[calc(56px+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden">
        {buttons(true)}
      </div>

      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogContent
          title="Remove the logo?"
          description="HQ shows the placeholder mark until you upload another."
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                onClick={() => {
                  setLogo({ kind: "removed" });
                  setUpload({ state: "idle" });
                  setConfirmRemove(false);
                }}
              >
                Remove logo
              </Button>
            </>
          }
        />
      </Dialog>
    </form>
  );
}

const field = (error?: string) =>
  cn(
    "h-9 w-full rounded-md border bg-canvas px-3 text-base leading-6 md:h-10 lg:h-8 lg:text-sm lg:leading-5",
    error ? "border-danger-fg" : "border-border-field",
  );

const small =
  "text-[13px] leading-[18px] md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]";

/** A label, its hint, the control and its error (DESIGN.md › Fields). */
function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: (props: {
    id: string;
    "aria-describedby"?: string;
    "aria-invalid"?: true;
  }) => ReactNode;
}) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  return (
    <div>
      <label htmlFor={id} className="block font-semibold">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className={cn("mt-1 text-fg-muted", small)}>
          {hint}
        </p>
      )}
      <div className="mt-2">
        {children({
          id,
          "aria-describedby": describedBy || undefined,
          "aria-invalid": error ? true : undefined,
        })}
      </div>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className={cn("mt-1 flex gap-1 text-danger-fg", small)}>
      <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
      {children}
    </p>
  );
}

/** DESIGN.md › Components › Logo and color fields, with the upload's states. */
function LogoField({
  previewUrl,
  hasLogo,
  notSquare,
  upload,
  error,
  fileInput,
  onChoose,
  onRemove,
}: {
  previewUrl: string | null;
  hasLogo: boolean;
  notSquare: boolean;
  upload: Upload;
  error?: string;
  fileInput: React.RefObject<HTMLInputElement | null>;
  onChoose: (file: File) => void;
  onRemove: () => void;
}) {
  const hintId = useId();
  const message =
    upload.state === "refused"
      ? upload.reason
      : upload.state === "failed"
        ? "Upload failed."
        : error;
  return (
    <div role="group" aria-labelledby={`${hintId}-label`}>
      <p id={`${hintId}-label`} className="font-semibold">
        Logo
      </p>
      <p id={hintId} className={cn("mt-1 text-fg-muted", small)}>
        A PNG with a transparent background, at least 512 × 512 pixels.
      </p>
      <div className="mt-2 flex items-start gap-3">
        <div className="flex size-[72px] shrink-0 items-center justify-center rounded-md border border-border-default bg-canvas-subtle">
          <LogoMark className="size-12" logoUrl={previewUrl} />
        </div>
        <div className="flex min-w-0 flex-col items-start gap-1">
          <div className="flex flex-wrap gap-2">
            <Button
              busy={upload.state === "uploading"}
              onClick={() => fileInput.current?.click()}
              aria-describedby={hintId}
            >
              {upload.state !== "uploading" && <Upload aria-hidden />}
              {upload.state === "uploading" ? "Uploading…" : "Upload logo"}
            </Button>
            {hasLogo && (
              <Button variant="danger-outline" size="small" onClick={onRemove}>
                Remove logo
              </Button>
            )}
          </div>
          <p className={cn("text-fg-muted", small)}>
            {/* Placeholder copy: HQ doesn't keep an uploaded file's name. */}
            {hasLogo ? "Your chapter's logo" : "Using the placeholder mark"}
          </p>
          {notSquare && (
            <p className={cn("text-fg-muted", small)}>
              Your logo isn&apos;t square, so HQ fits it inside the square.
            </p>
          )}
        </div>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/png"
        aria-label="Logo file"
        tabIndex={-1}
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onChoose(file);
        }}
      />
      {message && (
        <div role="alert">
          <FieldError id={`${hintId}-error`}>{message}</FieldError>
          {upload.state === "failed" && (
            <Button
              size="small"
              className="mt-2"
              onClick={() => onChoose(upload.file)}
            >
              Try again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
