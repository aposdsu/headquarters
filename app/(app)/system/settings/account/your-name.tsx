"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  checkName,
  NameFields,
  type NameErrors,
  type NameValues,
} from "@/components/system-admin-name-fields";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { cn, within15s } from "@/lib/utils";
import { saveYourName } from "@/app/system/your-name/actions";

/** The fields with an error, by the ids their inputs have. */
const wrongFields = (errors: NameErrors) =>
  (Object.keys(errors) as (keyof NameErrors)[])
    .filter((key) => errors[key])
    .map((key) => `system-admin-${key}`);

/** The "Your name" box: the name the system admin shows by everywhere. */
export function YourName({ saved }: { saved: NameValues }) {
  const router = useRouter();
  const [values, setValues] = useState(saved);
  const [errors, setErrors] = useState<NameErrors>({});
  const [busy, setBusy] = useState(false);
  const focusRefused = useRefusedField();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = checkName(values);
    setErrors(found);
    if (wrongFields(found).length) {
      focusRefused(...wrongFields(found));
      return;
    }
    setBusy(true);
    const result = await within15s(saveYourName(values)).catch(() => null);
    setBusy(false);
    if (result?.ok) {
      toast.success("Saved. Your name shows everywhere at once.");
      router.refresh();
      return;
    }
    if (result?.ok === false && result.error === "invalid-input") {
      const refused = {
        firstName: result.fieldErrors.firstName?.[0],
        lastName: result.fieldErrors.lastName?.[0],
      };
      setErrors(refused);
      focusRefused(...wrongFields(refused));
      return;
    }
    toast.error("Couldn't save. Try again.");
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-labelledby="your-name"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <h3
        id="your-name"
        className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
      >
        Your name
      </h3>
      <div className="flex flex-col gap-3 p-4">
        <p className={cn("text-fg-muted", TYPE.small)}>
          Shows in the menu, on the System admins page, and next to what you
          change in the audit log and feature switch history.
        </p>
        <NameFields
          values={values}
          errors={errors}
          onChange={(next) => {
            setValues(next);
            if (errors.firstName || errors.lastName) setErrors(checkName(next));
          }}
          side
        />
        <div>
          <Button type="submit" busy={busy}>
            {busy ? "Saving…" : "Save name"}
          </Button>
        </div>
      </div>
    </form>
  );
}
