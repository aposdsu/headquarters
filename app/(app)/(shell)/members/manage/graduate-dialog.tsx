"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import {
  graduationMoves,
  graduationRows,
  keepPositions,
  stayReason,
  type Graduation,
  type GraduationRow,
  type TableMember,
} from "@/server/members/table-view";
import { graduate } from "./actions";
import { inputClass } from "./cell-editor";

// Graduate…: each person's next step along the graduation order, shown before
// anything is saved.

const SHOWN = 5;

const count = (n: number) => (n === 1 ? "1 member" : `${n} members`);

/** A long list can be scrolled past the top, where the error shows. */
const bringIntoView = (el: HTMLElement | null) =>
  el?.scrollIntoView({ block: "nearest" });

export function GraduateDialog({
  members,
  graduation: latest,
  onClose,
  onDone,
}: {
  members: TableMember[];
  graduation: Graduation;
  onClose: () => void;
  onDone: () => void;
}) {
  // As it was when the dialog opened, so trying again after a save that got
  // through without an answer sends the same steps, not the next ones.
  const [graduation] = useState(latest);
  const [termId, setTermId] = useState(graduation.terms[0]!.id);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const termName = graduation.terms.find((t) => t.id === termId)!.name;
  const rows = graduationRows(members, graduation, termId);
  const staying = rows.filter((r) => !r.to);
  const steps = rows.flatMap(({ id, from, to }) =>
    from && to ? { id, from, to } : [],
  );
  const keeping = keepPositions(
    steps.flatMap(({ id }) => graduation.holders[termId]?.[id] ?? []),
  );

  async function save() {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const result = await within15s(graduate({ termId, members: steps }));
      if (!result.ok) throw new Error(result.error);
      const moved = result.data.graduated.length;
      const left = steps.length - moved;
      // Placeholder copy for people who had changed, not yet worded by the
      // designer.
      if (!moved) {
        toast.error(
          "Nobody was graduated. Their statuses had already changed.",
        );
      } else {
        toast.success(
          `Graduated ${count(moved)}.` +
            (left
              ? ` ${count(left)} had already changed, so they stay as they are.`
              : ""),
        );
      }
      onDone();
    } catch {
      setFailed(true);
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
              disabled={!steps.length}
              onClick={() => void save()}
            >
              {saving ? "Graduating…" : `Graduate ${count(steps.length)}`}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {failed && (
            <div ref={bringIntoView}>
              <Flash variant="danger">
                Nobody&apos;s status changed. Try again.
              </Flash>
            </div>
          )}
          <Field
            id="graduate-term"
            label="Term"
            hint="Each person moves to the next status in the graduation order for this term. Earlier terms don't change."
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
          {graduation.order.length === 0 ? (
            <NoOrder canSet={graduation.canSetOrder} />
          ) : (
            <>
              {graduationMoves(rows, graduation).map((m) => (
                <PeopleBox
                  key={`${termId}/${m.from}`}
                  id={`graduate-${m.from}`}
                  heading={m.heading}
                  rows={m.rows}
                  shown={SHOWN}
                />
              ))}
              {staying.length > 0 && (
                <PeopleBox
                  id="graduate-staying"
                  heading={
                    staying.length === 1
                      ? "1 person doesn't change"
                      : `${staying.length} people don't change`
                  }
                  rows={staying}
                  reasonOf={(r) => stayReason(r, graduation, termName)}
                />
              )}
              {steps.length > 0 && (
                <p className={cn("text-fg-muted", TYPE.small)}>
                  {`Their requirements and dues for ${termName} change to match their new status. ${keeping}`.trim()}
                </p>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Before an admin has set the graduation order, there's no next status. */
function NoOrder({ canSet }: { canSet: boolean }) {
  return (
    <Flash variant="attention">
      HQ doesn&apos;t know which status comes next.{" "}
      {canSet ? (
        <>
          Set the graduation order in{" "}
          <Link
            href="/settings/chapter/account-types"
            className="text-link underline"
          >
            Account types
          </Link>{" "}
          first.
        </>
      ) : (
        "Ask an admin to set the graduation order."
      )}
    </Flash>
  );
}

/** A group of people under what happens to them, the first few until asked. */
function PeopleBox({
  id,
  heading,
  rows,
  shown = rows.length,
  reasonOf,
}: {
  id: string;
  heading: string;
  rows: GraduationRow[];
  shown?: number;
  reasonOf?: (row: GraduationRow) => string;
}) {
  const [all, setAll] = useState(false);
  const visible = all ? rows : rows.slice(0, shown);
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-md border border-border-default"
    >
      <h3
        id={id}
        className={cn(
          "border-b border-border-default bg-canvas-subtle px-4 py-3",
          TYPE.sectionTitle,
        )}
      >
        {heading}
      </h3>
      <ul>
        {visible.map((r) => (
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
              {reasonOf && (
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {reasonOf(r)}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > visible.length && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="min-h-11 w-full border-t border-border-muted px-4 py-2 text-left text-link"
        >
          Show {rows.length - visible.length} more
        </button>
      )}
    </section>
  );
}
