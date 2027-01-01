"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { cn, failedText, within15s } from "@/lib/utils";
import { askSuggestingOff, changeSuggesting } from "./actions";

// The Suggesting events box on Calendars, for people with Manage calendars:
// one switch that lets members suggest events on the calendars that choose
// them. It saves when flipped. Turning it off while suggestions wait asks
// first, since nothing is deleted but nobody can suggest new ones.

type Waiting = { id: string; title: string; line: string };

const plural = (n: number) => `${n} suggested event${n === 1 ? "" : "s"}`;

export function SuggestingEvents({ on }: { on: boolean }) {
  const [checked, setChecked] = useState(on);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState<Waiting[] | null>(null);
  const couldnt = "Couldn't save suggesting.";

  async function save(next: boolean) {
    setSaving(true);
    try {
      const result = await within15s(changeSuggesting({ on: next }));
      if (!result.ok) {
        toast.error(`${couldnt} Try again.`);
        return;
      }
      setChecked(next);
      setAsking(null);
      toast.success(
        next
          ? "Suggesting is on. Choose who can suggest on each calendar."
          : "Suggesting is off.",
      );
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  async function flip(next: boolean) {
    if (next) return save(true);
    setSaving(true);
    try {
      const result = await within15s(askSuggestingOff());
      if (!result.ok) {
        toast.error(`${couldnt} Try again.`);
        setSaving(false);
        return;
      }
      setSaving(false);
      if (result.data.waiting.length === 0) return save(false);
      setAsking(
        result.data.waiting.map((w) => ({
          id: w.id,
          title: w.title,
          line: `${w.calendar} · ${new Date(w.startsAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · Suggested by ${w.suggestedBy}`,
        })),
      );
    } catch (error) {
      setSaving(false);
      toast.error(failedText(error, couldnt));
    }
  }

  return (
    <section
      aria-labelledby="suggesting-events"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h3 id="suggesting-events" className={TYPE.sectionTitle}>
          Suggesting events
        </h3>
      </div>
      <div className="flex items-start gap-3 px-4 py-3">
        <span className="min-w-0 flex-1">
          <span id="suggesting-label" className={cn("block", TYPE.itemTitle)}>
            Members can suggest events
          </span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            Each calendar then chooses who can suggest on it, and its editors
            approve what&rsquo;s suggested. Off: only each calendar&rsquo;s
            editors add events.
          </span>
        </span>
        <Switch
          aria-labelledby="suggesting-label"
          checked={checked}
          disabled={saving}
          onCheckedChange={(next) => void flip(next)}
        />
      </div>
      <Dialog
        open={asking !== null}
        onOpenChange={(open) => !saving && !open && setAsking(null)}
      >
        <DialogContent
          title="Turn off suggesting?"
          description={`${plural(asking?.length ?? 0)} ${asking?.length === 1 ? "is" : "are"} still waiting. They stay in Approvals for their calendar's editors to approve or decline. Nobody can suggest new ones, and each calendar keeps who can suggest on it, for when it's back on.`}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={saving}
                onClick={() => void save(false)}
              >
                Turn off suggesting
              </Button>
            </>
          }
        >
          <ul className="overflow-hidden rounded-md border border-border-default">
            {asking?.map((w) => (
              <li
                key={w.id}
                className="border-t border-border-muted px-3 py-2 first:border-t-0"
              >
                <span className={cn("block", TYPE.itemTitle)}>{w.title}</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {w.line}
                </span>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </section>
  );
}
