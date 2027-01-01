"use client";

import { Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ActionBar, useInPanel } from "@/components/ui/details-panel";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";
import { actionBar, actionBarButton, sideButton } from "../../../groups/parts";
import { ChangeDuesDialog, type ChangeableDues } from "../../change-dues";
import { FeeDialog, PaymentDialog, type PayableMember } from "../../dialogs";

// A member's account's right column: Record payment (in the sticky action
// bar on phones and tablets), the facts, Add fee and View profile. In the
// details panel beside Notifications, laid out as on phones.
export function AccountSide({
  member,
  email,
  status,
  profile,
  deleted,
  today,
  changeable,
  storeCents = 0,
}: {
  member: PayableMember;
  email: string | null;
  status: string | null;
  /** The profile's address, while profiles are switched on. */
  profile: string | null;
  /** Their account is deleted: what they owe can be settled, and nothing added. */
  deleted: boolean;
  today: string;
  /** Dues not paid in full, which "Change dues…" can lower. */
  changeable: ChangeableDues[];
  /** Store orders not paid, which To pay's total counts but Record payment can't pay. */
  storeCents?: number;
}) {
  const [paying, setPaying] = useState(false);
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState(false);
  // While only dues and fees are owed, this is To pay's own total.
  const duesApart = storeCents > 0 && member.owedCents > 0;
  const inPanel = useInPanel();
  const side = inPanel ? undefined : sideButton;
  return (
    <>
      {member.charges.length > 0 && (
        <ActionBar className={actionBar}>
          <Button
            variant="primary"
            className={actionBarButton}
            onClick={() => setPaying(true)}
          >
            Record payment
          </Button>
        </ActionBar>
      )}
      {(duesApart || status || email) && (
        <dl
          aria-label="Account"
          className="rounded-md border border-border-default bg-canvas px-4 py-2"
        >
          {duesApart && (
            <div className="flex justify-between gap-2 py-1">
              <dt className="text-fg-muted">Dues and fees</dt>
              <dd className="font-semibold tabular-nums">
                {money(member.owedCents)}
              </dd>
            </div>
          )}
          {status && (
            <div className="flex justify-between gap-2 py-1">
              <dt className="text-fg-muted">Status</dt>
              <dd>{status}</dd>
            </div>
          )}
          {email && (
            <div className="flex justify-between gap-2 py-1">
              <dt className="text-fg-muted">Email</dt>
              <dd className="min-w-0 text-right wrap-anywhere">
                <a href={`mailto:${email}`} className="text-link">
                  {email}
                </a>
              </dd>
            </div>
          )}
        </dl>
      )}
      <div
        className={
          inPanel
            ? "flex flex-wrap gap-2"
            : "flex flex-wrap gap-2 md:flex-col md:gap-0"
        }
      >
        {!deleted && (
          <Button className={cn(side)} onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Add fee
          </Button>
        )}
        {changeable.length > 0 && (
          <Button className={cn(side)} onClick={() => setChanging(true)}>
            <Pencil aria-hidden />
            Change dues…
          </Button>
        )}
        {profile && (
          <Link href={profile} className="px-3 py-2 text-link">
            View profile
          </Link>
        )}
      </div>
      <PaymentDialog
        open={paying}
        onOpenChange={setPaying}
        member={member}
        today={today}
      />
      <FeeDialog open={adding} onOpenChange={setAdding} member={member} />
      {changeable.length > 0 && (
        <ChangeDuesDialog
          open={changing}
          onOpenChange={setChanging}
          member={member}
          dues={changeable}
        />
      )}
    </>
  );
}
