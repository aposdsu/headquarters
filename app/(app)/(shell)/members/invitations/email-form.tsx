"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Field, fieldClass } from "@/components/ui/field";
import type { EmailOwner } from "@/server/invitations";

// The email field both invitation dialogs share, with the refusals that name
// who already has an address.

export function EmailField({
  value,
  onChange,
  error,
  owner,
  profilesOn,
  onShowInvitation,
  hint,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  /** Who already has the address, when the action said so. */
  owner: EmailOwner | null;
  /** The member's profile exists to link to. */
  profilesOn: boolean;
  /** Closes the dialog and points at the invitation that already exists. */
  onShowInvitation: (invitationId: string) => void;
  hint?: string;
  autoFocus?: boolean;
}) {
  // Each message is one span: the field lays its error out as a flex row, so
  // loose pieces would be spaced apart.
  let shown: ReactNode = error ? <span>{error}</span> : error;
  if (error && owner) {
    shown = owner.invitationId ? (
      <span>
        This email already has an invitation. Resend it from the{" "}
        <button
          type="button"
          className="text-link underline"
          onClick={() => onShowInvitation(owner.invitationId!)}
        >
          invitation list
        </button>
        .
      </span>
    ) : (
      <span>
        This email belongs to {owner.name}.
        {profilesOn && (
          <>
            {" "}
            <Link href={`/members/${owner.id}`} className="text-link underline">
              View profile
            </Link>
          </>
        )}
      </span>
    );
  }
  return (
    <Field id="invite-email" label="Email" hint={hint} error={shown}>
      {(props) => (
        <input
          {...props}
          type="email"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          autoFocus={autoFocus}
          className={fieldClass(error)}
        />
      )}
    </Field>
  );
}
