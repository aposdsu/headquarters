"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { within15s } from "@/lib/utils";
import { tryServiceNow } from "./try-now-action";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Asks a service that refused HQ whether it still does. */
export function TryNow({
  service,
}: {
  service: "client" | "sending" | "calendar" | "files" | "jobs";
}) {
  const [busy, setBusy] = useState(false);
  async function ask() {
    if (busy) return;
    setBusy(true);
    try {
      const tried = await within15s(tryServiceNow(service));
      if (!tried) throw new Error("refused");
      if (tried.works) {
        const { emails, calendarChanges } = tried;
        toast.success(
          emails > 0
            ? `Working again. HQ is sending ${plural(emails, "waiting email")} now.`
            : calendarChanges > 0
              ? `Working again. HQ is making ${plural(calendarChanges, "waiting calendar change")} now.`
              : "Working again.",
        );
      } else if (tried.why === "refused") {
        toast.error(
          `${service === "jobs" ? "Upstash" : "Google"} still refuses it.`,
        );
      } else throw new Error("no answer");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't check. Try again.");
    }
    setBusy(false);
  }
  return (
    <Button type="button" size="small" busy={busy} onClick={() => void ask()}>
      {busy ? "Trying…" : "Try now"}
    </Button>
  );
}
