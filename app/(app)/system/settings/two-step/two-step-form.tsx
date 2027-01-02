"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { waitsForSwitchText } from "@/components/waits-for-switch";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, FieldError } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import {
  adminLevels,
  changesToConfirm,
  higher,
  type TwoStepChange,
  type TwoStepCounts,
  type TwoStepLevel,
  type TwoStepSettings,
} from "@/lib/two-step";
import { plural } from "@/lib/counted-words";
import { cn, couldnt, within15s } from "@/lib/utils";
import { FormButtons } from "../../../(shell)/members/form-buttons";
import { saveTwoStep } from "./actions";

// The system admin's Settings › Two-step sign-in. "For everyone" comes first
// because it limits "For admins": admins never get less than everyone.

const EVERYONE = [
  {
    value: "off",
    label: "Off",
    description: "Nobody is asked for a code, except the system admin.",
  },
  {
    value: "optional",
    label: "Optional",
    description: "Each member can turn it on in their own Settings.",
  },
  {
    value: "required",
    label: "Required",
    description: "Every member sets it up the next time they sign in.",
  },
] as const;

const ADMINS = [
  {
    value: "off",
    label: "Off",
    description: "Admins aren't asked for a code.",
  },
  {
    value: "optional",
    label: "Optional",
    description: "Each admin can turn it on in their own Settings.",
  },
  {
    value: "required",
    label: "Required",
    description: "Admins set it up the next time they sign in.",
  },
] as const;

// The open list shows only the names; the chosen one's description is under
// the closed select.
const nameOnly = ({ value, label }: { value: string; label: string }) => ({
  value,
  label,
});

const effect = ({ who, kind, count }: TwoStepChange) => {
  const people = plural(count, who === "admins" ? "admin" : "member");
  return {
    require: `${people} ${count === 1 ? "hasn't" : "haven't"} set it up. They have to before they can use the app again.`,
    "turn-off": `${people} set it up. The app stops asking them for a code. What they set up is kept, in case you turn it back on.`,
    "turn-on": `${people} set it up before, so the app asks them for a code again when they sign in. Anyone without their app can use a backup code or have it reset.`,
  }[kind];
};

/** What saving these asks first. */
export function confirmWords(changes: TwoStepChange[]) {
  const text = changes.map(effect).join(" ");
  const { who, kind, required } = changes[0]!;
  if (kind === "turn-off" && changes.length > 1) {
    return { title: "Change two-step sign-in?", text, button: "Save changes" };
  }
  if (kind === "turn-off") {
    return {
      title: `Turn off two-step sign-in for ${who}?`,
      text:
        who === "members" ? `${text} Admins are still asked for theirs.` : text,
      button: "Turn it off",
    };
  }
  if (kind === "turn-on" && !required) {
    return {
      title: `Turn on two-step sign-in for ${who}?`,
      text,
      button: "Turn it on",
    };
  }
  // The setting's own name, as it can't be required of members alone.
  const setting = who === "members" ? "everyone" : who;
  return {
    title: `Require two-step sign-in for ${setting}?`,
    text,
    button: "Require it",
  };
}

export const TwoStepForm = startsAfresh(OpenTwoStepForm);

function OpenTwoStepForm({
  saved,
  counts,
  switchedOn,
}: {
  saved: TwoStepSettings;
  counts: TwoStepCounts;
  switchedOn: boolean;
}) {
  const router = useRouter();
  const [fields, setFields] = useState(saved);
  const [kindsError, setKindsError] = useState<string>();
  const [confirm, setConfirm] = useState<TwoStepChange[] | null>(null);
  const [busy, setBusy] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: fields,
    showsSaved: true,
    saving: busy,
    // The page can be kept for going back to, so its choices go too.
    onLeave: () => {
      setFields(saved);
      setKindsError(undefined);
    },
  });

  const setEveryone = (everyone: TwoStepLevel) =>
    setFields({ ...fields, everyone, admins: higher(fields.admins, everyone) });

  async function save() {
    if (busy) return;
    setBusy(true);
    const failed = await within15s(saveTwoStep(fields)).then(
      (result) => (result.ok ? null : "Couldn't save. Try again."),
      (error: unknown) => couldnt("save", error),
    );
    setBusy(false);
    setConfirm(null);
    if (failed) {
      toast.error(failed);
      return;
    }
    toast.success("Saved.");
    leaving.saved();
    router.refresh();
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!fields.app && !fields.email) {
      setKindsError("Choose at least one kind.");
      return;
    }
    setKindsError(undefined);
    const asking = changesToConfirm(saved, fields, counts);
    if (asking.length > 0) setConfirm(asking);
    else void save();
  }

  const admins = adminLevels(fields.everyone);
  const adminsHint =
    fields.everyone === "required"
      ? "Included in Everyone."
      : fields.everyone === "optional"
        ? "Can't be lower than Everyone's setting."
        : undefined;
  const words = confirm && confirmWords(confirm);
  const described = (
    options: readonly { value: string; description: string }[],
    value: string,
  ) => options.find((o) => o.value === value)?.description;

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-4 pb-24 lg:pb-0"
    >
      {leaving.question}
      {!switchedOn && (
        <Flash variant="info">
          {waitsForSwitchText("Two-step sign-in for members")}
        </Flash>
      )}
      <fieldset disabled={!switchedOn} className="flex flex-col gap-4">
        <Field
          id="for-everyone"
          label="For everyone"
          below={described(EVERYONE, fields.everyone)}
        >
          {(props) => (
            <Select
              {...props}
              value={fields.everyone}
              onChange={(v) => setEveryone(v as TwoStepLevel)}
              options={EVERYONE.map(nameOnly)}
              className="w-full md:w-80"
            />
          )}
        </Field>
        <Field
          id="for-admins"
          label="For admins"
          hint={adminsHint}
          below={described(ADMINS, fields.admins)}
        >
          {(props) => (
            <Select
              {...props}
              value={fields.admins}
              onChange={(v) =>
                setFields({ ...fields, admins: v as TwoStepLevel })
              }
              options={ADMINS.filter((o) => admins.includes(o.value)).map(
                nameOnly,
              )}
              className="w-full md:w-80"
            />
          )}
        </Field>
        <div
          role="group"
          aria-labelledby="kinds-allowed"
          className="flex flex-col gap-2"
        >
          <p id="kinds-allowed" className={TYPE.label}>
            Kinds allowed
          </p>
          <CheckboxRow
            checked={fields.app}
            disabled={!switchedOn}
            onCheckedChange={(app) => setFields({ ...fields, app })}
          >
            An authenticator app (like Google Authenticator)
          </CheckboxRow>
          <CheckboxRow
            checked={fields.email}
            disabled={!switchedOn}
            onCheckedChange={(email) => setFields({ ...fields, email })}
            detail="Less safe: anyone who can read the member's email can sign in."
          >
            A code sent by email
          </CheckboxRow>
          {kindsError && <FieldError id="kinds-error">{kindsError}</FieldError>}
          <p className={cn("text-fg-muted", TYPE.small)}>
            Backup codes always come with it.
          </p>
        </div>
      </fieldset>
      {switchedOn && (
        <FormButtons
          submit="Save changes"
          busyLabel="Saving…"
          busy={busy && !confirm}
          onCancel={() => leaving.go("/system/settings")}
        />
      )}
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => !busy && !open && setConfirm(null)}
      >
        {confirm && words && (
          <DialogContent
            title={words.title}
            description={words.text}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy} autoFocus>
                    Cancel
                  </Button>
                </DialogClose>
                <Button
                  variant={
                    confirm.some((c) => c.kind === "turn-off")
                      ? "danger"
                      : "primary"
                  }
                  busy={busy}
                  onClick={save}
                >
                  {words.button}
                </Button>
              </>
            }
          />
        )}
      </Dialog>
    </form>
  );
}
