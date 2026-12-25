"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { within15s } from "@/lib/utils";
import { actionBar, actionBarButton } from "../../groups/parts";
import { tick, untick } from "../actions";

// A task's primary action for the member it's for: green "Mark as done", or
// once done, "Mark as not done".

const CLOSED = "This task has closed, so it can't be changed.";

export function MarkDone({ id, done }: { id: string; done: boolean }) {
  const [busy, setBusy] = useState(false);

  // The action taken is the opposite of the task's current state.
  const failure = done
    ? "Couldn't mark the task not done. Try again."
    : "Couldn't mark the task done. Try again.";

  async function change() {
    setBusy(true);
    try {
      const result = await within15s((done ? untick : tick)({ id }));
      if (!result.ok) toast.error(result.error === "closed" ? CLOSED : failure);
      else if (!done) toast.success("Marked done.");
    } catch {
      toast.error(failure);
    }
    setBusy(false);
  }

  return (
    <div data-bottom-bar className={actionBar}>
      <Button
        variant={done ? "default" : "primary"}
        className={actionBarButton}
        busy={busy}
        onClick={() => void change()}
      >
        {done ? "Mark as not done" : "Mark as done"}
      </Button>
    </div>
  );
}
