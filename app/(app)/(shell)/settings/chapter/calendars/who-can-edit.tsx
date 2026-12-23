"use client";

import { Briefcase, KeyRound, Plus, Shield, Users, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  MemberSearch,
  PickerFooter,
  type PickableKind,
  type PickableMember,
} from "@/components/member-picker";
import { MemberAvatar, SquareAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { CalendarEditor, EditorKind } from "@/server/calendar-editors";
import { changeEditors } from "./actions";

// A calendar's Who can edit box: the positions, groups, roles and members who
// create, change, cancel and delete its events, and choose its editors. It
// saves on its own, apart from the calendar's form.

const ORDER: PickableKind[] = ["position", "group", "role", "member"];
const ICONS = { position: Briefcase, group: Users, role: KeyRound };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const KEY: Record<
  EditorKind,
  "positionId" | "groupId" | "roleId" | "memberId"
> = {
  position: "positionId",
  group: "groupId",
  role: "roleId",
  member: "memberId",
};

type Row = { kind: EditorKind; id: string };
const asInput = (rows: Row[]) => rows.map((r) => ({ [KEY[r.kind]]: r.id }));

export function WhoCanEdit({
  calendar,
  editors,
  choices,
  canChange,
  editsAll,
}: {
  calendar: { id: string; name: string };
  editors: CalendarEditor[];
  /** Positions, groups, roles and members, for Add editors. */
  choices: PickableMember[];
  /** They can edit the calendar, so choose its editors. */
  canChange: boolean;
  /** They have Edit all calendars, so removing a row never locks them out. */
  editsAll: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [removingSelf, setRemovingSelf] = useState<CalendarEditor | null>(null);

  const listed = new Set(editors.map((e) => e.id));
  const addable = choices.filter((c) => !listed.has(c.id));
  // Placeholder copy, not yet worded by the designer.
  const failed = "Couldn't save who can edit. Try again.";

  /** `seen` is the list the change was made to, so only the change is saved. */
  async function save(rows: Row[], seen: Row[] = editors): Promise<boolean> {
    try {
      const result = await within15s(
        changeEditors({
          calendarId: calendar.id,
          editors: asInput(rows),
          seen: asInput(seen),
        }),
      );
      if (result.ok) return true;
      toast.error(
        result.error === "invalid-input"
          ? (result.fieldErrors.editors?.[0] ?? failed)
          : failed,
      );
    } catch {
      toast.error(failed);
    }
    return false;
  }

  async function add() {
    const picked = addable.filter((c) => chosen.includes(c.id));
    setSaving(true);
    const saved = await save([
      ...editors,
      // The picker leaves a member's kind out.
      ...picked.map((p) => ({
        kind: (p.kind ?? "member") as EditorKind,
        id: p.id,
      })),
    ]);
    setSaving(false);
    if (!saved) return;
    toast.success(
      picked.length === 1
        ? `${picked[0]!.name} can edit ${calendar.name} now.`
        : `${picked.length} editors added.`,
    );
    setAdding(false);
    setChosen([]);
  }

  async function remove(row: CalendarEditor) {
    setSaving(true);
    const left = editors.filter((e) => e.id !== row.id);
    const saved = await save(left);
    setSaving(false);
    setRemovingSelf(null);
    if (!saved) return;
    toast.success("Removed.", {
      duration: 8000,
      action: {
        label: "Undo",
        onClick: () => void save(editors, left),
      },
    });
  }

  /** Removing the only row that reaches them asks first. */
  function askRemove(row: CalendarEditor) {
    const onlyWay =
      !editsAll &&
      row.reachesYou &&
      editors.filter((e) => e.reachesYou).length === 1;
    if (onlyWay) setRemovingSelf(row);
    else void remove(row);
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
      Add editors
    </Button>
  );

  return (
    <section
      aria-labelledby="who-can-edit"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h3 id="who-can-edit" className={TYPE.sectionTitle}>
          Who can edit
        </h3>
        <span className="min-w-[22px] rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
          {editors.length}
        </span>
        {canChange && addButton("ml-auto max-md:hidden", "small")}
      </div>
      <p className={cn("px-4 pt-3 pb-2 text-fg-muted", TYPE.small)}>
        Editors can create, change, cancel and delete every event on{" "}
        {calendar.name}, and share edit access with others.
      </p>
      <ul>
        {editors.length === 0 && (
          <li className="flex min-h-14 items-center border-t border-border-muted px-4 py-2 text-fg-muted lg:min-h-12">
            Nobody is listed. Only people with Edit all calendars can edit its
            events.
          </li>
        )}
        {editors.map((e) => (
          <li
            key={e.id}
            className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2 lg:min-h-12"
          >
            {e.kind === "member" ? (
              <MemberAvatar initials={e.initials ?? ""} size={32} />
            ) : (
              <SquareAvatar icon={ICONS[e.kind]} size={32} />
            )}
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className={cn(TYPE.itemTitle, "min-w-0 break-words")}>
                  {e.name}
                </span>
                {e.madeIt && <StatusLabel>Made it</StatusLabel>}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {e.line}
              </span>
            </span>
            {canChange && (
              <Button
                variant="invisible"
                size="icon"
                aria-label={`Remove ${e.name}`}
                disabled={saving}
                onClick={() => askRemove(e)}
                className="-mr-2"
              >
                <X aria-hidden className="text-fg-muted" />
              </Button>
            )}
          </li>
        ))}
        <li className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2 text-fg-muted lg:min-h-12">
          <SquareAvatar icon={Shield} size={32} />
          <span className="min-w-0 flex-1">
            <span className={cn(TYPE.itemTitle, "block")}>
              Everyone with Edit all calendars
            </span>
            <span className={cn("block", TYPE.small)}>
              They edit every calendar without being listed. The executive
              board, to start.
            </span>
          </span>
        </li>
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
          title="Add editors"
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
                {saving ? "Adding…" : `Add ${plural(chosen.length, "editor")}`}
              </Button>
            </PickerFooter>
          }
        >
          <p className={cn("mb-2 text-fg-muted", TYPE.small)}>
            Mostly positions, so edit access follows whoever holds the job each
            term.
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
            label="Add editors"
            placeholder="Search positions, groups, roles and members"
            // Placeholder copy, not yet worded by the designer.
            noMatch={(search) => `Nothing matches "${search}".`}
            autoFocus
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={removingSelf !== null}
        onOpenChange={(open) => !saving && !open && setRemovingSelf(null)}
      >
        <DialogContent
          title={`Stop editing ${calendar.name}?`}
          description="You can't change its events or who edits it anymore, unless someone adds you back."
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={saving}
                onClick={() => removingSelf && void remove(removingSelf)}
              >
                Remove me
              </Button>
            </>
          }
        />
      </Dialog>
    </section>
  );
}
