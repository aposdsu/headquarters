"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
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
  higher,
  type TwoStepLevel,
  type TwoStepSettings,
} from "@/lib/two-step";
import { cn, saved as succeeded } from "@/lib/utils";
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

type Counts = { setUp: number; notSetUp: number };
type Who = "everyone" | "admins";

/** What saving asks first, if anything. */
type Confirm = { who: Who; kind: "require" | "turn-off"; count: number };

const people = (n: number, who: Who) =>
  `${n} ${who === "admins" ? "admin" : "member"}${n === 1 ? "" : "s"}`;

/** What the confirmation says before saving. */
export function confirmText({ who, kind, count }: Confirm) {
  return kind === "require"
    ? `${people(count, who)} ${count === 1 ? "hasn't" : "haven't"} set it up. HQ signs them out now, and they set it up when they sign in again.`
    : `${people(count, who)} set it up. HQ stops asking them for a code, and their authenticator app and backup codes stop working.`;
}

function confirmFor(
  saved: TwoStepSettings,
  next: TwoStepSettings,
  counts: Record<Who, Counts>,
): Confirm | null {
  for (const who of ["everyone", "admins"] as const) {
    if (next[who] === saved[who]) continue;
    if (next[who] === "required") {
      return { who, kind: "require", count: counts[who].notSetUp };
    }
    if (next[who] === "off" && counts[who].setUp > 0) {
      return { who, kind: "turn-off", count: counts[who].setUp };
    }
  }
  return null;
}

export function TwoStepForm({
  saved,
  counts,
  switchedOn,
}: {
  saved: TwoStepSettings;
  counts: Record<Who, Counts>;
  switchedOn: boolean;
}) {
  const router = useRouter();
  const [fields, setFields] = useState(saved);
  const [kindsError, setKindsError] = useState<string>();
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);

  const setEveryone = (everyone: TwoStepLevel) =>
    setFields({ ...fields, everyone, admins: higher(fields.admins, everyone) });

  async function save() {
    if (busy) return;
    setBusy(true);
    const ok = await succeeded(saveTwoStep(fields));
    setBusy(false);
    setConfirm(null);
    if (!ok) {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save. Try again.");
      return;
    }
    toast.success("Saved.");
    router.refresh();
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!fields.app && !fields.email) {
      setKindsError("Choose at least one kind.");
      return;
    }
    setKindsError(undefined);
    const asking = confirmFor(saved, fields, counts);
    if (asking) setConfirm(asking);
    else void save();
  }

  const admins = adminLevels(fields.everyone);
  const adminsHint =
    fields.everyone === "required"
      ? "Included in Everyone."
      : fields.everyone === "optional"
        ? "Can't be lower than Everyone's setting."
        : undefined;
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
          // Placeholder copy, not yet worded by the designer.
          busyLabel="Saving…"
          busy={busy && !confirm}
          onCancel={() => {
            setFields(saved);
            setKindsError(undefined);
            router.push("/system/settings");
          }}
        />
      )}
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => !busy && !open && setConfirm(null)}
      >
        {confirm && (
          <DialogContent
            title={
              confirm.kind === "require"
                ? `Require two-step sign-in for ${confirm.who}?`
                : `Turn off two-step sign-in for ${confirm.who}?`
            }
            description={confirmText(confirm)}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy} autoFocus>
                    Cancel
                  </Button>
                </DialogClose>
                <Button
                  variant={confirm.kind === "require" ? "primary" : "danger"}
                  busy={busy}
                  onClick={save}
                >
                  {confirm.kind === "require" ? "Require it" : "Turn it off"}
                </Button>
              </>
            }
          />
        )}
      </Dialog>
    </form>
  );
}
