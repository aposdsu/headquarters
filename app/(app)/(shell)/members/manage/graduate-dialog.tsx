"use client";

import { useState } from "react";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/ui/avatar";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import {
  graduationRows,
  type Graduation,
  type TableMember,
} from "@/server/members/table-view";
import { graduate } from "./actions";
import { inputClass } from "./cell-editor";

// Graduate…: who changes, shown before anything is saved.

const count = (n: number) => (n === 1 ? "1 member" : `${n} members`);

export function GraduateDialog({
  members,
  graduation,
  statuses,
  onClose,
  onDone,
}: {
  members: TableMember[];
  graduation: Graduation;
  /** Every status, for the names. */
  statuses: { value: string; label: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [termId, setTermId] = useState(graduation.terms[0]!.id);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const rows = graduationRows(members, graduation, termId);
  const changing = rows.filter((r) => r.changes);
  const { target } = graduation;
  // Placeholder copy for a member with no status, not yet worded.
  const nameOf = (id: string | null) =>
    statuses.find((s) => s.value === id)?.label ?? "No status";

  async function save() {
    if (saving) return;
    setSaving(true);
    setRefused(null);
    try {
      const result = await within15s(
        graduate({ memberIds: changing.map((r) => r.id), termId }),
      );
      if (!result.ok) {
        const why = refusalOf(result);
        if (!why) throw new Error(result.error);
        setRefused(why);
        setSaving(false);
        return;
      }
      toast.success(`Graduated ${count(result.data.graduated.length)}.`);
      onDone();
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't graduate them. Try again.");
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={`Graduate ${count(members.length)}`}
        // The sheet is 90% tall on phones however few are selected.
        className="h-[90dvh] md:h-auto md:max-h-[90dvh]"
        footer={
          <>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              busy={saving}
              disabled={!changing.length}
              onClick={() => void save()}
            >
              {saving ? "Graduating…" : `Graduate ${count(changing.length)}`}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field
            id="graduate-term"
            label="Term"
            hint={`Their status for this term becomes ${target.name}. Earlier terms don't change.`}
          >
            {(props) => (
              <select
                {...props}
                value={termId}
                onChange={(e) => setTermId(e.target.value)}
                className={inputClass()}
              >
                {graduation.terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <section
            aria-labelledby="who-changes"
            className="overflow-hidden rounded-md border border-border-default"
          >
            <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
              <h3 id="who-changes" className={TYPE.sectionTitle}>
                Who changes
              </h3>
              <span className="min-w-[22px] rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
                {changing.length}
              </span>
            </div>
            <ul>
              {rows.map((r) => (
                <li
                  key={r.id}
                  className="flex min-h-14 items-center gap-3 border-border-muted px-4 py-2 not-first:border-t"
                >
                  <MemberAvatar
                    initials={r.initials}
                    photoUrl={r.photoUrl}
                    size={32}
                  />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate", TYPE.itemTitle)}>
                      {r.name}
                    </span>
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {r.changes
                        ? `${nameOf(r.from)}, then ${target.name}`
                        : `Already ${target.name}`}
                    </span>
                  </span>
                  {!r.changes && <StatusLabel>No change</StatusLabel>}
                </li>
              ))}
            </ul>
          </section>
          <RefusalFlash>{refused}</RefusalFlash>
        </div>
      </DialogContent>
    </Dialog>
  );
}
