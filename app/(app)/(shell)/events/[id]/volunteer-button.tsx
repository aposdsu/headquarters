"use client";

import { Hand } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { within15s } from "@/lib/utils";
import { volunteer } from "../actions";

/** Volunteer to chair: signs the member up and adds them as a chair. */
export function VolunteerButton({ id, title }: { id: string; title: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      busy={busy}
      className="w-full"
      onClick={async () => {
        if (busy) return;
        setBusy(true);
        try {
          const result = await within15s(volunteer({ id }));
          if (result.ok) {
            toast.success(`You're a chair for ${title}.`);
          } else if (result.error === "invalid-input") {
            toast.error(
              result.fieldErrors[""]?.[0] ?? "Couldn't save. Try again.",
            );
          } else {
            throw new Error(result.error);
          }
        } catch {
          toast.error("Couldn't save. Try again.");
        }
        setBusy(false);
      }}
    >
      <Hand aria-hidden />
      Volunteer to chair
    </Button>
  );
}
