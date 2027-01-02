"use client";

import { Briefcase, Plus, Users, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  MemberSearch,
  PickerFooter,
  type PickableKind,
  type PickableMember,
} from "@/components/member-picker";
import { SquareAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { withUndo } from "@/components/ui/undo";
import { cn, failedText, within15s } from "@/lib/utils";
import type {
  CalendarSuggester,
  SuggesterKind,
} from "@/server/calendar-suggesters";
import { addSuggesters, removeSuggesters } from "./actions";

// A calendar's Who can suggest box, while suggesting is on: the account
// types, groups and positions that can suggest events on it. Its editors and
// people with Manage calendars change it, and it saves on its own.

const ORDER: PickableKind[] = ["account-type", "group", "position"];
const ICONS = { "account-type": Users, group: Users, position: Briefcase };

export function WhoCanSuggest({
  calendar,
  suggesters,
  choices,
  canChange,
}: {
  calendar: { id: string; name: string };
  suggesters: CalendarSuggester[];
  /** Account types, groups and positions, for Add who can suggest. */
  choices: PickableMember[];
  canChange: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const listed = new Set(suggesters.map((s) => s.id));
  const addable = choices.filter((c) => !listed.has(c.id));
  const couldnt = "Couldn't save who can suggest.";

  async function save(
    change: typeof addSuggesters,
    who: { kind: SuggesterKind; id: string }[],
  ): Promise<boolean> {
    try {
      const result = await within15s(change({ calendarId: calendar.id, who }));
      if (result.ok) return true;
      toast.error(
        result.error === "invalid-input"
          ? (result.fieldErrors.who?.[0] ?? `${couldnt} Try again.`)
          : `${couldnt} Try again.`,
      );
    } catch (error) {
      toast.error(failedText(error, couldnt));
    }
    return false;
  }

  async function add() {
    const picked = addable.filter((c) => chosen.includes(c.id));
    setSaving(true);
    const saved = await save(
      addSuggesters,
      picked.map((p) => ({ kind: p.kind as SuggesterKind, id: p.id })),
    );
    setSaving(false);
    if (!saved) return;
    toast.success(
      `${picked.length} added. They can suggest events on ${calendar.name}.`,
    );
    setAdding(false);
    setChosen([]);
  }

  async function remove(row: CalendarSuggester) {
    setSaving(true);
    const who = [{ kind: row.kind, id: row.id }];
    const saved = await save(removeSuggesters, who);
    setSaving(false);
    if (!saved) return;
    toast.success(
      "Removed.",
      withUndo(() => void save(addSuggesters, who)),
    );
  }

  const addButton = (className: string, size: "small" | "bar") => (
    <Button
      size={size}
      className={className}
      onClick={() => {
        setChosen([]);
        setAdding(true);
      }}
    >
      <Plus aria-hidden />
      Add who can suggest
    </Button>
  );

  return (
    <section
      aria-labelledby="who-can-suggest"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h3 id="who-can-suggest" className={TYPE.sectionTitle}>
          Who can suggest
        </h3>
        <span className="min-w-5.5 rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
          {suggesters.length}
        </span>
        {canChange && addButton("ml-auto max-md:hidden", "small")}
      </div>
      {suggesters.length > 0 && (
        <p className={cn("px-4 pt-3 pb-2 text-fg-muted", TYPE.small)}>
          They can suggest events on {calendar.name}. One of its editors
          approves each one before it goes on the calendar.
        </p>
      )}
      <ul>
        {suggesters.length === 0 && (
          <li className="flex min-h-14 items-center px-4 py-2 text-fg-muted lg:min-h-12">
            Nobody can suggest events on {calendar.name}. Only its editors add
            events.
          </li>
        )}
        {suggesters.map((s) => (
          <li
            key={s.id}
            className="flex min-h-14 flex-wrap items-center gap-3 border-t border-border-muted px-4 py-2 lg:min-h-12"
          >
            <SquareAvatar icon={ICONS[s.kind]} size={32} />
            <span className="min-w-20 flex-1">
              <span className={cn(TYPE.itemTitle, "block min-w-0 break-words")}>
                {s.name}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {s.line}
              </span>
              {s.includes && (
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {s.includes}
                </span>
              )}
            </span>
            {canChange && (
              <Button
                variant="invisible"
                size="icon"
                aria-label={`Remove ${s.name}`}
                disabled={saving}
                onClick={() => void remove(s)}
                className="-mr-2"
              >
                <X aria-hidden className="text-fg-muted" />
              </Button>
            )}
          </li>
        ))}
        {canChange && (
          <li className="border-t border-border-muted p-4 md:hidden">
            {addButton("w-full", "bar")}
          </li>
        )}
      </ul>

      <Dialog
        open={adding}
        onOpenChange={(open) => {
          if (saving) return;
          setAdding(open);
          if (!open) setChosen([]);
        }}
      >
        <DialogContent
          title="Add who can suggest"
          changed={chosen.length > 0}
          className="h-[90dvh] md:h-[min(560px,90dvh)] md:max-w-[480px]"
          footer={
            <PickerFooter count={chosen.length}>
              <DialogClose asChild>
                <Button disabled={saving} className="max-md:hidden">
                  Cancel
                </Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={saving}
                disabled={chosen.length === 0}
                onClick={() => void add()}
              >
                {saving ? "Adding…" : `Add ${chosen.length}`}
              </Button>
            </PickerFooter>
          }
        >
          <p className={cn("mb-2 text-fg-muted", TYPE.small)}>
            Only people who can see {calendar.name} can suggest on it. An
            account type includes the types that build on it.
          </p>
          <MemberSearch
            members={addable}
            chosen={chosen}
            order={ORDER}
            onToggle={(id) =>
              setChosen((c) =>
                c.includes(id) ? c.filter((x) => x !== id) : [...c, id],
              )
            }
            label="Add who can suggest"
            placeholder="Search account types, groups and positions"
            noMatch={(search) => `No results for "${search}".`}
            autoFocus
          />
        </DialogContent>
      </Dialog>
    </section>
  );
}
