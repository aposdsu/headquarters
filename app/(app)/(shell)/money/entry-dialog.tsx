"use client";

import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { MoneyInput } from "@/components/money-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { money, moneyText, readMoney } from "@/lib/money";
import { samePlain } from "@/lib/plain-text";
import { dayDate } from "@/lib/term-dates";
import { useOnOpen } from "@/lib/use-on-open";
import { within15s, couldnt } from "@/lib/utils";
import { addEntry, deleteEntry, editEntry } from "./actions";
import { Confirm, DateInput, refusals, WIDE } from "./dialogs";

// Add entry and Edit entry: one ledger entry, money in or out. The action
// holds every rule; the dialog checks only what it can before sending.

const DIRECTION_ERROR = "Choose money in or money out.";
const NEW = "\u0000new";
const NONE = "\u0000none";

/** A budget money out can be spent from. */
export type BudgetOption = {
  id: string;
  name: string;
  cents: number;
  spentCents: number;
};

export type LedgerEntryRow = {
  id: string;
  direction: "in" | "out";
  amountCents: number;
  date: string;
  category: string;
  note: string;
  budgetId: string | null;
};

export function EntryDialog({
  open,
  onOpenChange,
  categories,
  today,
  entry,
  budgets = [],
  spendingOn,
  deleting: deleteOnly = false,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: string[];
  today: string;
  /** Editing: the entry. */
  entry?: LedgerEntryRow;
  /** This term's budgets, and the one the entry is already against. */
  budgets?: BudgetOption[];
  /** Record spending: money out, from this budget. */
  spendingOn?: string;
  /** Opened by "Delete…" in the details panel: only the confirmation. */
  deleting?: boolean;
  /** After the entry is deleted. */
  onDeleted?: () => void;
}) {
  const start = () => ({
    direction: (entry?.direction ?? (spendingOn ? "out" : "")) as
      "in" | "out" | "",
    budgetId: entry?.budgetId ?? spendingOn ?? null,
    date: entry?.date ?? today,
    amount: entry ? moneyText(entry.amountCents) : "",
    category: entry?.category ?? "",
    newCategory: false,
    note: entry?.note ?? "",
  });
  const [f, setF] = useState(start);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(deleteOnly);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const budget = budgets.find((b) => b.id === f.budgetId);
  const typed = readMoney(f.amount);
  // How far the budget would be over with this entry, counting it once.
  const over =
    f.direction === "out" && budget && typeof typed === "number"
      ? budget.spentCents -
        (entry?.budgetId === budget.id ? entry.amountCents : 0) +
        typed -
        budget.cents
      : 0;

  const changed = !samePlain(f, start());

  useOnOpen(open, () => setF(start()));

  function close() {
    onOpenChange(false);
    setErrors({});
    setDeleting(false);
  }

  async function save() {
    if (saving) return;
    const cents = readMoney(f.amount);
    const found = {
      direction: f.direction ? undefined : DIRECTION_ERROR,
      amount: typeof cents === "object" ? cents.error : undefined,
      category: f.category.trim() ? undefined : "Choose a category.",
      note: f.note.trim() ? undefined : "Say what it was for.",
    };
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    setSaving(true);
    try {
      const input = {
        direction: f.direction,
        date: f.date,
        amount: f.amount,
        category: f.category.trim(),
        note: f.note.trim(),
        budgetId: f.direction === "out" ? f.budgetId : null,
      };
      const result = await within15s(
        entry ? editEntry({ id: entry.id, ...input }) : addEntry(input),
      );
      if (result.ok) {
        toast.success(entry ? "Saved." : "Added.");
        setSaving(false);
        close();
        return;
      }
      setErrors(refusals(result));
    } catch (error) {
      toast.error(couldnt("save the entry", error));
    }
    setSaving(false);
  }

  async function remove() {
    if (!entry || saving) return;
    setSaving(true);
    try {
      const result = await within15s(deleteEntry({ id: entry.id }));
      if (result.ok) {
        toast.success("Deleted.");
        setSaving(false);
        close();
        onDeleted?.();
        return;
      }
      throw new Error(result.error);
    } catch (error) {
      toast.error(couldnt("delete the entry", error));
    }
    setSaving(false);
  }

  return (
    <>
      <Dialog
        open={open && !deleting}
        onOpenChange={(o) => (o ? onOpenChange(o) : !saving && close())}
      >
        <DialogContent
          title={entry ? "Edit entry" : "Add entry"}
          changed={changed}
          className={WIDE}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button variant="primary" busy={saving} onClick={() => save()}>
                {entry ? "Save entry" : "Add entry"}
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
            <Field
              id="entry-direction"
              label="Money in or out"
              error={errors.direction}
            >
              {(props) => (
                <SegmentedControl
                  {...props}
                  label="Money in or out"
                  value={f.direction}
                  onChange={(direction) => set({ direction })}
                  options={[
                    { value: "in", label: "Money in" },
                    { value: "out", label: "Money out" },
                  ]}
                />
              )}
            </Field>
            <Field id="entry-date" label="Date" error={errors.date}>
              {(props) => (
                <DateInput
                  {...props}
                  value={f.date}
                  onChange={(date) => set({ date })}
                  error={errors.date}
                />
              )}
            </Field>
            <Field id="entry-amount" label="Amount" error={errors.amount}>
              {(props) => (
                <MoneyInput
                  {...props}
                  value={f.amount}
                  onChange={(amount) => set({ amount })}
                />
              )}
            </Field>
            {f.newCategory ? (
              <Field
                id="entry-new-category"
                label="New category"
                error={errors.category}
              >
                {(props) => (
                  <div className="flex flex-col items-start gap-1">
                    <input
                      {...props}
                      value={f.category}
                      maxLength={60}
                      onChange={(e) => set({ category: e.target.value })}
                      className={fieldClass(errors.category)}
                    />
                    <button
                      type="button"
                      onClick={() => set({ newCategory: false, category: "" })}
                      className="text-link hover:underline"
                    >
                      Choose from the list
                    </button>
                  </div>
                )}
              </Field>
            ) : (
              <Field
                id="entry-category"
                label="Category"
                error={errors.category}
              >
                {(props) => (
                  <Select
                    {...props}
                    value={f.category}
                    onChange={(v) =>
                      v === NEW
                        ? set({ newCategory: true, category: "" })
                        : set({ category: v })
                    }
                    options={[
                      ...[...new Set([...categories, f.category])]
                        .filter(Boolean)
                        .map((c) => ({ value: c, label: c })),
                      { value: NEW, label: "New category…" },
                    ]}
                    error={errors.category}
                  />
                )}
              </Field>
            )}
            <Field id="entry-note" label="What it was for" error={errors.note}>
              {(props) => (
                <input
                  {...props}
                  value={f.note}
                  maxLength={200}
                  onChange={(e) => set({ note: e.target.value })}
                  placeholder="Spring formal venue deposit"
                  className={fieldClass(errors.note)}
                />
              )}
            </Field>
            {f.direction === "out" && budgets.length > 0 && (
              <Field
                id="entry-budget"
                label="Budget"
                optional
                hint="Spending against a budget counts toward it."
                error={errors.budgetId}
              >
                {(props) => (
                  <>
                    <Select
                      {...props}
                      value={f.budgetId ?? NONE}
                      onChange={(v) => set({ budgetId: v === NONE ? null : v })}
                      options={[
                        { value: NONE, label: "No budget" },
                        ...budgets.map((b) => ({ value: b.id, label: b.name })),
                      ]}
                      error={errors.budgetId}
                    />
                    {over > 0 && (
                      <p className="mt-1 flex gap-1 text-sm text-attention-fg">
                        <CircleAlert
                          aria-hidden
                          className="mt-px size-4 shrink-0"
                        />
                        This puts {budget!.name} {money(over)} over its{" "}
                        {money(budget!.cents)} budget. You can still save it.
                      </p>
                    )}
                  </>
                )}
              </Field>
            )}
            {entry && (
              <div>
                <Button
                  variant="danger-outline"
                  size="small"
                  onClick={() => setDeleting(true)}
                >
                  Delete entry…
                </Button>
              </div>
            )}
          </form>
        </DialogContent>
      </Dialog>
      {entry && (
        <Confirm
          open={open && deleting}
          onCancel={() => (deleteOnly ? close() : setDeleting(false))}
          discardBehind={changed ? close : undefined}
          title="Delete this entry?"
          button="Delete entry"
          busy={saving}
          onConfirm={() => void remove()}
        >
          {money(entry.amountCents)} {entry.direction}, {entry.category},{" "}
          {dayDate(entry.date)}. It comes off the ledger
          {entry.budgetId ? " and its budget" : ""}.
        </Confirm>
      )}
    </>
  );
}
