"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { TYPE } from "@/components/ui/type";
import type { UploadSettings } from "@/lib/uploads";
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

export const UploadsForm = startsAfresh(OpenUploadsForm);

function OpenUploadsForm({
  saved,
  sharedFiles,
}: {
  saved: UploadSettings;
  /** The "Shared files folder" section, which saves on its own. */
  sharedFiles?: ReactNode;
}) {
  const router = useRouter();
  const [size, setSize] = useState(String(saved.documentCapBytes / MB));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: size,
    showsSaved: true,
    saving: busy,
  });
  const focusRefused = useRefusedField();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await saveSettings(
      saveUploads({ documentCapBytes: Math.round(toNumber(size) * MB) }),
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
      <p className={cn("text-fg-muted", TYPE.small)}>
        What members can upload, and where shared files go. Images are always
        shrunk on the member&apos;s phone first, so they need no setting.
      </p>
      {section(
        "Documents",
        <NumberField
          id="documentCapBytes"
          label="Maximum size"
          suffix="MB"
          hint="For PDFs and other files that aren't images. Anything bigger is refused, and the member is told why. Default: 10 MB, at most 100."
          value={size}
          onChange={setSize}
          error={errors.documentCapBytes}
        />,
      )}
      {sharedFiles}
      <FormButtons
        submit="Save changes"
        busyLabel="Saving…"
        busy={busy}
        onCancel={() => leaving.go("/system/settings")}
      />
    </form>
  );
}
