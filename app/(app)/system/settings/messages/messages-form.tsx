"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { startsAfresh } from "@/components/starts-afresh";
import { RadioGroup } from "@/components/ui/radio-group";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { cn } from "@/lib/utils";
import { FormButtons } from "../../../(shell)/members/form-buttons";
import { saveMessages } from "../actions";
import { NumberField, toNumber } from "../number-field";
import { saveSettings } from "../save";

export const MessagesForm = startsAfresh(OpenMessagesForm);

function OpenMessagesForm({
  mostPeople,
  spaceGb,
  used,
}: {
  /** Null is everyone in the chapter. */
  mostPeople: number | null;
  spaceGb: number;
  /** What photos and files take, in words; null when that's not known. */
  used: string | null;
}) {
  const router = useRouter();
  const [limit, setLimit] = useState<"everyone" | "number">(
    mostPeople === null ? "everyone" : "number",
  );
  const [people, setPeople] = useState(String(mostPeople ?? ""));
  const [space, setSpace] = useState(String(spaceGb));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [limit, people, space],
    showsSaved: true,
    saving: busy,
  });
  const focusRefused = useRefusedField();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await saveSettings(
      saveMessages({
        mostPeople: limit === "everyone" ? null : toNumber(people),
        spaceGb: toNumber(space),
      }),
    );
    setErrors(result.errors);
    // The field's id is the name its error comes back under.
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
      className="flex flex-col gap-4 pb-24 lg:pb-0"
    >
      {leaving.question}
      <RadioGroup
        label="Most people in a group"
        value={limit}
        onChange={(value) => {
          setLimit(value);
          setErrors({});
        }}
        options={[
          { value: "everyone", label: "Everyone in the chapter" },
          { value: "number", label: "A set number" },
        ]}
      />
      {limit === "number" && (
        <NumberField
          id="mostPeople"
          label="Number of people"
          suffix="people"
          hint="Counts everyone in the group, including the person who started it."
          value={people}
          onChange={setPeople}
          error={errors.mostPeople}
        />
      )}
      <p className={cn("text-fg-muted", TYPE.small)}>
        Groups that are already bigger keep everyone, but nobody can be added.
      </p>
      <div>
        <NumberField
          id="spaceGb"
          label="Space for photos and files"
          suffix="GB"
          hint="They share the app's file storage: 10 GB is free, and more costs about 2 cents per GB a month. When the space runs out, members can still send text."
          value={space}
          onChange={setSpace}
          error={errors.spaceGb}
        />
        {used && (
          <p className={cn("mt-1 text-fg-muted", TYPE.small)}>{used} used.</p>
        )}
      </div>
      <FormButtons
        submit="Save changes"
        busyLabel="Saving…"
        busy={busy}
        onCancel={() => leaving.go("/system/settings")}
      />
    </form>
  );
}
