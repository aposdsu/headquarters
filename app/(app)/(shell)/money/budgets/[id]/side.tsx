"use client";

import { Pencil } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { cn, within15s } from "@/lib/utils";
import { actionBar, actionBarButton, sideButton } from "../../../groups/parts";
import { deleteBudget } from "../../actions";
import { Confirm, FAILED } from "../../dialogs";
import { EntryDialog, type BudgetOption } from "../../entry-dialog";
import {
  BudgetDialog,
  type BudgetChoices,
  type EditedBudget,
} from "../budget-dialog";

/** "Chair, executive board and 2 more". */
export function seenBy(b: EditedBudget): string {
  const people = b.groupIds.length + b.memberIds.length;
  const parts = [
    b.holdersCanSee &&
      (b.kind === "group" ? "the chair" : `whoever holds ${b.name}`),
    b.execBoardCanSee && "the executive board",
    people > 0 && `${people} more`,
  ].filter(Boolean) as string[];
  // Placeholder copy, not yet worded by the designer.
  if (!parts.length) return "nobody else";
  return parts.length === 1
    ? parts[0]!
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** The phone's line under the title, with "Change". */
export function SeenByLine({
  budget,
  choices,
}: {
  budget: EditedBudget;
  choices: BudgetChoices;
}) {
  const [open, setOpen] = useState(false);
  return (
    <p className={cn("text-fg-muted md:hidden", TYPE.small)}>
      Seen by {seenBy(budget)} ·{" "}
      <button type="button" onClick={() => setOpen(true)} className="text-link">
        Change
      </button>
      <BudgetDialog
        open={open}
        onOpenChange={setOpen}
        choices={choices}
        termId=""
        budget={budget}
        mode="audience"
      />
    </p>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-2 py-1">
      <dt className="shrink-0 text-fg-muted">{label}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </div>
  );
}

export function BudgetSide({
  budget: b,
  spentCents,
  holderLink,
  keeps,
}: {
  budget: EditedBudget;
  spentCents: number;
  holderLink: string | null;
  /** For whoever keeps the ledger. */
  keeps: {
    choices: BudgetChoices;
    termId: string;
    categories: string[];
    today: string;
    options: BudgetOption[];
  } | null;
}) {
  const [dialog, setDialog] = useState<"spend" | "edit" | "audience" | null>(
    null,
  );
  const over = spentCents - b.cents;
  return (
    <>
      {keeps && (
        <div className={cn(actionBar, "md:max-lg:flex")}>
          <Button
            variant="primary"
            className={actionBarButton}
            onClick={() => setDialog("spend")}
          >
            Record spending
          </Button>
        </div>
      )}
      <dl
        aria-label="Budget"
        className="rounded-md border border-border-default bg-canvas px-4 py-2"
      >
        <Fact label="Budget">{money(b.cents)}</Fact>
        <Fact label="Spent">{money(spentCents)}</Fact>
        {over > 0 ? (
          <Fact label="Over by">
            <span className="font-semibold text-danger-fg">{money(over)}</span>
          </Fact>
        ) : (
          <Fact label="Left">{money(-over)}</Fact>
        )}
        <Fact label="For">
          {holderLink ? (
            <Link href={holderLink} className="text-link">
              {b.name}
            </Link>
          ) : (
            b.name
          )}
        </Fact>
        <div className="py-1 max-md:hidden">
          <dt className="text-fg-muted">Who can see this</dt>
          <dd>
            {capital(seenBy(b))}
            {keeps && (
              <>
                {" "}
                <button
                  type="button"
                  onClick={() => setDialog("audience")}
                  className="text-link"
                >
                  Change
                </button>
              </>
            )}
          </dd>
        </div>
      </dl>
      {keeps && (
        <>
          <div className="flex flex-wrap gap-2 md:flex-col md:gap-0">
            <Button className={sideButton} onClick={() => setDialog("edit")}>
              <Pencil aria-hidden />
              Edit budget
            </Button>
          </div>
          <EntryDialog
            open={dialog === "spend"}
            onOpenChange={(o) => !o && setDialog(null)}
            categories={keeps.categories}
            today={keeps.today}
            budgets={keeps.options}
            spendingOn={b.id}
          />
          <BudgetDialog
            open={dialog === "edit" || dialog === "audience"}
            onOpenChange={(o) => !o && setDialog(null)}
            choices={keeps.choices}
            termId={keeps.termId}
            budget={b}
            mode={dialog === "audience" ? "audience" : "edit"}
            key={dialog === "audience" ? "audience" : "edit"}
          />
        </>
      )}
    </>
  );
}

export function BudgetDelete({
  id,
  name,
  entries,
}: {
  id: string;
  name: string;
  entries: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(deleteBudget({ budgetId: id }));
      if (!result.ok) throw new Error(result.error);
      // Placeholder copy, not yet worded by the designer.
      toast.success("Budget deleted.");
      router.push("/money/budgets");
      return;
    } catch {
      toast.error(FAILED);
    }
    setBusy(false);
  }

  return (
    <>
      <Button
        variant="danger-outline"
        className="max-md:w-full"
        onClick={() => setOpen(true)}
      >
        Delete budget…
      </Button>
      <Confirm
        open={open}
        onCancel={() => setOpen(false)}
        title={`Delete ${name}’s budget?`}
        button="Delete budget"
        busy={busy}
        onConfirm={() => void remove()}
      >
        {entries === 0
          ? // Placeholder copy, not yet worded by the designer.
            "Nothing has been spent from it."
          : entries === 1
            ? "Its 1 entry stays in the ledger, without a budget."
            : `Its ${entries} entries stay in the ledger, without a budget.`}
      </Confirm>
    </>
  );
}
