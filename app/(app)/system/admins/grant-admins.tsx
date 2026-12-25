"use client";

import { X } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { PickOne, type PickableMember } from "@/components/member-picker";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn, saved as succeeded } from "@/lib/utils";
import { Box, MutedRow } from "../../(shell)/groups/parts";
import { allowSwitches, stopSwitches } from "./actions";

/** "Who can change feature switches": admins only, saved as they're chosen. */
export function SwitchAdmins({
  chosen,
  admins,
}: {
  chosen: { memberId: string; name: string; initials: string }[];
  /** The admins not chosen yet. */
  admins: PickableMember[];
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);

  async function change(action: typeof allowSwitches, memberId: string) {
    if (busy) return;
    setBusy(true);
    const ok = await succeeded(action({ memberId }));
    setBusy(false);
    if (ok) toast.success("Saved.");
    // Placeholder copy, not yet worded by the designer.
    else toast.error("Couldn't save. Try again.");
  }

  return (
    <div className="mt-6">
      <Box title="Who can change feature switches">
        <li className="px-4 py-3">
          <p className={cn("mb-2 text-fg-muted", TYPE.small)}>
            These admins find Feature switches in their Admin menu and can turn
            features still being built on or off.
          </p>
          <div className="md:max-w-[640px]">
            <PickOne
              id={id}
              items={admins}
              value={null}
              onChange={(memberId) => {
                if (memberId) void change(allowSwitches, memberId);
              }}
              label="Add an admin"
              title="Add an admin"
              placeholder="Add an admin"
              noMatch={(s) => `No admin matches "${s}".`}
            />
          </div>
        </li>
        {chosen.length === 0 && (
          <MutedRow>Only you can change feature switches.</MutedRow>
        )}
        {chosen.map((a) => (
          <li
            key={a.memberId}
            className="flex min-h-14 flex-wrap items-center gap-3 border-t border-border-muted px-4 py-2"
          >
            <MemberAvatar initials={a.initials} size={32} />
            <span className={cn("min-w-20 flex-1 truncate", TYPE.itemTitle)}>
              {a.name}
            </span>
            <Button
              variant="invisible"
              size="icon"
              aria-label={`Remove ${a.name}`}
              disabled={busy}
              onClick={() => void change(stopSwitches, a.memberId)}
              className="-mr-2"
            >
              <X aria-hidden className="text-fg-muted" />
            </Button>
          </li>
        ))}
      </Box>
    </div>
  );
}
