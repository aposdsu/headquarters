"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { TYPE } from "@/components/ui/type";
import { UPLOAD_DEFAULTS, type UploadSettings } from "@/lib/uploads";
import { useRefusedField } from "@/components/use-refused-field";
import { cn } from "@/lib/utils";
import { FormButtons } from "../../../(shell)/members/form-buttons";
import { saveUploads } from "../actions";
import { NumberField, toNumber } from "../number-field";
import { saveSettings } from "../save";

const MB = 1024 * 1024;

/** A titled part of the Uploads settings. */
export const section = (title: string, children: ReactNode) => (
  <section aria-label={title} className="flex flex-col gap-4">
    <h3 className="font-semibold">{title}</h3>
    {children}
  </section>
);

const asFields = (s: UploadSettings) => ({
  "photo.quality": String(s.photo.quality),
  "photo.longestSide": s.photo.longestSide.toLocaleString("en-US"),
  "graphic.quality": String(s.graphic.quality),
  "graphic.longestSide": s.graphic.longestSide.toLocaleString("en-US"),
  imageCapBytes: String(s.imageCapBytes / MB),
  documentCapBytes: String(s.documentCapBytes / MB),
});

export const UploadsForm = startsAfresh(OpenUploadsForm);

function OpenUploadsForm({
  saved,
  sharedFiles,
}: {
  saved: UploadSettings;
  /** The "Shared file uploads" section, which saves on its own. */
  sharedFiles?: ReactNode;
}) {
  const router = useRouter();
  const [fields, setFields] = useState(() => asFields(saved));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: fields,
    showsSaved: true,
    saving: busy,
  });
  const focusRefused = useRefusedField();

  const input = (
    name: keyof typeof fields,
    label: string,
    more: { suffix?: string; hint?: string; wide?: boolean } = {},
  ) => (
    <NumberField
      id={name}
      label={label}
      value={fields[name]}
      onChange={(value) => setFields({ ...fields, [name]: value })}
      error={errors[name]}
      {...more}
    />
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const n = (name: keyof typeof fields) => toNumber(fields[name]);
    const result = await saveSettings(
      saveUploads({
        photo: {
          quality: n("photo.quality"),
          longestSide: n("photo.longestSide"),
        },
        graphic: {
          quality: n("graphic.quality"),
          longestSide: n("graphic.longestSide"),
        },
        imageCapBytes: Math.round(n("imageCapBytes") * MB),
        documentCapBytes: Math.round(n("documentCapBytes") * MB),
      }),
    );
    setErrors(result.errors);
    // Each field's id is the name its error comes back under.
    focusRefused(...Object.keys(result.errors));
    setBusy(false);
    if (!result.ok) return;
    leaving.saved();
    router.refresh();
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-6 pb-24 lg:pb-0"
    >
      {leaving.question}
      {section(
        "Photos",
        <>
          {input("photo.quality", "Quality", {
            hint: "From 50 to 100. 80 to start: lower is smaller and softer.",
          })}
          {input("photo.longestSide", "Longest side", {
            suffix: "px",
            wide: true,
            hint: "1,600 to start. Check-in photos stay at 1,280 and profile photos at 512.",
          })}
        </>,
      )}
      {section(
        "Graphics",
        <>
          {input("graphic.quality", "Quality", { hint: "92 to start." })}
          {input("graphic.longestSide", "Longest side", {
            suffix: "px",
            wide: true,
            hint: "2,048 to start.",
          })}
        </>,
      )}
      {section(
        "Size caps",
        <>
          {input("imageCapBytes", "Images", {
            suffix: "MB",
            hint: "2 MB to start, at most 5.",
          })}
          {input("documentCapBytes", "Documents", {
            suffix: "MB",
            hint: "10 MB to start, at most 100.",
          })}
        </>,
      )}
      {sharedFiles}
      <div className={cn("text-fg-muted", TYPE.small)}>
        <p>
          Changes apply to new uploads. Files already stored don&apos;t change.
        </p>
        <button
          type="button"
          onClick={() => {
            setFields(asFields(UPLOAD_DEFAULTS));
            setErrors({});
          }}
          className="flex min-h-11 items-center text-link lg:min-h-8"
        >
          Put back the defaults
        </button>
      </div>
      <FormButtons
        submit="Save changes"
        // Placeholder copy, not yet worded by the designer.
        busyLabel="Saving…"
        busy={busy}
        onCancel={() => leaving.go("/system/settings")}
      />
    </form>
  );
}
