"use client";

import { Shield, UserCog } from "lucide-react";
import { useState } from "react";
import { MemberAvatar, SquareAvatar } from "@/components/ui/avatar";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { Change } from "@/server/features/switches";
import { Box, MutedRow } from "../../../(shell)/groups/parts";

const PAGE = 10;

/** Every change to one switch, newest first, ten rows at a time. */
export function Changes({ changes }: { changes: Change[] }) {
  const [shown, setShown] = useState(PAGE);
  return (
    <div className="mt-8 pb-24 lg:pb-0">
      <Box title="Changes">
        {changes.length === 0 && (
          // Placeholder copy, not yet worded by the designer.
          <MutedRow>No changes yet.</MutedRow>
        )}
        {changes.slice(0, shown).map((c) => (
          <li
            key={c.id}
            className="flex items-start gap-3 border-border-muted px-4 py-3 not-first:border-t"
          >
            {c.who.kind === "member" ? (
              <MemberAvatar initials={c.who.initials} size={32} />
            ) : (
              <SquareAvatar
                icon={c.who.kind === "developer" ? UserCog : Shield}
                size={32}
              />
            )}
            <span className="min-w-0">
              <span className="block">
                <strong className="font-semibold">{c.who.name}</strong>
                {c.who.kind === "system-admin" && c.who.named && ","} {c.what}.
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {c.when}
              </span>
            </span>
          </li>
        ))}
        {changes.length > shown && (
          <li className="border-t border-border-muted">
            <button
              type="button"
              onClick={() => setShown(shown + PAGE)}
              className="flex min-h-11 w-full items-center px-4 text-link focus-inside"
            >
              Show more
            </button>
          </li>
        )}
      </Box>
    </div>
  );
}
