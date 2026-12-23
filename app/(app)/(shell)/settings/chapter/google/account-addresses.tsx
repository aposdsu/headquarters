"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { looksLikeEmail } from "@/lib/sign-in";
import { cn, within15s } from "@/lib/utils";
import { FormButtons } from "../../../members/form-buttons";
import { saveGoogleAddresses } from "./actions";

// The address each of the app's Google accounts must be signed in as. An
// account can be connected once its address is saved. An address can be
// changed but not cleared, and changing a connected account's asks first,
// because its work stops until it's connected again.

const ACCOUNTS = ["sending", "calendar", "files"] as const;
type Account = (typeof ACCOUNTS)[number];
type PerAccount<T> = Record<Account, T>;

// Placeholder copy, not yet worded by the designer: the labels, the
// placeholders, the line above the fields and the question's words.
const FIELDS: PerAccount<{ label: string; placeholder: string }> = {
  sending: {
    label: "Address for email",
    placeholder: "notifications@yourchapter.org",
  },
  calendar: {
    label: "Address for calendars",
    placeholder: "calendar@yourchapter.org",
  },
  files: {
    label: "Address for file uploads",
    placeholder: "files@yourchapter.org",
  },
};
const STOPS: PerAccount<(address: string) => string> = {
  sending: (to) => `Emails wait until you connect ${to}.`,
  calendar: (to) =>
    `Calendar changes wait until you connect ${to}. Calendars already made stay in the old account, and the new one can't change them.`,
  files: (to) =>
    `Uploads to shared files are off until you connect ${to} and the system admin chooses their folder again.`,
};
const EMAIL_ERROR = "Enter an email address, like name@example.com.";

const fieldId = (account: Account) => `${account}-address`;

export function AccountAddresses({
  accounts,
}: {
  accounts: PerAccount<{
    /** The saved address; null until there is one. */
    address: string | null;
    /** The address it's connected as; null while it never was. */
    connectedAs: string | null;
  }>;
}) {
  const saved: PerAccount<string> = {
    sending: accounts.sending.address ?? "",
    calendar: accounts.calendar.address ?? "",
    files: accounts.files.address ?? "",
  };
  const [typed, setTyped] = useState(saved);
  const [errors, setErrors] = useState<Partial<PerAccount<string>>>({});
  const [asking, setAsking] = useState<Account[]>([]);
  const [saving, setSaving] = useState(false);

  const changed = ACCOUNTS.filter((a) => typed[a].trim() !== saved[a]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const wrong = changed.filter((a) => !looksLikeEmail(typed[a].trim()));
    setErrors(Object.fromEntries(wrong.map((a) => [a, EMAIL_ERROR])));
    if (wrong.length > 0) {
      document.getElementById(fieldId(wrong[0]))?.focus();
      return;
    }
    const stopping = changed.filter((a) => {
      const { connectedAs } = accounts[a];
      return (
        connectedAs &&
        connectedAs.toLowerCase() !== typed[a].trim().toLowerCase()
      );
    });
    if (stopping.length > 0) setAsking(stopping);
    else void save();
  }

  async function save() {
    setAsking([]);
    if (changed.length === 0) {
      toast.success("Saved.");
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(
        saveGoogleAddresses(
          Object.fromEntries(changed.map((a) => [a, typed[a].trim()])),
        ),
      );
      if (result.ok) {
        setTyped((t) => ({
          sending: t.sending.trim(),
          calendar: t.calendar.trim(),
          files: t.files.trim(),
        }));
        toast.success("Saved.");
      } else if (result.error === "invalid-input") {
        const { fieldErrors } = result;
        setErrors(
          Object.fromEntries(ACCOUNTS.map((a) => [a, fieldErrors[a]?.[0]])),
        );
      } else {
        throw new Error(result.error);
      }
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const several = asking.length > 1;
  return (
    <form onSubmit={submit} noValidate className="mt-8">
      <h3 className={TYPE.sectionTitle}>Account addresses</h3>
      <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
        The Google account the app signs in as for each job. Save an address,
        then connect its account above.
      </p>
      <div className="mt-4 flex flex-col gap-4">
        {ACCOUNTS.map((account) => (
          <Field
            key={account}
            id={fieldId(account)}
            label={FIELDS[account].label}
            error={errors[account]}
          >
            {(props) => (
              <input
                {...props}
                type="email"
                value={typed[account]}
                onChange={(e) => {
                  setTyped({ ...typed, [account]: e.target.value });
                  setErrors({ ...errors, [account]: undefined });
                }}
                placeholder={FIELDS[account].placeholder}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className={fieldClass(errors[account])}
              />
            )}
          </Field>
        ))}
      </div>
      <FormButtons
        submit="Save changes"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => {
          setTyped(saved);
          setErrors({});
        }}
      />

      {asking.length > 0 && (
        <Dialog open onOpenChange={(open) => !open && setAsking([])}>
          <DialogContent
            title={
              several
                ? "Change these accounts?"
                : `Change the ${asking[0]} account?`
            }
            description={asking.map((a) => STOPS[a](typed[a].trim())).join(" ")}
            footer={
              <>
                <DialogClose asChild>
                  <Button autoFocus>Cancel</Button>
                </DialogClose>
                <Button variant="primary" onClick={() => void save()}>
                  {several ? "Change addresses" : "Change address"}
                </Button>
              </>
            }
          />
        </Dialog>
      )}
    </form>
  );
}
