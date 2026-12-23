"use client";

import { Ellipsis, Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { MoneyInput } from "@/components/money-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { money, moneyText, readMoney } from "@/lib/money";
import { useOnOpen } from "@/lib/use-on-open";
import { cn, within15s } from "@/lib/utils";
import { changeDues, putBackDues } from "./actions";
import { Confirm, duesTaskNote } from "./dialogs";

// Changing one member's dues: a money officer lowers what they owe for a
// term's dues, with a note only money officers see (the member asked outside
// HQ). No approval step. Putting them back asks first.

const WIDE = "md:w-[min(640px,calc(100vw-96px-48px))] lg:w-[640px]";
const NOTE_ERROR = "Add a note saying why.";

/** A term's dues the member still owes something toward. */
export type ChangeableDues = {
  termId: string;
  /** "Spring 2027 dues". */
  name: string;
  /** "Actives". */
  accountType: string;
  usualCents: number;
  amountCents: number;
  paidCents: number;
  /** Their dues task can still be ticked off or open again. */
  hasDuesTask: boolean;
};

type Who = { id: string; name: string; firstName: string };

export function ChangeDuesDialog({
  open,
  onOpenChange,
  member,
  dues,
  termId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  member: Who;
  /** Every term's dues that can be changed; at least one. */
  dues: ChangeableDues[];
  /** The term to start on, for "Change dues again…". */
  termId?: string;
}) {
  const start = () => {
    const first = dues.find((d) => d.termId === termId) ?? dues[0];
    return {
      termId: first?.termId ?? "",
      amount: first ? moneyText(first.usualCents) : "",
      note: "",
    };
  };
  const [f, setF] = useState(start);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const chosen = dues.find((d) => d.termId === f.termId);
  const typed = readMoney(f.amount, { allowZero: true });
  // Any other amount is refused, so it says nothing about the task.
  const taskNote =
    chosen?.hasDuesTask &&
    typeof typed === "number" &&
    typed >= chosen.paidCents &&
    typed <= chosen.usualCents
      ? duesTaskNote(
          member.firstName,
          chosen.amountCents - chosen.paidCents,
          typed - chosen.paidCents,
        )
      : undefined;

  useOnOpen(open, () => setF(start()));

  function close() {
    onOpenChange(false);
    setErrors({});
  }

  function check(): number | null {
    if (!chosen) return null;
    const cents = readMoney(f.amount, { allowZero: true });
    const found: Record<string, string | undefined> = {
      note: f.note.trim() ? undefined : NOTE_ERROR,
    };
    if (typeof cents === "object") found.amount = cents.error;
    else if (cents > chosen.usualCents) {
      found.amount = `Enter up to ${money(chosen.usualCents)}, what ${chosen.accountType} pay.`;
    } else if (cents < chosen.paidCents) {
      found.amount = `${member.firstName} has paid ${money(chosen.paidCents)} toward these dues. Enter ${money(chosen.paidCents)} or more.`;
    }
    setErrors(found);
    return Object.values(found).some(Boolean) || typeof cents === "object"
      ? null
      : cents;
  }

  async function save() {
    if (saving || !chosen) return;
    const cents = check();
    if (cents === null) return;
    setSaving(true);
    try {
      const result = await within15s(
        changeDues({
          memberId: member.id,
          termId: chosen.termId,
          amount: f.amount,
          note: f.note.trim(),
        }),
      );
      if (result.ok) {
        toast.success(
          `Changed ${member.name}'s ${chosen.name} to ${money(cents)}.`,
        );
        setSaving(false);
        close();
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      setErrors(
        Object.fromEntries(
          Object.entries(result.fieldErrors).map(([k, v]) => [k, v[0]]),
        ),
      );
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't change the dues. Try again.");
    }
    setSaving(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(o) : !saving && close())}
    >
      <DialogContent
        title={`Change ${member.name}'s dues`}
        className={WIDE}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button variant="primary" busy={saving} onClick={save}>
              Change dues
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
          {errors[""] && <Flash variant="danger">{errors[""]}</Flash>}
          {dues.length > 1 ? (
            <Field id="change-dues-term" label="Dues">
              {(props) => (
                <Select
                  {...props}
                  value={f.termId}
                  onChange={(id) => {
                    const next = dues.find((d) => d.termId === id);
                    setF((x) => ({
                      ...x,
                      termId: id,
                      amount: next ? moneyText(next.usualCents) : x.amount,
                    }));
                  }}
                  options={dues.map((d) => ({
                    value: d.termId,
                    label: d.name,
                  }))}
                />
              )}
            </Field>
          ) : (
            chosen && (
              <p className="tabular-nums">
                {chosen.name} · {chosen.accountType} pay{" "}
                {money(chosen.usualCents)}
              </p>
            )
          )}
          <Field
            id="change-dues-amount"
            label="New amount"
            hint={`What ${member.firstName} owes for these dues from now on. Enter 0.00 for none.`}
            error={errors.amount}
            below={taskNote}
          >
            {(props) => (
              <MoneyInput
                {...props}
                value={f.amount}
                onChange={(amount) => setF((x) => ({ ...x, amount }))}
              />
            )}
          </Field>
          <div>
            <label htmlFor="change-dues-note" className="block font-semibold">
              Note
            </label>
            <p
              id="change-dues-note-hint"
              className={cn(
                "mt-1 flex items-center gap-1 text-fg-muted",
                TYPE.small,
              )}
            >
              <Lock aria-hidden className="size-3.5 shrink-0" />
              Only officers who handle money see this. {member.firstName}{" "}
              doesn&apos;t.
            </p>
            <textarea
              id="change-dues-note"
              value={f.note}
              maxLength={500}
              rows={3}
              aria-invalid={errors.note ? true : undefined}
              aria-describedby={
                errors.note
                  ? "change-dues-note-hint change-dues-note-error"
                  : "change-dues-note-hint"
              }
              onChange={(e) => setF((x) => ({ ...x, note: e.target.value }))}
              placeholder="Why, such as the request form it came from"
              className={cn(fieldClass(errors.note), "mt-2 h-auto py-2")}
            />
            {errors.note && (
              <p
                id="change-dues-note-error"
                className={cn("mt-1 text-danger-fg", TYPE.small)}
              >
                {errors.note}
              </p>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A changed-dues row's "…": Change dues again…, Put back to $85.00…. */
export function DuesChangeMenu({
  member,
  dues,
  canPutBack,
}: {
  member: Who;
  dues: ChangeableDues;
  /** Not for a deleted account, whose dues can't go up. */
  canPutBack: boolean;
}) {
  const [changing, setChanging] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const back = money(dues.usualCents);
  const reopens = dues.hasDuesTask && dues.paidCents >= dues.amountCents;

  async function putBack() {
    setBusy(true);
    try {
      const result = await within15s(
        putBackDues({ memberId: member.id, termId: dues.termId }),
      );
      if (!result.ok) throw new Error(result.error);
      // Placeholder copy, not yet worded by the designer.
      toast.success(`Put ${member.name}'s ${dues.name} back to ${back}.`);
      setConfirm(false);
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't put the dues back. Try again.");
    }
    setBusy(false);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="invisible"
            size="icon"
            aria-label={`More for ${dues.name}`}
            className="-mr-2"
          >
            <Ellipsis aria-hidden className="text-fg-muted" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onSelect={() => setChanging(true)}>
            Change dues again…
          </DropdownMenuItem>
          {canPutBack && (
            <DropdownMenuItem onSelect={() => setConfirm(true)}>
              Put back to {back}…
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ChangeDuesDialog
        open={changing}
        onOpenChange={setChanging}
        member={member}
        dues={[dues]}
      />
      <Confirm
        open={confirm}
        onCancel={() => setConfirm(false)}
        title={`Put ${member.name}'s dues back to ${back}?`}
        button="Put back"
        busy={busy}
        onConfirm={() => void putBack()}
      >
        {member.name} will owe {money(dues.usualCents - dues.amountCents)} more
        for {dues.name}
        {reopens && ", and their dues task opens again"}.
      </Confirm>
    </>
  );
}
