"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { MemberPicker, type PickableMember } from "@/components/member-picker";
import { CheckboxRow } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field";
import { InfoButton } from "@/components/ui/info-button";
import { TYPE } from "@/components/ui/type";
import type { Alert, Meter } from "@/lib/alerts";
import { useRefusedField } from "@/components/use-refused-field";
import { cn } from "@/lib/utils";
import { FormButtons } from "../../../../(shell)/members/form-buttons";
import { saveAlert } from "../../actions";
import { NumberField, toNumber } from "../../number-field";
import { saveSettings } from "../../save";

const LIST = "/system/settings/alerts";
/** The fields greyed out while the alert is off, by the id around them. */
const GREYED = "alert-levels-and-people";

export const AlertForm = startsAfresh(OpenAlertForm);

function OpenAlertForm({
  meter,
  saved,
  people,
  addresses,
}: {
  meter: Meter;
  saved: Alert;
  people: PickableMember[];
  addresses: { me: string; advisor: string };
}) {
  const router = useRouter();
  const [fields, setFields] = useState(saved);
  const [first, setFirst] = useState(String(saved.first));
  const [second, setSecond] = useState(String(saved.second ?? ""));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [fields, first, second],
    showsSaved: true,
    saving: busy,
  });
  const focusRefused = useRefusedField();
  const set = (change: Partial<Alert>) => setFields({ ...fields, ...change });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    // Turning it off keeps the saved levels and people, whatever the greyed
    // fields hold.
    const next = fields.on
      ? {
          ...fields,
          first: toNumber(first),
          second: second.trim() ? toNumber(second) : null,
        }
      : { ...saved, on: false };
    const result = await saveSettings(saveAlert({ meter, ...next }));
    setErrors(result.errors);
    // Each field's id is the name its error comes back under.
    focusRefused(...Object.keys(result.errors));
    setBusy(false);
    if (!result.ok) return;
    // Turned off, what the greyed fields hold wasn't saved.
    leaving.saved(undefined, { waiting: fields.on ? [] : [GREYED] });
    router.push(LIST);
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-4 pb-24 lg:pb-0"
    >
      {leaving.question}
      <CheckboxRow
        checked={fields.on}
        onCheckedChange={(on) => set({ on })}
        detail={
          meter === "database-hours" &&
          "Also warns about the 5 GB of data the database can send out a month. The app stops for everyone when either runs out."
        }
      >
        Send this alert
      </CheckboxRow>
      <fieldset
        id={GREYED}
        disabled={!fields.on}
        className="flex min-w-0 flex-col gap-4 disabled:opacity-60"
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-start gap-4">
            <NumberField
              id="first"
              label="First alert at"
              info={
                <InfoButton term="alert levels">
                  The app checks once a day and emails the people chosen when a
                  meter passes a level.
                </InfoButton>
              }
              suffix="%"
              value={first}
              onChange={setFirst}
              error={errors.first}
            />
            <NumberField
              id="second"
              label="Second alert at"
              optional
              suffix="%"
              value={second}
              onChange={setSecond}
              error={errors.second}
            />
          </div>
          <p className={cn("text-fg-muted", TYPE.small)}>Of the limit.</p>
        </div>
        {meter === "database-hours" && (
          <CheckboxRow
            checked={fields.pace}
            disabled={!fields.on}
            onCheckedChange={(pace) => set({ pace })}
          >
            Also when the month is on pace to run out
          </CheckboxRow>
        )}
        <div
          role="group"
          aria-labelledby="who-gets-it"
          className="flex flex-col gap-2"
        >
          <p id="who-gets-it" className={TYPE.label}>
            Who gets it
          </p>
          <CheckboxRow
            checked={fields.me}
            disabled={!fields.on}
            onCheckedChange={(me) => set({ me })}
            detail={addresses.me}
          >
            Me (the system admin)
          </CheckboxRow>
          <CheckboxRow
            checked={fields.advisor}
            disabled={!fields.on}
            onCheckedChange={(advisor) => set({ advisor })}
            detail={
              addresses.advisor ||
              "No advisor email is set, so this sends nothing to the advisor."
            }
          >
            The advisor
          </CheckboxRow>
          <MemberPicker
            id="people"
            describedBy={errors.people && "people-error"}
            error={errors.people}
            members={people}
            chosen={fields.memberIds}
            onChange={(memberIds) => set({ memberIds })}
            label="Add people"
            title="Add people"
            placeholder="Add people"
          />
          {errors.people && (
            <FieldError id="people-error">{errors.people}</FieldError>
          )}
        </div>
      </fieldset>
      <p className={cn("text-fg-muted", TYPE.small)}>
        Sent by email. In-app alerts come with notifications.
      </p>
      <FormButtons
        submit="Save changes"
        busyLabel="Saving…"
        busy={busy}
        onCancel={() => leaving.go(LIST)}
      />
    </form>
  );
}
