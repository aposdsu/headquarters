"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import type { EmailOwner } from "@/server/invitations";
import { changeEmail } from "./actions";
import { EmailField } from "./email-form";

// Fix the email for someone whose invitation bounced, or change it for
// someone still waiting: saving sends a new invitation to the new address.

export function EmailDialog({
  memberId,
  name,
  current,
  bounced,
  profilesOn,
  onClose,
  onShowInvitation,
}: {
  memberId: string;
  name: string;
  current: string;
  /** The address bounced: "Fix", where a waiting one is "Change". */
  bounced: boolean;
  profilesOn: boolean;
  onClose: () => void;
  onShowInvitation: (invitationId: string) => void;
}) {
  const [email, setEmail] = useState(current);
  const [error, setError] = useState<string>();
  const [owner, setOwner] = useState<EmailOwner | null>(null);
  const [saving, setSaving] = useState(false);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(undefined);
    setOwner(null);
    if (!email.trim()) {
      setError("Enter an email address, like name@example.com.");
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(changeEmail({ memberId, email }));
      if (result.ok) {
        toast.success(`Invitation sent to ${email.trim()}.`);
        onClose();
        return;
      }
      if (result.error === "invalid-input") {
        setError(result.fieldErrors.email?.[0] ?? "Check the email address.");
        setOwner(result.owner);
      } else {
        throw new Error(result.error);
      }
    } catch {
      toast.error("Couldn't send the invitation. Try again.");
    }
    setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        title={`${bounced ? "Fix" : "Change"} the email for ${name}`}
        onInteractOutside={(e) => saving && e.preventDefault()}
        onEscapeKeyDown={(e) => saving && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button
              type="submit"
              form="invitation-email-form"
              variant="primary"
              busy={saving}
            >
              {saving ? "Sending…" : "Send invitation"}
            </Button>
          </>
        }
      >
        <form id="invitation-email-form" onSubmit={send} noValidate>
          <EmailField
            value={email}
            onChange={setEmail}
            error={error}
            owner={owner}
            profilesOn={profilesOn}
            onShowInvitation={onShowInvitation}
            hint="HQ sends a new invitation to this address."
            autoFocus
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
