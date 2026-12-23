"use client";

import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { looksLikeEmail } from "@/lib/sign-in";
import { cn, within15s } from "@/lib/utils";
import { FormButtons } from "../../../members/form-buttons";
import { saveGoogleAddresses } from "./actions";
import type { AccountRow } from "./google-connection";

// The address each of the app's Google accounts must be signed in as. An
// account can be connected once its address is saved. An address can be
// replaced but not emptied, and replacing a connected account's asks first,
// because its work stops until the new one is connected.

const ACCOUNTS = ["sending", "calendar", "files"] as const;
type Account = (typeof ACCOUNTS)[number];
type PerAccount<T> = Record<Account, T>;

const FIELDS: PerAccount<{ label: string; placeholder: string }> = {
  sending: {
    label: "Sending account",
    placeholder: "notifications@yourchapter.org",
  },
  calendar: {
    label: "Calendar account",
    placeholder: "calendar@yourchapter.org",
  },
  files: { label: "Files account", placeholder: "files@yourchapter.org" },
};

/** What stops when an account's address changes from `old`, until `connect` is connected. */
const STOPS: PerAccount<(connect: string, old: string) => string> = {
  sending: (connect) => `Emails wait until you connect ${connect}.`,
  calendar: (connect, old) =>
    `Calendar changes wait until you connect ${connect}. The calendars HQ already made stay in ${old}, where HQ can't update them anymore.`,
  files: (connect) =>
    `Uploads to shared files are off until you connect ${connect} and the system admin chooses their folder again.`,
};

const EMAIL_ERROR = "Enter an email address, like name@example.com.";
const NEEDS_ADDRESS =
  "An address can't be removed, only changed. Type the new one.";

const same = (a: string | null, b: string) =>
  a?.toLowerCase() === b.toLowerCase();
const fieldId = (account: Account) => `${account}-address`;

export const AccountAddresses = startsAfresh(OpenAccountAddresses);

function OpenAccountAddresses({
  accounts,
}: {
  accounts: PerAccount<
    Pick<AccountRow, "address" | "state"> & { connectedAs: string | null }
  >;
}) {
  const loaded: PerAccount<string> = {
    sending: accounts.sending.address ?? "",
    calendar: accounts.calendar.address ?? "",
    files: accounts.files.address ?? "",
  };
  const [seen, setSeen] = useState(loaded);
  // What's saved, and only what this person typed over it: a field they left
  // alone follows an address someone else saves, and never puts an old one back.
  const [saved, setSaved] = useState(loaded);
  const [typed, setTyped] = useState<Partial<PerAccount<string>>>({});
  if (ACCOUNTS.some((a) => seen[a] !== loaded[a])) {
    setSeen(loaded);
    setSaved(loaded);
  }
  const [errors, setErrors] = useState<Partial<PerAccount<string>>>({});
  const [asking, setAsking] = useState<Account[]>([]);
  const [saving, setSaving] = useState(false);

  const now = (a: Account) => (typed[a] ?? saved[a]).trim();
  const changed = ACCOUNTS.filter((a) => now(a) !== saved[a]);
  const leaving = useAskBeforeLeaving({
    changed: changed.length > 0,
    showsSaved: true,
    saving,
  });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const wrong = changed.filter((a) => !looksLikeEmail(now(a)));
    setErrors(
      Object.fromEntries(
        wrong.map((a) => [a, now(a) ? EMAIL_ERROR : NEEDS_ADDRESS]),
      ),
    );
    if (wrong.length > 0) {
      const field = document.getElementById(fieldId(wrong[0]));
      field?.focus();
      // Clear of the bar at the bottom of a phone, with room for the error.
      field?.scrollIntoView({ block: "center" });
      return;
    }
    // Only an account in use now stops: one that's already the wrong account
    // has stopped.
    const stopping = changed.filter(
      (a) =>
        same(accounts[a].connectedAs, saved[a]) &&
        !same(accounts[a].connectedAs, now(a)),
    );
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
    const sent = Object.fromEntries(changed.map((a) => [a, now(a)]));
    try {
      const result = await within15s(saveGoogleAddresses(sent));
      if (result.ok) {
        leaving.saved();
        setSaved((s) => ({ ...s, ...sent }));
        // Keeps anything typed since.
        setTyped((t) =>
          Object.fromEntries(
            Object.entries(t).filter(([a, v]) => v?.trim() !== sent[a]),
          ),
        );
        toast.success(savedMessage(sent, result.data.waiting));
      } else if (result.error === "invalid-input") {
        const { fieldErrors } = result;
        setErrors(
          Object.fromEntries(ACCOUNTS.map((a) => [a, fieldErrors[a]?.[0]])),
        );
      } else {
        throw new Error(result.error);
      }
    } catch {
      toast.error("Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  function savedMessage(
    sent: Partial<PerAccount<string>>,
    waiting: { emails: number; calendarChanges: number },
  ) {
    const changed = ACCOUNTS.filter((a) => sent[a]);
    const toConnect = changed.filter(
      (a) =>
        accounts[a].state === "broken" ||
        accounts[a].state === "unreadable" ||
        !same(accounts[a].connectedAs, sent[a]!),
    );
    if (toConnect.length === 1) {
      return `Saved. Next, connect the ${toConnect[0]} account.`;
    }
    if (toConnect.length > 1) return "Saved. Next, connect each account.";
    const { emails, calendarChanges } = waiting;
    const doing = [
      emails > 0 &&
        `sending ${emails} waiting ${emails === 1 ? "email" : "emails"}`,
      calendarChanges > 0 &&
        `making ${calendarChanges} waiting calendar ${calendarChanges === 1 ? "change" : "changes"}`,
    ].filter(Boolean);
    return doing.length > 0
      ? `Saved. HQ is ${doing.join(" and ")} now.`
      : "Saved.";
  }

  const several = asking.length > 1;
  const stops = (a: Account, connect: string) =>
    STOPS[a](connect, accounts[a].connectedAs ?? "");
  return (
    <form onSubmit={submit} noValidate className="mt-8">
      {leaving.question}
      <h3 className={TYPE.sectionTitle}>Account addresses</h3>
      <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
        The Google account HQ signs in as for each job. Save an address, then
        connect the account above.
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
                value={typed[account] ?? saved[account]}
                onChange={(e) => {
                  const { value } = e.target;
                  setTyped({
                    ...typed,
                    [account]: value === saved[account] ? undefined : value,
                  });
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
          setTyped({});
          setErrors({});
        }}
      />

      {asking.length > 0 && (
        <Dialog open onOpenChange={(open) => !open && setAsking([])}>
          <DialogContent
            title={
              several
                ? `Change ${asking.length} accounts?`
                : `Change the ${asking[0]} account?`
            }
            description={
              several
                ? "HQ stops using the old ones now."
                : `From now on HQ uses only ${now(asking[0])}. ${stops(asking[0], "it")}`
            }
            footer={
              <>
                <DialogClose asChild>
                  <Button autoFocus>Cancel</Button>
                </DialogClose>
                <Button variant="danger" onClick={() => void save()}>
                  {several ? "Change addresses" : "Change address"}
                </Button>
              </>
            }
          >
            {several && (
              <ul className="rounded-md border border-border-default">
                {asking.map((a) => (
                  <li
                    key={a}
                    className="border-border-muted px-4 py-3 break-words not-first:border-t"
                  >
                    <p className={TYPE.itemTitle}>{FIELDS[a].label}</p>
                    <p className={cn("text-fg-muted", TYPE.small)}>
                      {stops(a, now(a))}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </DialogContent>
        </Dialog>
      )}
    </form>
  );
}
