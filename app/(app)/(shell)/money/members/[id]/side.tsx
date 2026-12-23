"use client";

import { Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";
import { actionBar, actionBarButton, sideButton } from "../../../groups/parts";
import { ChangeDuesDialog, type ChangeableDues } from "../../change-dues";
import { FeeDialog, PaymentDialog, type PayableMember } from "../../dialogs";

// A member's account's right column: Record payment (in the sticky action
// bar on phones and tablets), the facts, Add fee and View profile.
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
  /** Store orders not paid, which Owes counts but Record payment can't pay. */
  storeCents?: number;
}) {
  const [paying, setPaying] = useState(false);
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState(false);
  return (
    <>
      {member.charges.length > 0 && (
        <div data-bottom-bar className={actionBar}>
          <Button
            variant="primary"
            className={actionBarButton}
            onClick={() => setPaying(true)}
          >
            Record payment
          </Button>
        </div>
      )}
      <dl
        aria-label="Account"
        className="rounded-md border border-border-default bg-canvas px-4 py-2"
      >
        <div className="flex justify-between gap-2 py-1">
          <dt className="text-fg-muted">Owes</dt>
          <dd className="text-right">
            <span className="block font-semibold tabular-nums">
              {money(member.owedCents + storeCents)}
            </span>
            {storeCents > 0 && (
              <span
                className={cn("block text-fg-muted tabular-nums", TYPE.small)}
              >
                {money(member.owedCents)} in dues and fees
              </span>
            )}
          </dd>
        </div>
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
      <div className="flex flex-wrap gap-2 md:flex-col md:gap-0">
        {!deleted && (
          <Button className={cn(sideButton)} onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Add fee
          </Button>
        )}
        {changeable.length > 0 && (
          <Button className={cn(sideButton)} onClick={() => setChanging(true)}>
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
