"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { MemberPicker, type PickableMember } from "@/components/member-picker";
import { Field, fieldClass, FieldError } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { FormButtons } from "../../../(shell)/members/form-buttons";
import { saveAdvisor, saveRecipients } from "../actions";
import { saveSettings } from "../save";

// Who gets the usage alerts, and the advisor's email address, which the
// alerts and the overdue backup email go to. One save for both.
export const AlertsForm = startsAfresh(OpenAlertsForm);

function OpenAlertsForm({
  savedPeople,
  savedEmail,
  people,
  children,
}: {
  savedPeople: string[];
  savedEmail: string;
  people: PickableMember[];
  /** The read-only list of the alerts, shown under the fields. */
  children: ReactNode;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState(savedPeople);
  const [email, setEmail] = useState(savedEmail);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [chosen, email.trim()],
    showsSaved: true,
    saving: busy,
  });

  async function save() {
    if (email !== savedEmail) {
      const result = await saveAdvisor({ email });
      if (!result.ok) return result;
    }
    return saveRecipients({ memberIds: chosen });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await saveSettings(save());
    setErrors(result.errors);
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
        The app runs on free plans, and each has a limit. An email goes out
        before one is reached, so there&apos;s time to act. The numbers are
        checked once a day.
      </p>
      <div
        role="group"
        aria-labelledby="recipients"
        className="flex flex-col gap-2"
      >
        <p id="recipients" className={TYPE.label}>
          Recipients
        </p>
        <p className={cn("text-fg-muted", TYPE.small)}>
          Every system admin always gets them, so an alert never goes only to
          someone who has left.
        </p>
        <MemberPicker
          id="people"
          members={people}
          chosen={chosen}
          onChange={setChosen}
          label="Recipients"
          title="Add an admin or member"
          placeholder="Add an admin or member"
        />
        {errors.memberIds && (
          <FieldError id="people-error">{errors.memberIds}</FieldError>
        )}
      </div>
      <div className="w-full max-w-[400px]">
        <Field
          id="email"
          label="Advisor email"
          optional
          hint="For the chapter's advisor, who doesn't need an account here."
          error={errors.email}
        >
          {(props) => (
            <input
              {...props}
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={fieldClass(errors.email)}
            />
          )}
        </Field>
      </div>
      {children}
      <FormButtons
        submit="Save changes"
        busyLabel="Saving…"
        busy={busy}
        onCancel={() => leaving.go("/system/settings")}
      />
    </form>
  );
}
