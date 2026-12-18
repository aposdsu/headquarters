"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FeeDialog, PaymentDialog, type PayableMember } from "./dialogs";
import { EntryDialog } from "./entry-dialog";

// The Money page header's primary action, naming the current tab's action:
// green on tablet and desktop, a full-width default button under the title
// on phones.

export function HeaderAction({
  kind,
  members = [],
  categories = [],
  today,
}: {
  kind: "payment" | "fee" | "entry";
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
      {kind === "entry" ? (
        <EntryDialog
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
