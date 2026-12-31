"use client";

import { Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { HeldRole } from "@/server/roles-held";
import { DetailBox } from "../groups/box";
import { GiveRole, type Recipient } from "./give-role";
import { RemoveGrant } from "./grants-table";

/**
 * The roles given to one group or member this term, with "Give a role" and an
 * x for each, for whoever can assign roles. Only that person is shown it.
 */
export function RolesBox({
  recipient,
  roles,
  admin,
  removeAdmin,
  more,
}: {
  recipient: Recipient;
  roles: HeldRole[];
  /** A member who's an admin: the admin role comes first, with its own x. */
  admin?: boolean;
  removeAdmin?: () => void;
  /** More link rows, after "Give a role". */
  more?: ReactNode;
}) {
  const [removing, setRemoving] = useState<HeldRole | null>(null);
  const count = roles.length + (admin ? 1 : 0);
  return (
    <>
      <DetailBox title="Roles" aside={count > 0 ? count : undefined}>
        <ul className="divide-y divide-border-muted">
          {count === 0 && (
            <li className="px-4 py-3 text-fg-muted">
              {recipient.kind === "member"
                ? "No roles given directly."
                : "None"}
            </li>
          )}
          {admin && (
            <li className="flex min-h-12 items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className={cn("block", TYPE.itemTitle)}>Admin</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  No end date
                </span>
              </span>
              {removeAdmin && (
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`Remove admin role from ${recipient.name}`}
                  onClick={removeAdmin}
                  className="-mr-2"
                >
                  <X aria-hidden className="text-fg-muted" />
                </Button>
              )}
            </li>
          )}
          {roles.map((r) => (
            <li
              key={r.id}
              className="flex min-h-12 items-center gap-3 px-4 py-2"
            >
              <span className="min-w-0 flex-1 wrap-anywhere">
                <span className={cn("block", TYPE.itemTitle)}>
                  {r.roleName}
                </span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {r.allows}
                </span>
              </span>
              <span className={cn("text-fg-muted", TYPE.small)}>
                {r.termName}
              </span>
              <Button
                variant="invisible"
                size="icon"
                aria-label={`Remove ${r.roleName} from ${recipient.name}`}
                onClick={() => setRemoving(r)}
                className="-mr-2"
              >
                <X aria-hidden className="text-fg-muted" />
              </Button>
            </li>
          ))}
          <li>
            <GiveRole recipient={recipient}>
              {(open) => (
                <button
                  type="button"
                  onClick={open}
                  className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-link focus-inside hover:bg-control-hover"
                >
                  <Plus aria-hidden className="size-4" />
                  <span className="flex-1">Give a role</span>
                </button>
              )}
            </GiveRole>
          </li>
          {more}
        </ul>
      </DetailBox>
      <RemoveGrant grant={removing} onClose={() => setRemoving(null)} />
    </>
  );
}
