"use client";

import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DurationField } from "@/components/duration-field";
import { PickOne } from "@/components/member-picker";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { readAmount } from "@/lib/targets";
import { cn, within15s } from "@/lib/utils";
import type { Kind } from "@/server/requirements";
import { adjust, unadjust } from "../actions";
import { amountFigure, amountText } from "../figures";
import type { Adjustment, AdjustMember } from "./adjustments";

// Adjusting one member (an override): what they owe this term in place of
// their account type's amount, and why. The reason is for officers who can
// set requirements only.

const REASON_ERROR = 'Say why, like "Studying abroad until April".';
// Placeholder copy, not yet worded by the designer.
const MEMBER_ERROR = "Choose a member.";

type Errors = { member?: string; amount?: string; reason?: string };

export type AdjustRequirement = { id: string; name: string; kind: Kind };

/** What their account type has them owe: "15h, from Active", or nothing. */
function requiredLine(kind: Kind, m: AdjustMember, adjusted: boolean): string {
  const start = adjusted ? "Without the adjustment" : "Required now";
  if (m.base === null) return `${start}: nothing.`;
  const from = m.baseFrom ? `, from ${m.baseFrom}` : "";
  return `${start}: ${amountFigure(kind, m.base)}${from}.`;
}

/**
 * The dialog: titled for the member when it's opened for one, or with the
 * member picker first ("Adjust a member").
 */
export function AdjustDialog({
  requirement,
  open,
  onOpenChange,
  member,
  members = [],
  adjustments = [],
  existing,
}: {
  requirement: AdjustRequirement;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The member it's for; leave out to pick one from `members`. */
  member?: AdjustMember;
  members?: AdjustMember[];
  /** The adjustments there are, for picking someone who has one already. */
  adjustments?: Adjustment[];
  /** The member's adjustment, when changing one. */
  existing?: { amount: number; reason: string };
}) {
  const { kind } = requirement;
  const [picked, setPicked] = useState<string | null>(null);
  const [amount, setAmount] = useState(
    existing ? amountText(kind, existing.amount) : "",
  );
  const [reason, setReason] = useState(existing?.reason ?? "");
  // The fields started from the adjustment of someone picked here.
  const [filled, setFilled] = useState(false);
  const [checked, setChecked] = useState(false);
  const [refused, setRefused] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  const who = member ?? members.find((m) => m.id === picked);
  const adjustmentOf = (id: string | null) =>
    existing ?? adjustments.find((a) => a.member.id === id);
  const adjusted = adjustmentOf(picked);

  /**
   * Picking someone brings their adjustment. Only what was typed into empty
   * fields stays: one member's amount and reason, edited or not, never carry
   * over to another.
   */
  function pick(id: string | null) {
    if (filled || (!amount && !reason)) {
      const next = adjustmentOf(id);
      setAmount(next ? amountText(kind, next.amount) : "");
      setReason(next?.reason ?? "");
      setFilled(Boolean(next));
    }
    setPicked(id);
  }

  const read = readAmount(kind, amount.trim());
  const errors: Errors = checked
    ? {
        member: who ? undefined : MEMBER_ERROR,
        amount: typeof read === "object" ? read.error : undefined,
        reason: reason.trim() ? undefined : REASON_ERROR,
      }
    : refused;

  function close() {
    onOpenChange(false);
    setPicked(null);
    setAmount(existing ? amountText(kind, existing.amount) : "");
    setReason(existing?.reason ?? "");
    setFilled(false);
    setChecked(false);
    setRefused({});
  }

  async function save() {
    if (saving || removing) return;
    setChecked(true);
    setRefused({});
    if (!who || typeof read === "object" || !reason.trim()) return;
    setSaving(true);
    try {
      const result = await within15s(
        adjust({
          requirementId: requirement.id,
          memberId: who.id,
          amount: amount.trim(),
          reason: reason.trim(),
        }),
      );
      if (result.ok) {
        toast.success(`Saved. ${who.name} owes ${amountFigure(kind, read)}.`);
        setSaving(false);
        close();
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      setChecked(false);
      setRefused({
        amount: result.fieldErrors.amount?.[0],
        reason: result.fieldErrors.reason?.[0],
      });
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save the adjustment. Try again.");
    }
    setSaving(false);
  }

  async function remove() {
    if (!who || saving || removing) return;
    setRemoving(true);
    try {
      const result = await within15s(
        unadjust({ requirementId: requirement.id, memberId: who.id }),
      );
      if (!result.ok) throw new Error(result.error);
      toast.success(
        who.base === null
          ? // Placeholder copy, not yet worded by the designer.
            `Adjustment removed. ${who.name} doesn't owe ${requirement.name}.`
          : `Adjustment removed. ${who.name} owes ${amountFigure(kind, who.base)} again.`,
      );
      setRemoving(false);
      close();
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't remove the adjustment. Try again.");
      setRemoving(false);
    }
  }

  const busy = saving || removing;
  const placeholder =
    who?.base != null ? amountText(kind, who.base) : undefined;
  const hint = `Officers with permission for ${requirement.name} see this. ${
    who ? `${who.firstName} doesn't.` : "The member doesn't."
  }`;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(o) : !busy && close())}
    >
      <DialogContent
        title={
          member ? `Adjust ${member.name}'s requirement` : "Adjust a member"
        }
        footer={
          <>
            {adjusted && (
              <Button
                variant="danger-outline"
                busy={removing}
                disabled={saving}
                onClick={remove}
                className="md:mr-auto"
              >
                Remove adjustment
              </Button>
            )}
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              busy={saving}
              disabled={removing || !who}
              onClick={save}
            >
              Save adjustment
            </Button>
          </>
        }
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="flex flex-col gap-4"
        >
          {!member && (
            <Field id="adjust-member" label="Member" error={errors.member}>
              {(props) => (
                <PickOne
                  id={props.id}
                  describedBy={props["aria-describedby"]}
                  items={members}
                  value={picked}
                  onChange={pick}
                  label="Member"
                  // Placeholder copy, not yet worded by the designer.
                  title="Choose a member"
                  error={errors.member}
                />
              )}
            </Field>
          )}
          {who && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              {requiredLine(kind, who, Boolean(adjusted))}
            </p>
          )}
          {kind === "hours" ? (
            <DurationField
              id="adjust-amount"
              label="Required this term"
              value={amount}
              onChange={setAmount}
              error={errors.amount}
              placeholder={placeholder}
              disabled={!who}
            />
          ) : (
            <Field
              id="adjust-amount"
              label="Required this term"
              error={errors.amount}
            >
              {(props) => (
                <div className="flex items-center gap-2">
                  <input
                    {...props}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={40}
                    placeholder={placeholder}
                    disabled={!who}
                    className={cn(
                      fieldClass(errors.amount),
                      "w-18",
                      "disabled:cursor-not-allowed disabled:opacity-50",
                    )}
                  />
                  {kind === "percentage" && <span aria-hidden>%</span>}
                </div>
              )}
            </Field>
          )}
          <Field
            id="adjust-reason"
            label="Reason"
            hint={hint}
            error={errors.reason}
          >
            {(props) => (
              <textarea
                {...props}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
                rows={3}
                disabled={!who}
                className={cn(
                  fieldClass(errors.reason),
                  "h-auto py-2 md:h-auto lg:h-auto",
                  "disabled:cursor-not-allowed disabled:opacity-50",
                )}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The Required amounts tab's "Adjusted for one member" box. */
export function AdjustmentsBox({
  requirement,
  adjustments,
  members,
  editable,
}: {
  requirement: AdjustRequirement;
  adjustments: Adjustment[];
  /** Who "Adjust a member" can pick. */
  members: AdjustMember[];
  /** Only the current term's adjustments change. */
  editable: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState<Adjustment | null>(null);
  const addButton = (phone: boolean) =>
    editable && (
      <Button
        size={phone ? "control" : "small"}
        onClick={() => setAdding(true)}
        className={phone ? "w-full md:hidden" : "max-md:hidden"}
      >
        {phone && <Plus aria-hidden />}
        Adjust a member
      </Button>
    );
  return (
    <section className="overflow-hidden rounded-md border border-border-default">
      <header className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
        <h2 className={cn("flex items-center gap-2", TYPE.itemTitle)}>
          Adjusted for one member
          <Counter>{adjustments.length}</Counter>
        </h2>
        <span className="ml-auto">{addButton(false)}</span>
      </header>
      <ul>
        {adjustments.length === 0 && (
          <li className="px-4 py-3 text-fg-muted">
            Nobody is adjusted. Each member owes their account type&apos;s
            amount.
          </li>
        )}
        {adjustments.map((a) => (
          <li
            key={a.member.id}
            className="border-t border-border-muted first:border-0"
          >
            <button
              type="button"
              disabled={!editable}
              onClick={() => setChanging(a)}
              className="flex w-full items-start gap-3 px-4 py-3 text-left focus-inside enabled:hover:bg-control-hover"
            >
              <MemberAvatar initials={a.member.initials} size={32} />
              <span className="min-w-0 flex-1">
                <span className={cn("block", TYPE.itemTitle)}>
                  {a.member.name}
                </span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {a.reason}
                </span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  Set by {a.setBy ?? "a former member"} · {a.setOn}
                </span>
              </span>
              <span className="tabular-nums">
                {amountFigure(requirement.kind, a.amount)}
              </span>
            </button>
          </li>
        ))}
        {editable && (
          <li className="border-t border-border-muted px-4 py-3 md:hidden">
            {addButton(true)}
          </li>
        )}
      </ul>
      {editable && (
        <AdjustDialog
          key={adding ? "adding" : "closed"}
          requirement={requirement}
          open={adding}
          onOpenChange={setAdding}
          members={members}
          adjustments={adjustments}
        />
      )}
      {changing && (
        <AdjustDialog
          key={changing.member.id}
          requirement={requirement}
          open
          onOpenChange={(o) => !o && setChanging(null)}
          member={changing.member}
          existing={{ amount: changing.amount, reason: changing.reason }}
        />
      )}
    </section>
  );
}

/** "Adjust for this member" or "Change adjustment", on a member's page. */
export function AdjustButton({
  requirement,
  member,
  existing,
}: {
  requirement: AdjustRequirement;
  member: AdjustMember;
  existing?: { amount: number; reason: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="invisible" onClick={() => setOpen(true)}>
        <Pencil aria-hidden />
        {existing ? "Change adjustment" : "Adjust for this member"}
      </Button>
      <AdjustDialog
        key={`${open}-${existing?.amount}-${existing?.reason}`}
        requirement={requirement}
        open={open}
        onOpenChange={setOpen}
        member={member}
        existing={existing}
      />
    </>
  );
}
