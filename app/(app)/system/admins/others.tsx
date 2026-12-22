"use client";

import { Ellipsis, ShieldOff } from "lucide-react";
import { useState } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
      {/* Placeholder copy, not yet worded by the designer. */}
      <Box title="Others who can change permissions">
        <li className={cn("px-4 py-3 text-fg-muted", TYPE.small)}>
          They aren&apos;t admins, but a role or position lets them change
          permissions, so only you can reset their two-step sign-in.
        </li>
        {people.map((p) => (
          <li
            key={p.memberId}
            className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2"
          >
            <MemberAvatar initials={p.initials} size={32} />
            <span className={cn("min-w-0 flex-1 truncate", TYPE.itemTitle)}>
              {p.name}
            </span>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`More for ${p.name}`}
                >
                  <Ellipsis aria-hidden className="text-fg-muted" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setResetting(p.memberId)}>
                  <ShieldOff aria-hidden />
                  Reset two-step sign-in…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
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
