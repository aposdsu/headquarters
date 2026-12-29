"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  MemberPicker,
  PickOne,
  type PickableMember,
} from "@/components/member-picker";
import { MoneyInput } from "@/components/money-field";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { saidKeptFirst } from "@/lib/kept-first";
import { moneyText, readMoney } from "@/lib/money";
import { useOnOpen } from "@/lib/use-on-open";
import { cn, within15s, couldnt } from "@/lib/utils";
import { createBudget, setBudgetAudience, updateBudget } from "../actions";
import { refusals, WIDE } from "../dialogs";

// New budget, Edit budget and "Who can see this budget". The actions hold
// every rule; the dialog checks only what it can before sending.

/** A group or position a budget can be for, or a group or member who can see one. */
export type Holder = PickableMember & { kind: "group" | "position" };

/** What the dialogs need to know beyond the budget itself. */
export type BudgetChoices = {
  terms: { id: string; name: string }[];
  holders: Holder[];
  /** Members and groups for "People and groups". */
  people: PickableMember[];
  /** Budgets there already are, to point at a second one's first. */
  taken: {
    id: string;
    termId: string;
    groupId: string | null;
    positionId: string | null;
  }[];
};

export type EditedBudget = {
  id: string;
  name: string;
  cents: number;
  kind: "group" | "position";
  termName: string;
  holdersCanSee: boolean;
  execBoardCanSee: boolean;
  groupIds: string[];
  memberIds: string[];
};

export function BudgetDialog({
  open,
  onOpenChange,
  choices,
  termId,
  budget,
  mode = budget ? "edit" : "new",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  choices: BudgetChoices;
  /** The term a new budget starts on. */
  termId: string;
  budget?: EditedBudget;
  mode?: "new" | "edit" | "audience";
}) {
  const router = useRouter();
  const start = () => ({
    id: crypto.randomUUID(),
    holder: null as string | null,
    termId,
    amount: budget ? moneyText(budget.cents) : "",
    holdersCanSee: budget?.holdersCanSee ?? true,
    execBoardCanSee: budget?.execBoardCanSee ?? false,
    people: budget ? [...budget.groupIds, ...budget.memberIds] : [],
  });
  const [f, setF] = useState(start);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const holder = choices.holders.find((h) => h.id === f.holder);
  const kind = budget?.kind ?? holder?.kind ?? "group";
  const holderLabel =
    kind === "group"
      ? "The committee’s chair"
      : `Whoever holds ${budget?.name ?? holder?.called ?? holder?.name}`;
  const taken = choices.taken.find(
    (t) =>
      t.termId === f.termId &&
      (t.groupId === f.holder || t.positionId === f.holder),
  );
  const holderError = errors.groupId ?? errors.positionId ?? errors.holder;

  useOnOpen(open, () => setF(start()));

  function close() {
    onOpenChange(false);
    setErrors({});
  }

  function audience(budgetId: string) {
    const groupIds = new Set(
      choices.people.filter((p) => p.kind === "group").map((p) => p.id),
    );
    return {
      budgetId,
      holdersCanSee: f.holdersCanSee,
      execBoardCanSee: f.execBoardCanSee,
      people: {
        groupIds: f.people.filter((id) => groupIds.has(id)),
        memberIds: f.people.filter((id) => !groupIds.has(id)),
      },
    };
  }

  async function save() {
    if (saving) return;
    const cents = readMoney(f.amount);
    const found = {
      holder:
        mode === "new" && !holder ? "Choose a group or a position." : undefined,
      amount:
        mode !== "audience" && typeof cents === "object"
          ? cents.error
          : undefined,
    };
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    setSaving(true);
    try {
      let result;
      if (mode === "audience") {
        result = await within15s(setBudgetAudience(audience(budget!.id)));
      } else if (mode === "edit") {
        result = await within15s(
          updateBudget({
            budgetId: budget!.id,
            cents: cents as number,
          }),
        );
      } else {
        const { budgetId, ...seenBy } = audience(f.id);
        result = await within15s(
          createBudget({
            id: budgetId,
            termId: f.termId,
            ...(holder!.kind === "group"
              ? { groupId: holder!.id }
              : { positionId: holder!.id }),
            name: holder!.name,
            cents: cents as number,
            ...seenBy,
          }),
        );
      }
      if (result.ok) {
        if (
          !saidKeptFirst(result, {
            label: "View",
            onClick: () => router.push(`/money/budgets/${f.id}`),
          })
        ) {
          toast.success(mode === "new" ? "Budget created." : "Saved.");
        }
        setSaving(false);
        close();
        return;
      }
      setErrors(refusals(result));
    } catch (error) {
      toast.error(couldnt("save the budget", error));
    }
    setSaving(false);
  }

  const title =
    mode === "audience"
      ? "Who can see this budget"
      : mode === "edit"
        ? "Edit budget"
        : "New budget";

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(o) : !saving && close())}
    >
      <DialogContent
        title={title}
        className={WIDE}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button variant="primary" busy={saving} onClick={() => save()}>
              {mode === "new"
                ? "Create budget"
                : mode === "edit"
                  ? "Save budget"
                  : "Save"}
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
          {mode === "new" && (
            <>
              <Field
                id="budget-for"
                label="For"
                error={
                  holderError && (
                    <>
                      {holderError}{" "}
                      {taken && (
                        <Link
                          href={`/money/budgets/${taken.id}`}
                          onClick={close}
                          className="text-link underline"
                        >
                          Open it
                        </Link>
                      )}
                    </>
                  )
                }
              >
                {(props) => (
                  <PickOne
                    id={props.id}
                    describedBy={props["aria-describedby"]}
                    items={choices.holders}
                    value={f.holder}
                    onChange={(h) => {
                      set({ holder: h });
                      setErrors({});
                    }}
                    label="Search groups and positions"
                    title="For"
                    placeholder="Search groups and positions"
                    noMatch={(s) => `Nothing matches "${s}".`}
                    error={holderError}
                    inDialog
                  />
                )}
              </Field>
              <Field id="budget-term" label="Term">
                {(props) => (
                  <Select
                    {...props}
                    value={f.termId}
                    onChange={(t) => set({ termId: t })}
                    options={choices.terms.map((t) => ({
                      value: t.id,
                      label: t.name,
                    }))}
                  />
                )}
              </Field>
            </>
          )}
          {mode === "edit" && (
            <p className="text-fg-muted">
              {budget!.name} · {budget!.termName}
            </p>
          )}
          {mode !== "audience" && (
            <Field id="budget-amount" label="Amount" error={errors.amount}>
              {(props) => (
                <MoneyInput
                  {...props}
                  value={f.amount}
                  onChange={(amount) => set({ amount })}
                />
              )}
            </Field>
          )}
          {mode !== "edit" && (
            <fieldset className="flex flex-col gap-2">
              {mode === "new" && (
                <legend className="font-semibold">Who can see this</legend>
              )}
              <p className={cn("text-fg-muted", TYPE.small)}>
                The Treasurer and the President always see every budget.
              </p>
              <div>
                <CheckboxRow
                  checked={f.holdersCanSee}
                  onCheckedChange={(holdersCanSee) => set({ holdersCanSee })}
                  detail={
                    kind === "group"
                      ? "Whoever leads the group, and whoever holds a chair position in it."
                      : undefined
                  }
                >
                  {holderLabel}
                </CheckboxRow>
                <CheckboxRow
                  checked={f.execBoardCanSee}
                  onCheckedChange={(execBoardCanSee) =>
                    set({ execBoardCanSee })
                  }
                >
                  The executive board
                </CheckboxRow>
              </div>
              <div>
                <p className="mb-2 font-semibold">
                  People and groups{" "}
                  <span className="font-normal text-fg-muted">(Optional)</span>
                </p>
                <MemberPicker
                  members={choices.people}
                  chosen={f.people}
                  onChange={(people) => set({ people })}
                  label="People and groups"
                  title="People and groups"
                  placeholder="Search members and groups"
                />
              </div>
            </fieldset>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
