"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FeeDialog, PaymentDialog, type PayableMember } from "./dialogs";
import { BudgetDialog, type BudgetChoices } from "./budgets/budget-dialog";
import { EntryDialog, type BudgetOption } from "./entry-dialog";

// The Money page header's primary action, naming the current tab's action:
// green on tablet and desktop, a full-width default button under the title
// on phones.

export function HeaderAction({
  kind,
  members = [],
  categories = [],
  budgets,
  choices,
  termId = "",
  today,
}: {
  kind: "payment" | "fee" | "entry" | "budget";
  /** This term's budgets, for Add entry. */
  budgets?: BudgetOption[];
  /** What New budget offers, and the term it starts on. */
  choices?: BudgetChoices;
  termId?: string;
  members?: PayableMember[];
  /** The ledger's categories, for Add entry. */
  categories?: string[];
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const label =
    kind === "payment"
      ? "Record payment"
      : kind === "fee"
        ? "Add fee"
        : kind === "budget"
          ? "New budget"
          : "Add entry";
  return (
    <>
      <Button className="md:hidden" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Button
        variant="primary"
        className="max-md:hidden"
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      {kind === "budget" ? (
        <BudgetDialog
          open={open}
          onOpenChange={setOpen}
          choices={choices!}
          termId={termId}
        />
      ) : kind === "entry" ? (
        <EntryDialog
          budgets={budgets}
          open={open}
          onOpenChange={setOpen}
          categories={categories}
          today={today}
        />
      ) : kind === "payment" ? (
        <PaymentDialog
          open={open}
          onOpenChange={setOpen}
          members={members.filter((m) => m.charges.length > 0)}
          today={today}
        />
      ) : (
        <FeeDialog open={open} onOpenChange={setOpen} members={members} />
      )}
    </>
  );
}
