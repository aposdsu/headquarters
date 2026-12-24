"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { saidKeptFirst } from "@/lib/kept-first";
import { within15s } from "@/lib/utils";
import type { EmailOwner } from "@/server/invitations";
import { sentOrWaits } from "../invitations-go-out";
import { invite } from "./actions";
import { EmailField } from "./email-form";

// Invite someone: one dialog (a sheet on phones). The member's id is made
// once per opening, so a double submit or a retry invites once.

type Errors = Partial<
  Record<"firstName" | "lastName" | "email" | "accountTypeId", string>
>;

export function InviteDialog({
  statuses,
  term,
  profilesOn,
  onClose,
  onInvited,
  onShowInvitation,
}: {
  statuses: { id: string; name: string }[];
  term: string | null;
  profilesOn: boolean;
  onClose: () => void;
  onInvited: (memberId: string) => void;
  onShowInvitation: (invitationId: string) => void;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const [fields, setFields] = useState({
    firstName: "",
    lastName: "",
    email: "",
    accountTypeId: statuses[0]?.id ?? "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [owner, setOwner] = useState<EmailOwner | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof fields) => (value: string) =>
    setFields((f) => ({ ...f, [key]: value }));

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found: Errors = {};
    if (!fields.firstName.trim()) found.firstName = "Enter a first name.";
    if (!fields.lastName.trim()) found.lastName = "Enter a last name.";
    if (!fields.email.trim()) {
      found.email = "Enter an email address, like name@example.com.";
    }
    setErrors(found);
    setRefused(null);
    setOwner(null);
    const first = (["firstName", "lastName", "email"] as const).find(
      (k) => found[k],
    );
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(invite({ id, ...fields }));
      if (result.ok) {
        if (!saidKeptFirst(result)) {
          toast.success(
            sentOrWaits(
              result.data,
              result.email,
              `Invitation sent to ${result.data.name}.`,
            ),
          );
        }
        onInvited(result.data.id);
        return;
      }
      if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({
          firstName: f.firstName?.[0],
          lastName: f.lastName?.[0],
          email: f.email?.[0],
          accountTypeId: f.accountTypeId?.[0] ?? f.id?.[0],
        });
        setRefused(refusalOf(result));
        setOwner(result.owner);
      } else {
        throw new Error(result.error);
      }
    } catch {
      // The error toast names the action that failed and says to try again.
      toast.error("Couldn't send the invitation. Try again.");
    }
    setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        title="Invite someone"
        onInteractOutside={(e) => saving && e.preventDefault()}
        onEscapeKeyDown={(e) => saving && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button
              type="submit"
              form="invite-form"
              variant="primary"
              busy={saving}
            >
              {saving ? "Sending…" : "Send invitation"}
            </Button>
          </>
        }
      >
        <form
          id="invite-form"
          onSubmit={send}
          noValidate
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-4 md:flex-row md:gap-2 [&>*]:md:flex-1">
            <Field id="firstName" label="First name" error={errors.firstName}>
              {(props) => (
                <input
                  {...props}
                  value={fields.firstName}
                  onChange={(e) => set("firstName")(e.target.value)}
                  autoComplete="off"
                  autoFocus
                  className={fieldClass(errors.firstName)}
                />
              )}
            </Field>
            <Field id="lastName" label="Last name" error={errors.lastName}>
              {(props) => (
                <input
                  {...props}
                  value={fields.lastName}
                  onChange={(e) => set("lastName")(e.target.value)}
                  autoComplete="off"
                  className={fieldClass(errors.lastName)}
                />
              )}
            </Field>
          </div>
          <EmailField
            value={fields.email}
            onChange={set("email")}
            error={errors.email}
            owner={owner}
            profilesOn={profilesOn}
            onShowInvitation={onShowInvitation}
          />
          <Field
            id="accountTypeId"
            label="Account type"
            hint={term ? `For ${term}.` : undefined}
            error={errors.accountTypeId}
          >
            {(props) => (
              <Select
                {...props}
                value={fields.accountTypeId}
                onChange={set("accountTypeId")}
                options={statuses.map((s) => ({ value: s.id, label: s.name }))}
                error={errors.accountTypeId}
              />
            )}
          </Field>
          <RefusalFlash>{refused}</RefusalFlash>
        </form>
      </DialogContent>
    </Dialog>
  );
}
