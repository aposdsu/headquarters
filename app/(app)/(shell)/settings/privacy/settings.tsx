"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Flash } from "@/components/ui/flash";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { useOnline } from "@/components/use-online";
import { cn, saved } from "@/lib/utils";
import { recordMyVisits } from "./actions";

// Settings › You › Privacy: one box, "Recordings", with the switch that stops
// HQ recording the member's visits. It saves when it changes.

export function PrivacySettings({ records }: { records: boolean }) {
  const [on, setOn] = useState(records);
  const [saving, setSaving] = useState(false);
  const online = useOnline();

  async function change(next: boolean) {
    setOn(next);
    setSaving(true);
    if (await saved(recordMyVisits({ on: next }))) {
      toast.success("Saved.");
    } else {
      setOn(!next);
      toast.error("Couldn't save. Try again.");
    }
    setSaving(false);
  }

  return (
    <div className="flex flex-col gap-4">
      {!online && (
        <Flash variant="attention">
          You&apos;re offline. Changes won&apos;t save until you reconnect.
        </Flash>
      )}
      <section
        aria-labelledby="recordings"
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <h3
          id="recordings"
          className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
        >
          Recordings
        </h3>
        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 px-4 py-3">
          Record my visits
          <Switch
            checked={on}
            disabled={saving || !online}
            onCheckedChange={(next) => void change(next)}
          />
        </label>
        <p className={cn("px-4 pb-3 text-fg-muted", TYPE.small)}>
          {on
            ? "The app records how members use it, so bugs and confusing screens get fixed. Names, numbers and everything you type show as blank blocks, and the app never tells the recording service who you are. Recordings are kept for up to 30 days."
            : "Your visits aren't recorded. When something breaks, the app still sends an error report, without your name or anything you typed."}{" "}
          <Link href="/privacy" className="text-link underline">
            Privacy notice
          </Link>
        </p>
      </section>
    </div>
  );
}
