"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FeeDialog, PaymentDialog, type PayableMember } from "./dialogs";

// The Money page header's primary action, naming the current tab's action:
// green on tablet and desktop, a full-width default button under the title
// on phones.

export function HeaderAction({
  kind,
  members,
  today,
}: {
  kind: "payment" | "fee";
  members: PayableMember[];
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const label = kind === "payment" ? "Record payment" : "Add fee";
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
      {kind === "payment" ? (
        <PaymentDialog
          open={open}
          onOpenChange={setOpen}
          members={members.filter((m) => m.owedCents > 0)}
          today={today}
        />
      ) : (
        <FeeDialog open={open} onOpenChange={setOpen} members={members} />
      )}
    </>
  );
}
