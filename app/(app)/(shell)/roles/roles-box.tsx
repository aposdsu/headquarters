"use client";

import { Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DESKTOP, useMedia } from "@/lib/use-media";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { HeldRole } from "@/server/roles-held";
import { DetailBox } from "../groups/box";
import { GiveRole, type Recipient } from "./give-role";
import { RemoveGrant } from "./grants-table";

/**
 * The roles given to one group or member this term, with "Assign a role" and an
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
  /** More link rows, after "Assign a role". */
  more?: ReactNode;
}) {
  const desktop = useMedia(DESKTOP, false);
  const [removing, setRemoving] = useState<HeldRole | null>(null);
  const [opened, setOpened] = useState<HeldRole | null>(null);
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
          {roles.map((r) => {
            const words = (
              <>
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span className={cn("block", TYPE.itemTitle)}>
                    {r.roleName}
                  </span>
                  <span className={cn("block text-fg-muted", TYPE.small)}>
                    {r.allows}
                  </span>
                </span>
                <span className={cn("text-fg-muted", TYPE.small)}>
                  {r.from ? `${r.from} · ${r.termName}` : r.termName}
                </span>
              </>
            );
            return (
              <li key={r.id}>
                {desktop ? (
                  <div className="flex min-h-12 items-center gap-3 px-4 py-2">
                    {words}
                    <Button
                      variant="invisible"
                      size="icon"
                      aria-label={`Remove ${r.roleName} from ${recipient.name}`}
                      onClick={() => setRemoving(r)}
                      className="-mr-2"
                    >
                      <X aria-hidden className="text-fg-muted" />
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setOpened(r)}
                    className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left focus-inside hover:bg-control-hover"
                  >
                    {words}
                  </button>
                )}
              </li>
            );
          })}
          <li>
            <GiveRole recipient={recipient}>
              {(open) => (
                <button
                  type="button"
                  onClick={open}
                  className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-link focus-inside hover:bg-control-hover"
                >
                  <Plus aria-hidden className="size-4" />
                  <span className="flex-1">Assign a role</span>
                </button>
              )}
            </GiveRole>
          </li>
          {more}
        </ul>
      </DetailBox>
      <GrantSheet
        grant={opened}
        recipient={recipient.name}
        onClose={() => setOpened(null)}
        onRemove={(g) => {
          setOpened(null);
          setRemoving(roles.find((r) => r.id === g.id) ?? null);
        }}
      />
      <RemoveGrant grant={removing} onClose={() => setRemoving(null)} />
    </>
  );
}

type SheetGrant = Pick<HeldRole, "id" | "roleName" | "allows"> & {
  termName?: string;
};

/** A grant's sheet, on phones and tablets, with "Remove assignment…". */
export function GrantSheet({
  grant,
  recipient,
  onClose,
  onRemove,
}: {
  grant: SheetGrant | null;
  recipient: string;
  onClose: () => void;
  onRemove: (grant: SheetGrant) => void;
}) {
  return (
    <Dialog open={grant !== null} onOpenChange={(o) => !o && onClose()}>
      {grant && (
        <DialogContent
          title={grant.roleName}
          description={
            grant.termName ? `${recipient} · ${grant.termName}` : recipient
          }
          footer={
            <Button variant="danger-outline" onClick={() => onRemove(grant)}>
              Remove assignment…
            </Button>
          }
        >
          <p>{grant.allows}</p>
        </DialogContent>
      )}
    </Dialog>
  );
}
