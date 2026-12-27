"use client";

import {
  ArrowDown,
  ArrowUp,
  CalendarCheck,
  CalendarPlus,
  Ellipsis,
  Gauge,
  GripVertical,
  Megaphone,
  Wallet,
  Folder,
  ListChecks,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { HomeBlock, HomeBlockId } from "@/server/home-blocks";

// Customize home: one row per block, to move and to show or hide. Moving a
// block (dragging its handle, the keyboard, or "Move up" and "Move down") and
// showing or hiding one show on the page behind at once and are saved to the
// member's account.

const ICONS: Record<HomeBlockId, LucideIcon> = {
  "my-progress": Gauge,
  announcements: Megaphone,
  "my-tasks": ListChecks,
  "what-i-owe": Wallet,
  "upcoming-events": CalendarCheck,
  "events-to-sign-up": CalendarPlus,
  "shared-files": Folder,
};

/** The blocks with `id` at index `to`, or null when it's already there. */
function moved(blocks: HomeBlock[], id: HomeBlockId, to: number) {
  const from = blocks.findIndex((b) => b.id === id);
  if (from < 0 || to < 0 || to >= blocks.length || to === from) return null;
  const next = [...blocks];
  next.splice(to, 0, next.splice(from, 1)[0]!);
  return next;
}

export function CustomizeHome({
  open,
  onOpenChange,
  blocks,
  onPreview,
  onSave,
  onReset,
  failed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  blocks: HomeBlock[];
  /** Shows a change on the page without saving it yet. */
  onPreview: (next: HomeBlock[]) => void;
  /**
   * Shows a change on the page and saves it. `change` names it for the
   * message when it can't be saved: "move My tasks".
   */
  onSave: (next: HomeBlock[], change: string) => void;
  onReset: () => void;
  /** Why the last change didn't save, while the dialog is open. */
  failed?: string;
}) {
  const shown = blocks.filter((b) => b.shown).length;
  const rows = useRef(new Map<HomeBlockId, HTMLElement>());
  // The block the keyboard has picked up, and the order it was picked up in.
  const [lifted, setLifted] = useState<{
    id: HomeBlockId;
    from: HomeBlock[];
  } | null>(null);
  // The block a pointer is dragging, and where it would land.
  const [drag, setDrag] = useState<{ id: HomeBlockId; to: number } | null>(
    null,
  );
  const [said, setSaid] = useState("");

  const position = (id: HomeBlockId, list = blocks) =>
    `Position ${list.findIndex((b) => b.id === id) + 1} of ${list.length}.`;

  function press(event: KeyboardEvent, block: HomeBlock) {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (lifted?.id === block.id) {
        setLifted(null);
        onSave(blocks, `move ${block.name}`);
        setSaid(`Put down ${block.name}. ${position(block.id)}`);
      } else {
        setLifted({ id: block.id, from: blocks });
        setSaid(
          `Picked up ${block.name}. ${position(block.id)} Use the arrow keys to move it and Space to put it down.`,
        );
      }
    } else if (lifted?.id === block.id) {
      const step =
        event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      if (step) {
        event.preventDefault();
        const at = blocks.findIndex((b) => b.id === block.id);
        const next = moved(blocks, block.id, at + step);
        if (next) {
          onPreview(next);
          setSaid(`${block.name}. ${position(block.id, next)}`);
        }
      } else if (event.key === "Escape") {
        // The first Escape puts it back, not closes the dialog.
        event.preventDefault();
        event.stopPropagation();
        onPreview(lifted.from);
        setLifted(null);
        setSaid(`Put ${block.name} back.`);
      }
    }
  }

  /** Where a dragged block would land: after the other blocks above the pointer. */
  function landing(id: HomeBlockId, y: number) {
    return blocks
      .filter((b) => b.id !== id)
      .filter((b) => {
        const box = rows.current.get(b.id)?.getBoundingClientRect();
        return !!box && y > box.top + box.height / 2;
      }).length;
  }

  function drop() {
    if (!drag) return;
    const next = moved(blocks, drag.id, drag.to);
    const name = blocks.find((b) => b.id === drag.id)?.name;
    setDrag(null);
    if (next) onSave(next, `move ${name}`);
  }

  function dragging(event: PointerEvent, id: HomeBlockId) {
    if (drag?.id === id) setDrag({ id, to: landing(id, event.clientY) });
  }

  // The line that shows where the dragged block will land: on top of the
  // block it lands before, or under the last one.
  const others = drag ? blocks.filter((b) => b.id !== drag.id) : [];
  const lineAbove = drag ? others[drag.to]?.id : undefined;
  const lineBelow =
    drag && drag.to >= others.length ? others.at(-1)?.id : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Customize home"
        // Each choice applies at once, so there's nothing to discard.
        changed={false}
        footer={
          <>
            <Button
              variant="invisible"
              className="md:mr-auto"
              onClick={onReset}
            >
              Reset to the starting order
            </Button>
            <DialogClose className={buttonClass("primary")}>Done</DialogClose>
          </>
        }
      >
        {failed && (
          <Flash variant="danger" className="mb-4">
            {failed}
          </Flash>
        )}
        <ul className="overflow-hidden rounded-md border border-border-default">
          {blocks.map((block, index) => {
            const Icon = ICONS[block.id];
            const last = block.shown && shown === 1;
            const hint = `hint-${block.id}`;
            return (
              <li
                key={block.id}
                ref={(element) => {
                  if (element) rows.current.set(block.id, element);
                  else rows.current.delete(block.id);
                }}
                className={cn(
                  "relative flex min-h-12 flex-wrap items-center gap-1 border-border-muted pr-2 pl-1 not-first:border-t",
                  drag?.id === block.id && "opacity-60",
                  lineAbove === block.id &&
                    "before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-accent-emphasis",
                  lineBelow === block.id &&
                    "after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-accent-emphasis",
                )}
              >
                <button
                  type="button"
                  aria-label={`Reorder ${block.name}`}
                  aria-pressed={lifted?.id === block.id}
                  onKeyDown={(event) => press(event, block)}
                  onBlur={() => {
                    // Tabbing away puts it down where it is.
                    if (lifted?.id !== block.id) return;
                    setLifted(null);
                    onSave(blocks, `move ${block.name}`);
                  }}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setDrag({ id: block.id, to: index });
                  }}
                  onPointerMove={(event) => dragging(event, block.id)}
                  onPointerUp={drop}
                  onPointerCancel={() => setDrag(null)}
                  className={cn(
                    buttonClass("invisible", "small", "size-8 touch-none px-0"),
                    "cursor-grab active:cursor-grabbing",
                  )}
                >
                  <GripVertical aria-hidden className="text-fg-muted" />
                </button>
                <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
                <span className="min-w-20 flex-1 py-2">
                  <span className={cn("block", TYPE.body)}>{block.name}</span>
                  {last && (
                    <span
                      id={hint}
                      className={cn("block text-fg-muted", TYPE.small)}
                    >
                      Keep at least one block on your home page.
                    </span>
                  )}
                </span>
                <span
                  aria-hidden
                  className={cn("text-fg-muted max-md:hidden", TYPE.small)}
                >
                  Show
                </span>
                <Switch
                  aria-label={`Show ${block.name}`}
                  aria-describedby={last ? hint : undefined}
                  checked={block.shown}
                  disabled={last}
                  onCheckedChange={(checked) =>
                    onSave(
                      blocks.map((b) =>
                        b.id === block.id ? { ...b, shown: checked } : b,
                      ),
                      `${checked ? "show" : "hide"} ${block.name}`,
                    )
                  }
                />
                <DropdownMenu>
                  <DropdownMenuTrigger
                    aria-label={`More for ${block.name}`}
                    className={buttonClass("invisible", "small", "w-7 px-0")}
                  >
                    <Ellipsis aria-hidden className="text-fg-muted" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {index > 0 && (
                      <DropdownMenuItem
                        onSelect={() => {
                          const next = moved(blocks, block.id, index - 1);
                          if (next) onSave(next, `move ${block.name}`);
                        }}
                      >
                        <ArrowUp aria-hidden />
                        Move up
                      </DropdownMenuItem>
                    )}
                    {index < blocks.length - 1 && (
                      <DropdownMenuItem
                        onSelect={() => {
                          const next = moved(blocks, block.id, index + 1);
                          if (next) onSave(next, `move ${block.name}`);
                        }}
                      >
                        <ArrowDown aria-hidden />
                        Move down
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
        <div role="status" className="sr-only">
          {said}
        </div>
      </DialogContent>
    </Dialog>
  );
}
