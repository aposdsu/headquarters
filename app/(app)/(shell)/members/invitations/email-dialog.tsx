"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { dayLimitOf, RefusalFlash } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import type { EmailOwner } from "@/server/invitations";
import { sentOrWaits } from "../invitations-go-out";
import { changeEmail } from "./actions";
import { EmailField } from "./email-form";

// Fix the email for someone whose invitation bounced, change it for someone
// still waiting, or add one for a person imported without: saving sends a
// new invitation to the address.

export function EmailDialog({
  memberId,
  name,
  current,
  kind,
  profilesOn,
  onClose,
  onShowInvitation,
}: {
  memberId: string;
  name: string;
  current: string;
  /** "fix" a bounced address, "change" a waiting one, "add" one that's missing. */
  kind: "fix" | "change" | "add";
  profilesOn: boolean;
  onClose: () => void;
  onShowInvitation: (invitationId: string) => void;
}) {
  const router = useRouter();
  const [email, setEmail] = useState(current);
  const [error, setError] = useState<string>();
  const [dayLimit, setDayLimit] = useState<string | null>(null);
  const [owner, setOwner] = useState<EmailOwner | null>(null);
  const [saving, setSaving] = useState(false);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (saving || dayLimit !== null) return;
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
        toast.success(
          sentOrWaits(
            result.data,
            result.email,
            `Invitation sent to ${email.trim()}.`,
          ),
        );
        onClose();
        return;
      }
      const limit = dayLimitOf(result);
      if (limit) {
        setDayLimit(limit);
      } else if (result.error === "invalid-input") {
        setError(result.fieldErrors.email?.[0] ?? "Check the email address.");
        setOwner(result.owner);
      } else if (result.error === "not-found") {
        toast.info("This invitation was removed.");
        router.refresh();
        onClose();
        return;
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
        title={
          kind === "add"
            ? `Add an email for ${name}`
            : `${kind === "fix" ? "Fix" : "Change"} the email for ${name}`
        }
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
              disabled={dayLimit !== null}
            >
              {saving ? "Sending…" : "Send invitation"}
            </Button>
          </>
        }
      >
        <RefusalFlash className="mb-4">{dayLimit}</RefusalFlash>
        <form id="invitation-email-form" onSubmit={send} noValidate>
          <EmailField
            value={email}
            onChange={(value) => {
              setEmail(value);
              // The limit can be about the address that was there.
              setDayLimit(null);
            }}
            error={error}
            owner={owner}
            profilesOn={profilesOn}
            onShowInvitation={onShowInvitation}
            hint="The app sends a new invitation to this address."
            autoFocus
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
