"use client";

import { useState } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { TwoStepResetOffer } from "@/server/two-step";
import { Box } from "../../(shell)/groups/parts";
import { ResetTwoStepDialog } from "../../(shell)/members/reset-two-step";
import { resetTwoStep } from "./actions";

type Person = {
  memberId: string;
  name: string;
  initials: string;
  offer: TwoStepResetOffer;
};

/**
 * People who can change permissions without being admins, once they've set
 * two-step sign-in up: like an admin's, only the system admin can reset it.
 */
export function OtherResets({ people }: { people: Person[] }) {
  const [resetting, setResetting] = useState<string | null>(null);
  if (people.length === 0) return null;
  return (
    <div className="mt-6">
      <Box title="Others who can change permissions" count={people.length}>
        <li className={cn("px-4 py-3 text-fg-muted", TYPE.small)}>
          They aren&apos;t admins, but a role or position lets them change
          permissions, so only you can reset their two-step sign-in. People who
          haven&apos;t set it up aren&apos;t listed.
        </li>
        {people.map((p) => (
          <li
            key={p.memberId}
            className="flex min-h-14 items-start gap-3 border-t border-border-muted px-4 py-2 md:items-center"
          >
            <MemberAvatar initials={p.initials} size={32} />
            <div className="flex min-w-0 flex-1 flex-col items-start gap-2 md:flex-row md:items-center md:justify-between">
              <span
                className={cn("max-w-full min-w-0 truncate", TYPE.itemTitle)}
              >
                {p.name}
              </span>
              <Button size="small" onClick={() => setResetting(p.memberId)}>
                Reset two-step sign-in…
              </Button>
            </div>
          </li>
        ))}
      </Box>
      {people.map((p) => (
        <ResetTwoStepDialog
          key={p.memberId}
          open={resetting === p.memberId}
          onOpenChange={(open) => setResetting(open ? p.memberId : null)}
          memberId={p.memberId}
          name={p.name}
          offer={p.offer}
          reset={resetTwoStep}
        />
      ))}
    </div>
  );
}
