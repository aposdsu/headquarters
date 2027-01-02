"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { within15s } from "@/lib/utils";
import type { ServiceAccount } from "@/server/services/accounts";
import type { Service } from "@/server/services/list";
import { saveAccount } from "../actions";

// Placeholder copy, not yet worded by the designer.
const FAILED = "Couldn't save. Try again.";

/** "Account for Vercel": who signs in to it, never a password. */
export function AccountDialog({
  service,
  account,
  onClose,
}: {
  service: Service;
  account: ServiceAccount | undefined;
  onClose: () => void;
}) {
  const [main, setMain] = useState(account?.account ?? "");
  const [others, setOthers] = useState(account?.others ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrors({});
    try {
      const result = await within15s(
        saveAccount({ service: service.slug, account: main, others }),
      );
      if (result.ok) {
        toast.success("Account saved.");
        onClose();
        return;
      }
      if (result.error === "invalid-input") {
        setErrors(
          Object.fromEntries(
            Object.entries(result.fieldErrors).map(([k, [m]]) => [k, m]),
          ),
        );
        return;
      }
      toast.error(FAILED);
    } catch {
      toast.error(FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        title={`Account for ${service.name}`}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              type="submit"
              form="service-account"
              busy={busy}
            >
              Save
            </Button>
          </>
        }
      >
        <form
          id="service-account"
          onSubmit={save}
          noValidate
          className="flex flex-col gap-4"
        >
          <Field
            id="service-account-main"
            label="Account"
            hint="The email that signs in to it. Never its password."
            error={errors.account}
          >
            {(props) => (
              <input
                {...props}
                autoFocus
                type="email"
                autoComplete="off"
                value={main}
                maxLength={320}
                onChange={(e) => setMain(e.target.value)}
                className={fieldClass(errors.account)}
              />
            )}
          </Field>
          <Field
            id="service-account-others"
            label="Others with access"
            optional
            hint="So someone can still get in if the main account can't."
            error={errors.others}
          >
            {(props) => (
              <input
                {...props}
                autoComplete="off"
                value={others}
                maxLength={320}
                onChange={(e) => setOthers(e.target.value)}
                className={fieldClass(errors.others)}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
