"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Field, fieldClass } from "@/components/ui/field";
import { within15s } from "@/lib/utils";
import { saveProfile } from "../../actions";
import { FormButtons } from "../../form-buttons";

// Edit profile's fields (DESIGN.md › Member profile › Editing, with the
// pronouns as in Invitation and onboarding, and the birthday as two selects).

type Fields = {
  preferredFirstName: string;
  pronouns: string;
  phone: string;
  birthdayMonth: string;
  birthdayDay: string;
};
type Errors = Partial<Record<keyof Fields, string>>;

/** The pronouns members pick from; anything else is "Something else". */
const PRONOUNS = ["he/him", "she/her", "they/them"];
const OTHER = "other";

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  }),
);
const daysIn = (month: string) =>
  month ? new Date(Date.UTC(2000, Number(month), 0)).getUTCDate() : 31;

export function EditProfileForm({
  memberId,
  saved,
}: {
  memberId: string;
  saved: Fields;
}) {
  const router = useRouter();
  const [fields, setFields] = useState(saved);
  const [choice, setChoice] = useState(
    !saved.pronouns || PRONOUNS.includes(saved.pronouns)
      ? saved.pronouns
      : OTHER,
  );
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const set = (key: keyof Fields) => (value: string) => {
    setFields((f) => ({ ...f, [key]: value }));
    // A field's message goes once the member changes it.
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    // Placeholder copy: DESIGN.md doesn't word these messages.
    if (!fields.birthdayMonth !== !fields.birthdayDay) {
      setErrors({ birthdayDay: "Choose both the month and the day." });
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(
        saveProfile({
          memberId,
          preferredFirstName: fields.preferredFirstName,
          pronouns: choice === OTHER ? fields.pronouns : choice,
          phone: fields.phone,
          birthdayMonth: fields.birthdayMonth
            ? Number(fields.birthdayMonth)
            : null,
          birthdayDay: fields.birthdayDay ? Number(fields.birthdayDay) : null,
        }),
      );
      if (result.ok) {
        toast.success("Saved.");
        router.push(`/members/${memberId}`);
        return;
      }
      if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({
          preferredFirstName: f.preferredFirstName?.[0],
          pronouns: f.pronouns?.[0],
          phone: f.phone?.[0],
          birthdayMonth: f.birthdayMonth?.[0],
          birthdayDay: f.birthdayDay?.[0],
        });
      } else {
        throw new Error(result.error);
      }
    } catch {
      // Placeholder copy, after DESIGN.md › Error states › An action failed.
      toast.error("Couldn't save your changes. Try again.");
    }
    setSaving(false);
  }

  return (
    <form onSubmit={save} noValidate className="pb-[69px] lg:pb-0">
      {/* Placeholder copy. Saving needs JavaScript, so say so instead of
          letting the button do nothing. */}
      <noscript>
        <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          Editing a profile needs JavaScript. Turn it on in your browser to save
          your changes.
        </p>
      </noscript>
      <div className="flex flex-col gap-4">
        <Field
          id="preferredFirstName"
          label="Preferred first name"
          optional
          // Placeholder copy, after the brief: "HQ shows the preferred first name everywhere".
          hint="HQ shows it everywhere in place of your first name."
          error={errors.preferredFirstName}
        >
          {(props) => (
            <input
              {...props}
              value={fields.preferredFirstName}
              onChange={(e) => set("preferredFirstName")(e.target.value)}
              autoComplete="nickname"
              className={fieldClass(errors.preferredFirstName)}
            />
          )}
        </Field>

        <Field
          id="pronounChoice"
          label="Pronouns"
          optional
          error={choice === OTHER ? undefined : errors.pronouns}
        >
          {(props) => (
            <select
              {...props}
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
              className={fieldClass(errors.pronouns)}
            >
              <option value="">Choose your pronouns</option>
              {PRONOUNS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value={OTHER}>Something else</option>
            </select>
          )}
        </Field>
        {choice === OTHER && (
          <Field id="pronouns" label="Your pronouns" error={errors.pronouns}>
            {(props) => (
              <input
                {...props}
                value={fields.pronouns}
                onChange={(e) => set("pronouns")(e.target.value)}
                placeholder="For example, ze/zir"
                autoComplete="off"
                className={fieldClass(errors.pronouns)}
              />
            )}
          </Field>
        )}

        <Field id="phone" label="Phone" optional error={errors.phone}>
          {(props) => (
            <input
              {...props}
              type="tel"
              value={fields.phone}
              onChange={(e) => set("phone")(e.target.value)}
              autoComplete="tel"
              className={fieldClass(errors.phone)}
            />
          )}
        </Field>

        <fieldset>
          <legend className="font-semibold">
            Birthday{" "}
            <span className="font-normal text-fg-muted">(Optional)</span>
          </legend>
          <div className="mt-2 flex gap-2">
            <div className="flex-1">
              <Field
                id="birthdayMonth"
                label="Month"
                error={errors.birthdayMonth}
              >
                {(props) => (
                  <select
                    {...props}
                    value={fields.birthdayMonth}
                    onChange={(e) => set("birthdayMonth")(e.target.value)}
                    className={fieldClass(errors.birthdayMonth)}
                  >
                    <option value="">Month</option>
                    {MONTHS.map((m, i) => (
                      <option key={m} value={String(i + 1)}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <div className="w-28">
              <Field id="birthdayDay" label="Day" error={errors.birthdayDay}>
                {(props) => (
                  <select
                    {...props}
                    value={fields.birthdayDay}
                    onChange={(e) => set("birthdayDay")(e.target.value)}
                    className={fieldClass(errors.birthdayDay)}
                  >
                    <option value="">Day</option>
                    {Array.from(
                      { length: daysIn(fields.birthdayMonth) },
                      (_, i) => (
                        <option key={i} value={String(i + 1)}>
                          {i + 1}
                        </option>
                      ),
                    )}
                  </select>
                )}
              </Field>
            </div>
          </div>
        </fieldset>
      </div>
      <FormButtons
        submit="Save changes"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => router.push(`/members/${memberId}`)}
      />
    </form>
  );
}
