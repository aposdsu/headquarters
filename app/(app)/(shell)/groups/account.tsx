"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { withUndo } from "@/components/ui/undo";
import { failedText, within15s } from "@/lib/utils";
import { CopyButton } from "../members/profile-parts";
import { removeAccount, saveAccount } from "./actions";
import { DetailBox } from "./box";

/** The position's own chapter Google account, which admins set. */
export function PositionAccount({
  positionId,
  email,
  domain,
  canSetDomain,
  editable,
}: {
  positionId: string;
  email: string | null;
  /** The chapter's Google Workspace domain, if it's set. */
  domain: string | null;
  /** Whether this person can open the setting for it. */
  canSetDomain: boolean;
  editable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  /** Why it didn't save, or nothing when it did. */
  async function save(address: string, couldnt: string) {
    try {
      const result = await within15s(
        saveAccount({ positionId, email: address }),
      );
      if (result.ok) return;
      const why =
        result.error === "invalid-input"
          ? (result.fieldErrors as Record<string, string[] | undefined>)
              .email?.[0]
          : undefined;
      return why ?? `${couldnt} Try again.`;
    } catch (e) {
      return failedText(e, couldnt);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) return setError("Enter the account's email address.");
    setSaving(true);
    const why = await save(value, "Couldn't save the account.");
    setError(why);
    if (!why) setOpen(false);
    setSaving(false);
  }

  /** Saved at once, with Undo putting the address back. */
  async function remove(was: string) {
    setSaving(true);
    const couldnt = "Couldn't remove the account.";
    try {
      const result = await within15s(removeAccount({ positionId }));
      if (result.ok) {
        setOpen(false);
        toast.success(
          "Removed the account.",
          withUndo(async () => {
            const why = await save(was, "Couldn't put the account back.");
            if (why) toast.error(why);
          }),
        );
      } else setError(`${couldnt} Try again.`);
    } catch (e) {
      setError(failedText(e, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DetailBox title="Position account">
        <div className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2">
          {email ? (
            <>
              <span className="min-w-0 flex-1 font-mono text-[0.8125rem] leading-5 break-all">
                {email}
              </span>
              <CopyButton value={email} what="address" />
            </>
          ) : (
            <span className="min-w-0 flex-1 text-fg-muted">Not set</span>
          )}
          {editable && (
            <Button
              size="small"
              onClick={() => {
                setValue(email ?? "");
                setError(undefined);
                setOpen(true);
              }}
            >
              {email ? "Change" : "Set"}
            </Button>
          )}
        </div>
      </DetailBox>

      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title="Position account"
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              {email && (
                <Button
                  variant="invisible"
                  className="text-danger-fg md:order-first md:mr-auto"
                  disabled={saving}
                  onClick={() => void remove(email)}
                >
                  Remove
                </Button>
              )}
              {domain && (
                <Button
                  type="submit"
                  form="account-form"
                  variant="primary"
                  busy={saving}
                >
                  Save
                </Button>
              )}
            </>
          }
        >
          {domain ? (
            <form id="account-form" noValidate onSubmit={submit}>
              <Field
                id="account-email"
                label="Chapter Google account"
                error={error}
              >
                {(props) => (
                  <input
                    {...props}
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    spellCheck={false}
                    value={value}
                    maxLength={254}
                    autoFocus
                    onChange={(e) => setValue(e.target.value)}
                    className={fieldClass(error)}
                  />
                )}
              </Field>
            </form>
          ) : (
            <p>
              Requires the chapter&apos;s Google Workspace domain.{" "}
              {canSetDomain ? (
                <Link
                  href="/settings/chapter/general#workspace-domain"
                  className="text-link underline"
                >
                  Add it in Settings
                </Link>
              ) : (
                "An admin adds it in Settings."
              )}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
