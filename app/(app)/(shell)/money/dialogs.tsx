"use client";

import { Ellipsis } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import { MoneyInput } from "@/components/money-field";
import {
  MemberPicker,
  PickOne,
  type PickableMember,
} from "@/components/member-picker";
import { MemberAvatar } from "@/components/ui/avatar";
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
import { TYPE } from "@/components/ui/type";
import { Select } from "@/components/ui/select";
import { saidKeptFirst } from "@/lib/kept-first";
import { money, moneyText, readMoney } from "@/lib/money";
import { samePlain } from "@/lib/plain-text";
import { dayDate } from "@/lib/term-dates";
import { useOnOpen } from "@/lib/use-on-open";
import { cn, within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { PaidToward, PayableCharge } from "@/server/dues";
import {
  addFee,
  editFee,
  editPayment,
  recordPayment,
  removeFee,
  removePayment,
} from "./actions";

// The Treasurer's money dialogs: Record payment, Add fee, and editing or
// removing a payment or a fee. The actions hold every rule; the dialogs check
// only what they can before sending, and show the action's refusals under
// the fields. Every money dialog with fields is the 640px form dialog.

export const WIDE = "md:w-[min(640px,calc(100vw-96px-48px))] lg:w-[640px]";
// Placeholder copy, not yet worded by the designer.
const MEMBER_ERROR = "Choose a member.";
// Placeholder copy, not yet worded by the designer.
export const FAILED = "Couldn't save. Try again.";

/** A member the dialogs can pick, with what they owe in dues and fees. */
export type PayableMember = PickableMember & {
  firstName: string;
  owedCents: number;
  /** Their dues and fees with something left, which a payment can be for. */
  charges: PayableCharge[];
  /** Whether they have a store order not paid, which Record payment can't pay. */
  storeOrder?: boolean;
};

/** A recorded payment, as Edit payment and Remove payment… read it. */
export type EditablePayment = {
  id: string;
  amountCents: number;
  paidOn: string;
  note: string | null;
  /** Null for a payment recorded before payments had a charge. */
  charge: { kind: PayableCharge["kind"]; id: string; name: string } | null;
  /**
   * What's left on its charge, besides this payment; below zero when a change
   * to the member's account type left the charge paid past.
   */
  leftCents: number;
  /** It's toward dues whose task can still be ticked off or open again. */
  hasDuesTask: boolean;
};

type Result = ActionResult<unknown>;

/**
 * What an amount does to a member's dues task, from what's left to pay now and
 * what would be left after; undefined when the task stays as it is.
 */
export function duesTaskNote(
  firstName: string,
  leftNow: number,
  leftAfter: number,
): string | undefined {
  if (leftNow > 0 === leftAfter > 0) return undefined;
  return leftAfter > 0
    ? `This also opens ${firstName}'s dues task again.`
    : `This also ticks off ${firstName}'s dues task.`;
}

const CHARGE_ERROR = "Choose what this payment is for.";

const keyOf = (c: Pick<PayableCharge, "kind" | "id">) => `${c.kind}:${c.id}`;

/** "Due Fri, Mar 19", with the year when it isn't this one. */
function dueText(dueOn: string, today: string): string {
  const year = dueOn.slice(0, 4);
  return `Due ${dayDate(dueOn)}${year === today.slice(0, 4) ? "" : `, ${year}`}`;
}

/** "$55.00 left of $85.00 · Due Fri, Mar 19": what's left on a charge, and when it's due. */
function leftLine(c: PayableCharge, today: string): string {
  const left = c.amountCents - c.paidCents;
  return [
    c.paidCents
      ? `${money(left)} left of ${money(c.amountCents)}`
      : `${money(left)} left`,
    c.kind === "late-fee" && c.forDues
      ? `For ${c.forDues}`
      : c.dueOn && dueText(c.dueOn, today),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The charge as the action takes it. */
const chargeInput = (c: PayableCharge) =>
  c.kind === "fee"
    ? { kind: c.kind, feeId: c.id }
    : { kind: c.kind, termId: c.id };

/** The refusal's words for each field, or throws for anything that isn't one. */
export function refusals(result: Result): Record<string, string | undefined> {
  if (result.ok) return {};
  if (result.error !== "invalid-input") {
    throw new Error(result.error);
  }
  return Object.fromEntries(
    Object.entries(result.fieldErrors).map(([k, v]) => [k, v[0]]),
  );
}

/** A member already chosen, shown as the picker's chosen row without its x. */
function ChosenMember({ member }: { member: PickableMember }) {
  return (
    <div className="flex items-center gap-2">
      <MemberAvatar initials={member.initials} size={24} />
      <span className={TYPE.itemTitle}>{member.name}</span>
    </div>
  );
}

export function DateInput({
  id,
  value,
  onChange,
  error,
  ...rest
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}) {
  return (
    <input
      {...rest}
      id={id}
      type="date"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(fieldClass(error), "md:w-50")}
    />
  );
}

/** Record payment, or Edit payment when `payment` is given. */
export function PaymentDialog({
  open,
  onOpenChange,
  members,
  member,
  payment,
  today,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Who can be picked; leave out when `member` is fixed. */
  members?: PayableMember[];
  /** From a member's account: already chosen. */
  member?: PayableMember;
  payment?: EditablePayment;
  today: string;
}) {
  const router = useRouter();
  // A member with one charge left has it chosen; with more, nothing is, so a
  // payment never lands on a charge by default.
  const only = (m?: PayableMember) =>
    m?.charges.length === 1 ? keyOf(m.charges[0]!) : "";
  const start = () => ({
    id: crypto.randomUUID(),
    picked: member?.id ?? null,
    charge: only(member),
    amount: payment ? moneyText(payment.amountCents) : "",
    paidOn: payment?.paidOn ?? today,
    note: payment?.note ?? "",
  });
  const [f, setF] = useState(start);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const who = member ?? members?.find((m) => m.id === f.picked);
  const chosen = who?.charges.find((c) => keyOf(c) === f.charge);
  // What the amount can be: what's left on the charge, and editing, this
  // payment's own amount too.
  const most = payment
    ? payment.charge
      ? payment.leftCents + payment.amountCents
      : (who?.owedCents ?? 0) + payment.amountCents
    : chosen
      ? chosen.amountCents - chosen.paidCents
      : 0;
  const typed = readMoney(f.amount);
  // An amount that leaves the charge paid past says nothing: it's refused, or
  // the member had already paid past it, so the task stays done.
  const taskNote =
    who && payment?.hasDuesTask && typeof typed === "number" && typed <= most
      ? duesTaskNote(who.firstName, payment.leftCents, most - typed)
      : undefined;
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  useOnOpen(open, () => setF(start()));

  function close() {
    onOpenChange(false);
    setErrors({});
  }

  async function save() {
    if (saving) return;
    const cents = readMoney(f.amount);
    const found = {
      member: who ? undefined : MEMBER_ERROR,
      charge: payment || chosen || !who ? undefined : CHARGE_ERROR,
      amount: typeof cents === "object" ? cents.error : undefined,
      paidOn: f.paidOn ? undefined : "Enter today or an earlier date.",
    };
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    if (!who || typeof cents === "object") return;
    setSaving(true);
    try {
      const fields = {
        amount: f.amount,
        paidOn: f.paidOn,
        note: f.note.trim(),
      };
      const result = await within15s(
        payment
          ? editPayment({ paymentId: payment.id, ...fields })
          : recordPayment({
              id: f.id,
              memberId: who.id,
              charge: chosen && chargeInput(chosen),
              ...fields,
            }),
      );
      if (result.ok) {
        // The first try's member, who may not be the one chosen now.
        const paidBy =
          "memberId" in result.data ? result.data.memberId : who.id;
        if (payment) toast.success("Saved.");
        else if (
          !saidKeptFirst(
            result,
            // Not on the page it already shows on.
            paidBy === member?.id
              ? undefined
              : {
                  label: "View",
                  onClick: () => router.push(`/money/members/${paidBy}`),
                },
          )
        ) {
          const id = f.id;
          const done = result.data.duesTask === "done";
          toast.success(
            `Recorded ${money(cents)} toward ${chosen?.name} from ${who.name}.${done ? " Their dues task is done." : ""}`,
            withUndo(
              () =>
                void removing(
                  () => removePayment({ paymentId: id }),
                  (removed) =>
                    removed.duesTask === "open"
                      ? "Removed. Their dues task is open again."
                      : "Removed.",
                ),
            ),
          );
        }
        setSaving(false);
        close();
        return;
      }
      setErrors(refusals(result));
    } catch {
      toast.error(FAILED);
    }
    setSaving(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(o) : !saving && close())}
    >
      <DialogContent
        title={payment ? "Edit payment" : "Record payment"}
        className={WIDE}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button variant="primary" busy={saving} onClick={save}>
              {payment
                ? "Save payment"
                : saving
                  ? "Recording…"
                  : "Record payment"}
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
          {member || payment ? (
            who && (
              <div>
                <p className="font-semibold">Member</p>
                <div className="mt-2">
                  <ChosenMember member={who} />
                </div>
              </div>
            )
          ) : (
            <Field id="payment-member" label="Member" error={errors.member}>
              {(props) => (
                <PickOne
                  id={props.id}
                  items={members ?? []}
                  value={f.picked}
                  onChange={(picked) =>
                    set({
                      picked,
                      charge: only(members?.find((m) => m.id === picked)),
                    })
                  }
                  label="Member"
                  title="Choose a member"
                  placeholder="Search members"
                  error={errors.member}
                  describedBy={props["aria-describedby"]}
                  inDialog
                />
              )}
            </Field>
          )}
          {payment ? (
            payment.charge && (
              <div>
                <p className="font-semibold">What it&apos;s for</p>
                <p className="mt-1">{payment.charge.name}</p>
                <p className={cn("text-fg-muted", TYPE.small)}>
                  A payment stays with its charge. To change the charge, remove
                  the payment and record it again.
                </p>
              </div>
            )
          ) : who && who.charges.length === 1 && chosen ? (
            <div>
              <p className="font-semibold">What it&apos;s for</p>
              <p className="mt-1 tabular-nums">
                {chosen.name} · {leftLine(chosen, today)}
              </p>
            </div>
          ) : (
            <Field
              id="payment-charge"
              label="What it's for"
              error={errors.charge}
              below={chosen && leftLine(chosen, today)}
            >
              {(props) => (
                <Select
                  {...props}
                  value={f.charge}
                  onChange={(charge) => set({ charge })}
                  disabled={!who}
                  placeholder={
                    who ? "Choose what it's for" : "Choose a member first"
                  }
                  options={(who?.charges ?? []).map((c) => ({
                    value: keyOf(c),
                    label: c.name,
                    description: leftLine(c, today),
                  }))}
                  error={errors.charge}
                  className="md:w-[320px]"
                />
              )}
            </Field>
          )}
          <Field
            id="payment-amount"
            label="Amount"
            aside={
              most > 0 ? (
                <button
                  type="button"
                  className={cn("text-link", TYPE.small)}
                  onClick={() => set({ amount: moneyText(most) })}
                >
                  Use {money(most)}
                </button>
              ) : undefined
            }
            hint={
              !who
                ? undefined
                : payment?.charge
                  ? `${who.firstName} owes ${money(Math.max(0, payment.leftCents))} on ${payment.charge.name}, besides this payment.`
                  : payment
                    ? // A payment from before payments had a charge.
                      `${who.firstName} owes ${money(most)} in dues and fees. Store orders are marked paid in the store.`
                    : chosen
                      ? `${who.firstName} owes ${money(chosen.amountCents - chosen.paidCents)} on ${chosen.name}.${who.storeOrder ? " Store orders are marked paid in the store." : ""}`
                      : undefined
            }
            error={errors.amount}
            below={taskNote}
          >
            {(props) => (
              <MoneyInput
                {...props}
                value={f.amount}
                onChange={(amount) => set({ amount })}
              />
            )}
          </Field>
          <Field id="payment-date" label="Date paid" error={errors.paidOn}>
            {(props) => (
              <DateInput
                {...props}
                value={f.paidOn}
                onChange={(paidOn) => set({ paidOn })}
                error={errors.paidOn}
              />
            )}
          </Field>
          <Field
            id="payment-note"
            label="Note"
            optional
            hint={`${who?.firstName ?? "The member"} sees this too.`}
            error={errors.note}
          >
            {(props) => (
              <input
                {...props}
                value={f.note}
                maxLength={200}
                onChange={(e) => set({ note: e.target.value })}
                placeholder="Venmo, cash or a check number"
                className={fieldClass(errors.note)}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Add fee for several members, or Edit fee when `fee` is given. */
export function FeeDialog({
  open,
  onOpenChange,
  members,
  member,
  fee,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Who can be picked, when adding. */
  members?: PickableMember[];
  /** From a member's account: already chosen; editing, the change is theirs only. */
  member?: PickableMember;
  /** Editing: the fee, and how many owe it (for everyone when no `member`). */
  fee?: {
    id: string;
    name: string;
    amountCents: number;
    dueOn: string | null;
    members: number;
    /** How many of them have a deleted account, whose fee can't go up. */
    deleted?: number;
    /** Added before today, so without a due date it's overdue already. */
    addedEarlier?: boolean;
  };
}) {
  const start = () => ({
    id: crypto.randomUUID(),
    name: fee?.name ?? "",
    amount: fee ? moneyText(fee.amountCents) : "",
    dueOn: fee?.dueOn ?? "",
    chosen: member ? [member.id] : [],
  });
  const [f, setF] = useState(start);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const forEveryone = Boolean(fee && !member);
  const pool = members ?? (member ? [member] : []);
  const picked = pool.filter((m) => f.chosen.includes(m.id));

  useOnOpen(open, () => setF(start()));

  function close() {
    onOpenChange(false);
    setErrors({});
    setConfirming(false);
  }

  async function save(confirmed = false) {
    if (saving) return;
    const cents = readMoney(f.amount);
    const found = {
      // Placeholder copy, not yet worded by the designer.
      name: f.name.trim() ? undefined : "Say what it's for.",
      amount: typeof cents === "object" ? cents.error : undefined,
      members: !fee && !f.chosen.length ? MEMBER_ERROR : undefined,
    };
    setErrors(found);
    if (Object.values(found).some(Boolean) || typeof cents === "object") return;
    if (forEveryone && fee && cents !== fee.amountCents && !confirmed) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setSaving(true);
    try {
      const dueOn = f.dueOn || undefined;
      const result = await within15s(
        fee
          ? editFee({
              feeId: fee.id,
              memberId: member?.id,
              name: f.name.trim(),
              amount: f.amount,
              dueOn,
            })
          : addFee({
              id: f.id,
              name: f.name.trim(),
              amount: f.amount,
              dueOn,
              memberIds: f.chosen,
            }),
      );
      if (result.ok) {
        if (!saidKeptFirst(result)) {
          toast.success(
            fee
              ? "Saved."
              : `Added ${f.name.trim()} for ${
                  f.chosen.length === 1 && picked[0]
                    ? picked[0].name
                    : `${f.chosen.length} members`
                }.`,
          );
        }
        setSaving(false);
        close();
        return;
      }
      setErrors(refusals(result));
    } catch {
      toast.error(FAILED);
    }
    setSaving(false);
  }

  const cents = readMoney(f.amount);
  const more = fee && typeof cents === "number" ? cents - fee.amountCents : 0;
  const count = f.chosen.length;
  const changing = fee ? fee.members - (more > 0 ? (fee.deleted ?? 0) : 0) : 0;

  return (
    <>
      <Dialog
        open={open && !confirming}
        onOpenChange={(o) => (o ? onOpenChange(o) : !saving && close())}
      >
        <DialogContent
          title={fee ? "Edit fee" : "Add fee"}
          changed={!samePlain(f, { ...start(), id: f.id })}
          className={WIDE}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button variant="primary" busy={saving} onClick={() => save()}>
                {fee
                  ? // Placeholder copy, not yet worded by the designer.
                    "Save fee"
                  : count > 1
                    ? `Add fee for ${count} members`
                    : "Add fee"}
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
            {(!fee || forEveryone) && (
              <Field id="fee-name" label="What it's for" error={errors.name}>
                {(props) => (
                  <input
                    {...props}
                    value={f.name}
                    maxLength={80}
                    onChange={(e) => set({ name: e.target.value })}
                    placeholder="Spring formal ticket"
                    className={fieldClass(errors.name)}
                  />
                )}
              </Field>
            )}
            <Field id="fee-amount" label="Amount" error={errors.amount}>
              {(props) => (
                <MoneyInput
                  {...props}
                  value={f.amount}
                  onChange={(amount) => set({ amount })}
                />
              )}
            </Field>
            {(!fee || forEveryone) && (
              <Field
                id="fee-due"
                label="Due date"
                optional
                hint={
                  fee?.addedEarlier
                    ? // Placeholder copy, not yet worded by the designer.
                      "Without one, it was due the day it was added, so it shows as overdue at once."
                    : "Without one, it's due now, and shows as overdue from tomorrow."
                }
                error={errors.dueOn}
              >
                {(props) => (
                  <DateInput
                    {...props}
                    value={f.dueOn}
                    onChange={(dueOn) => set({ dueOn })}
                    error={errors.dueOn}
                  />
                )}
              </Field>
            )}
            {!fee &&
              (member ? (
                <div>
                  <p className="font-semibold">Members</p>
                  <div className="mt-2">
                    <ChosenMember member={member} />
                  </div>
                </div>
              ) : (
                <Field
                  id="fee-members"
                  label="Members"
                  hint={
                    count
                      ? `Covers ${count} ${count === 1 ? "member" : "members"}`
                      : undefined
                  }
                  error={errors.members}
                >
                  {() => (
                    <MemberPicker
                      members={members ?? []}
                      chosen={f.chosen}
                      onChange={(chosen) => set({ chosen })}
                      label="Members"
                      title="Choose members"
                      placeholder="Search members"
                    />
                  )}
                </Field>
              ))}
          </form>
        </DialogContent>
      </Dialog>
      {fee && (
        <Confirm
          open={confirming}
          onCancel={() => setConfirming(false)}
          discardBehind={close}
          title={`Change ${f.name.trim()} to ${typeof cents === "number" ? money(cents) : ""}?`}
          button="Change fee"
          variant="primary"
          busy={saving}
          onConfirm={() => save(true)}
        >
          {changing > 0
            ? `${changing} ${changing === 1 ? "member" : "members"} will owe ${money(Math.abs(more))} ${more > 0 ? "more" : "less"}.`
            : // Placeholder copy, not yet worded by the designer.
              "Nobody will owe more. Everyone who has it has left, and their accounts were deleted."}
        </Confirm>
      )}
    </>
  );
}

/** A confirmation: one question, one button. */
export function Confirm({
  open,
  onCancel,
  title,
  button,
  variant = "danger",
  busy,
  onConfirm,
  discardBehind,
  children,
  more,
}: {
  open: boolean;
  onCancel: () => void;
  /** Closes the form it took the place of, when that has unsaved changes. */
  discardBehind?: () => void;
  title: string;
  button: string;
  variant?: "danger" | "primary";
  busy: boolean;
  onConfirm: () => void;
  /** The sentence saying what happens. */
  children: ReactNode;
  /** Anything under it, such as the box of what changes. */
  more?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onCancel()}>
      <DialogContent
        title={title}
        description={children}
        discardBehind={discardBehind}
        footer={
          <>
            <Button disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            <Button variant={variant} busy={busy} onClick={onConfirm}>
              {button}
            </Button>
          </>
        }
      >
        {more}
      </DialogContent>
    </Dialog>
  );
}

/** Runs a removal and says how it went; true when it was done. */
async function removing<T>(
  run: () => Promise<ActionResult<T>>,
  done: string | ((data: T) => string),
): Promise<boolean> {
  try {
    const result = await within15s(run());
    if (result.ok) {
      toast.success(typeof done === "string" ? done : done(result.data));
      return true;
    }
    if (result.error === "invalid-input" && result.fieldErrors[""]) {
      toast.error(result.fieldErrors[""][0]);
      return false;
    }
    throw new Error(result.error);
  } catch {
    // Placeholder copy, not yet worded by the designer.
    toast.error("Couldn't remove it. Try again.");
    return false;
  }
}

function MoreButton({ label }: { label: string }) {
  return (
    <DropdownMenuTrigger asChild>
      <Button
        variant="invisible"
        size="icon"
        aria-label={label}
        className="-mr-2"
      >
        <Ellipsis aria-hidden className="text-fg-muted" />
      </Button>
    </DropdownMenuTrigger>
  );
}

/** A payment's "…": Edit payment, Remove payment…. */
export function PaymentMenu({
  member,
  payment,
  today,
}: {
  member: PayableMember;
  payment: EditablePayment;
  today: string;
}) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  // What removing it adds to what they owe: nothing for the part paid past
  // its charge.
  const more =
    Math.max(0, payment.leftCents + payment.amountCents) -
    Math.max(0, payment.leftCents);
  const reopens = payment.hasDuesTask && payment.leftCents <= 0 && more > 0;
  return (
    <>
      <DropdownMenu>
        <MoreButton label="More for this payment" />
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            Edit payment
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setConfirm(true)}>
            Remove payment…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PaymentDialog
        open={editing}
        onOpenChange={setEditing}
        member={member}
        payment={payment}
        today={today}
      />
      <Confirm
        open={confirm}
        onCancel={() => setConfirm(false)}
        title="Remove this payment?"
        button="Remove payment"
        busy={busy}
        onConfirm={async () => {
          setBusy(true);
          if (
            await removing(
              () => removePayment({ paymentId: payment.id }),
              "Removed.",
            )
          ) {
            setConfirm(false);
          }
          setBusy(false);
        }}
      >
        {payment.charge && more === 0
          ? `${member.name} won't owe any more on ${payment.charge.name}, because they've paid more than they owe.`
          : `${member.name} will owe ${money(payment.charge ? more : payment.amountCents)} more${payment.charge ? ` on ${payment.charge.name}` : ""}${reopens ? ", and their dues task opens again" : ""}.`}{" "}
        The audit log keeps a record.
      </Confirm>
    </>
  );
}

/** A fee's "…": Edit fee, Remove fee…, for one member or for everyone who owes it. */
export function FeeMenu({
  fee,
  member,
}: {
  fee: {
    id: string;
    name: string;
    amountCents: number;
    dueOn: string | null;
    members: number;
    deleted?: number;
    addedEarlier?: boolean;
    /** What's been paid toward it, which holds it; null for nothing. */
    paid: PaidToward | null;
  };
  /** On a member's account: the change is theirs only. */
  member?: PickableMember;
}) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const { paid } = fee;
  return (
    <>
      <DropdownMenu>
        <MoreButton label={`More for ${fee.name}`} />
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            Edit fee
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setConfirm(true)}>
            Remove fee…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FeeDialog
        open={editing}
        onOpenChange={setEditing}
        member={member}
        fee={fee}
      />
      {paid && (
        <Dialog open={confirm} onOpenChange={setConfirm}>
          <DialogContent
            title={`${fee.name} can't be removed`}
            description={
              paid.members === 1
                ? `${paid.name ?? "1 member"} has paid ${money(paid.cents)} toward it. Remove that payment first.`
                : `${paid.members} members have paid ${money(paid.cents)} toward it. Remove those payments first.`
            }
            hideX
            footer={
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
            }
          />
        </Dialog>
      )}
      <Confirm
        open={confirm && !paid}
        onCancel={() => setConfirm(false)}
        title={`Remove ${fee.name}?`}
        button="Remove fee"
        busy={busy}
        onConfirm={async () => {
          setBusy(true);
          // Placeholder copy, not yet worded by the designer.
          if (
            await removing(
              () =>
                removeFee({
                  feeId: fee.id,
                  memberId: member?.id,
                }),
              "Fee removed.",
            )
          ) {
            setConfirm(false);
          } else {
            // Someone may have paid toward it since the page loaded: with that
            // known, this turns into the dialog saying so.
            router.refresh();
          }
          setBusy(false);
        }}
      >
        {member
          ? `${member.name} won't owe it.`
          : `${fee.members} ${fee.members === 1 ? "member" : "members"} won't owe it.`}
      </Confirm>
    </>
  );
}
