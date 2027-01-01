"use client";

import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { ByWidth } from "@/components/ui/by-width";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { DESKTOP, useMedia } from "@/lib/use-media";
import { cn, failedText, within15s } from "@/lib/utils";
import type { GrantRow } from "@/server/roles";
import { dropGrant } from "../permissions/actions";
import { readGrantCover } from "./actions";
import { grantLine, HolderAvatar, kindName } from "../permissions/parts";

export type Grant = GrantRow & { covers: number };

/** One term's grants: a table on desktop, rows that open a sheet on phones and tablets. */
export function GrantsTable({
  terms,
  termId,
  grants,
  carries,
  canRemove,
}: {
  terms: { id: string; name: string }[];
  termId: string;
  grants: Grant[];
  /** HQ is still to start the term, with what's ticked for it. */
  carries: boolean;
  /** Whoever can assign roles; without it there's no x and no sheet button. */
  canRemove: boolean;
}) {
  const router = useRouter();
  const desktop = useMedia(DESKTOP, false);
  const [opened, setOpened] = useState<Grant | null>(null);
  const [removing, setRemoving] = useState<Grant | null>(null);
  const termName = terms.find((t) => t.id === termId)?.name ?? "";

  return (
    <>
      {terms.length > 0 && (
        <select
          aria-label="Term"
          value={termId}
          onChange={(e) =>
            router.push(`/roles?tab=grants&term=${e.target.value}`)
          }
          className={cn(fieldClass(), "mb-4 w-auto min-w-48")}
        >
          {terms.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      )}
      <div className="overflow-hidden rounded-md border border-border-default bg-canvas">
        {grants.length === 0 ? (
          <p className="px-4 py-3 text-fg-muted">
            {!termName
              ? "No assignments."
              : carries
                ? `No assignments in ${termName} yet. What's ticked in Carry-over starts with it.`
                : `No assignments in ${termName}.`}
          </p>
        ) : (
          <ByWidth desktop={desktop}>
            {(wide) =>
              wide ? (
                <table className="w-full text-left">
                  <thead
                    className={cn("bg-canvas-subtle text-fg-muted", TYPE.small)}
                  >
                    <tr>
                      <th className="px-4 py-2 font-semibold">Role</th>
                      <th className="px-4 py-2 font-semibold">Assigned to</th>
                      <th className="w-12 px-2 py-2">
                        <span className="sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {grants.map((g) => (
                      <tr key={g.id} className="border-t border-border-muted">
                        <td className={cn("px-4 py-2", TYPE.itemTitle)}>
                          {g.roleName}
                        </td>
                        <td className="px-4 py-2">
                          <span className="flex items-center gap-2">
                            <HolderAvatar holder={g.holder} small />
                            <span>{g.holder.name}</span>
                            <span className={cn("text-fg-muted", TYPE.small)}>
                              {kindName(g.holder.kind)}
                            </span>
                          </span>
                        </td>
                        <td className="px-2 py-1 text-right">
                          {canRemove && (
                            <Button
                              variant="invisible"
                              size="icon"
                              aria-label={`Remove ${g.roleName} from ${g.holder.name}`}
                              onClick={() => setRemoving(g)}
                            >
                              <X aria-hidden className="text-fg-muted" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <ul>
                  {grants.map((g) => (
                    <li
                      key={g.id}
                      className="border-t border-border-muted first:border-0"
                    >
                      <button
                        type="button"
                        onClick={() => setOpened(g)}
                        className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left focus-inside hover:bg-control-hover"
                      >
                        <HolderAvatar holder={g.holder} />
                        <span className="min-w-0 flex-1">
                          <span className={cn("block", TYPE.itemTitle)}>
                            {g.roleName}
                          </span>
                          <span
                            className={cn("block text-fg-muted", TYPE.small)}
                          >
                            {grantLine(g.holder, g.termName)}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            }
          </ByWidth>
        )}
      </div>

      <Dialog
        open={opened !== null}
        onOpenChange={(o) => !o && setOpened(null)}
      >
        {opened && (
          <DialogContent
            title={opened.roleName}
            description={grantLine(opened.holder, opened.termName)}
            footer={
              canRemove && (
                <Button
                  variant="danger-outline"
                  onClick={() => {
                    setOpened(null);
                    setRemoving(opened);
                  }}
                >
                  Remove assignment…
                </Button>
              )
            }
          >
            <p>
              {opened.covers === 0
                ? `No member has this role in ${opened.termName} yet.`
                : opened.covers === 1
                  ? `1 member has this role in ${opened.termName}.`
                  : `${opened.covers} members have this role in ${opened.termName}.`}
            </p>
          </DialogContent>
        )}
      </Dialog>
      <RemoveGrant grant={removing} onClose={() => setRemoving(null)} />
    </>
  );
}

/** "Remove this assignment?", with how many people lose its permissions. */
export function RemoveGrant({
  grant,
  onClose,
}: {
  grant: { id: string; covers: number | null } | null;
  onClose: () => void;
}) {
  const [read, setRead] = useState<{
    id: string;
    covers: number | null;
  } | null>(null);
  const id = grant?.id;
  const known = grant?.covers ?? null;
  useEffect(() => {
    if (!id || known !== null) return;
    void readGrantCover(id).then((covers) => setRead({ id, covers }));
  }, [id, known]);
  const covers = known ?? (read && read.id === id ? read.covers : null);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  function close() {
    setRefused(null);
    onClose();
  }

  async function remove(g: { id: string }) {
    setSaving(true);
    setRefused(null);
    const couldnt = "Couldn't remove the grant.";
    const failed = `${couldnt} Try again.`;
    try {
      const result = await within15s(dropGrant({ grantId: g.id }));
      if (result.ok || result.error === "not-found") close();
      else if (refusalOf(result)) setRefused(refusalOf(result));
      else toast.error(failed);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={grant !== null}
      onOpenChange={(o) => !o && !saving && close()}
    >
      {grant && (
        <DialogContent
          title="Remove this assignment?"
          description={whoLoses(covers)}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={saving}
                onClick={() => void remove(grant)}
              >
                {saving ? "Removing…" : "Remove assignment"}
              </Button>
            </>
          }
        >
          {refused && <RefusalFlash>{refused}</RefusalFlash>}
        </DialogContent>
      )}
    </Dialog>
  );
}

const itsPermissions =
  "its permissions on their next action, unless another grant gives them the same ones.";

function whoLoses(n: number | null) {
  if (n === null) return `The members it covers lose ${itsPermissions}`;
  if (n === 0)
    return "No member is covered by it, so removing it changes nothing right now.";
  if (n === 1) return `The 1 member it covers loses ${itsPermissions}`;
  return `The ${n} members it covers lose ${itsPermissions}`;
}
