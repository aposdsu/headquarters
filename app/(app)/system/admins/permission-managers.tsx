"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { TwoStepResetOffer } from "@/server/two-step";
import { Box } from "../../(shell)/groups/parts";
import { ResetTwoStepDialog } from "../../(shell)/members/reset-two-step";
import { PersonAvatar } from "../people";
import { resetTwoStep } from "./actions";

type Person = {
  memberId: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  /** Where their role comes from: "Their role comes from being President". */
  from: string;
  offer: TwoStepResetOffer;
};

/**
 * "Permission managers": people whose position lets them change permissions
 * without being admins, once they've set two-step sign-in up. As with an
 * admin's, only a system admin can reset it. Absent while nobody is in it.
 */
export function PermissionManagers({ people }: { people: Person[] }) {
  const [resetting, setResetting] = useState<string | null>(null);
  if (people.length === 0) return null;
  return (
    <div className="mt-6">
      <Box title="Permission managers" count={people.length}>
        <li className={cn("px-4 py-3 text-fg-muted", TYPE.small)}>
          They aren&apos;t admins, but their position lets them change
          permissions. Admins can&apos;t reset two-step sign-in for them, so you
          do it here.
        </li>
        {people.map((p) => (
          <li
            key={p.memberId}
            className="flex min-h-14 items-start gap-3 border-t border-border-muted px-4 py-2 md:items-center"
          >
            <PersonAvatar initials={p.initials} photoUrl={p.photoUrl} />
            <div className="flex min-w-0 flex-1 flex-col items-start gap-2 md:flex-row md:items-center md:justify-between">
              <div className="max-w-full min-w-0">
                <p className={cn("truncate", TYPE.itemTitle)}>{p.name}</p>
                <p className={cn("text-fg-muted", TYPE.small)}>{p.from}</p>
              </div>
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
