"use client";

import { Check, Folder } from "lucide-react";
import { RadioGroup as RadioPrimitive } from "radix-ui";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { FolderChoice } from "@/server/shared-files/folders";
import { moveItem } from "./actions";
import { FAILED, GONE, type ManagedItem } from "./file-actions";

// Moving a file or folder on Manage shared files, by "Move to…" or by
// dragging. Only where HQ lists it changes, never where it is in Drive.

/** What the top level is called where a folder's name would be. */
const TOP = "Shared files";

/** Where the item can go: not into itself or a folder inside it. */
export function placesFor(
  places: FolderChoice[],
  item: ManagedItem,
): FolderChoice[] {
  if (item.type === "file") return places;
  // Each folder comes right after the one it sits in, so one pass finds all of them.
  const inside = new Set([item.id]);
  return places.filter((p) => {
    if (p.parentId !== null && inside.has(p.parentId)) inside.add(p.id);
    return !inside.has(p.id);
  });
}

async function send(item: ManagedItem, to: string | null) {
  try {
    const result = await within15s(
      moveItem({
        ...(item.type === "file" ? { fileId: item.id } : { folderId: item.id }),
        toFolderId: to,
      }),
    );
    if (result.ok) return null;
    if (result.error === "invalid-input") {
      return result.fieldErrors.toFolderId?.[0] ?? FAILED;
    }
    // The item or the folder it was going to went since the page loaded.
    return result.error === "not-found" ? GONE[item.type] : FAILED;
  } catch {
    return FAILED;
  }
}

/** Moves it and says so, with Undo. Answers what went wrong, or null. */
export async function moveTo(
  item: ManagedItem,
  to: string | null,
  places: FolderChoice[],
): Promise<string | null> {
  const wrong = await send(item, to);
  if (wrong) return wrong;
  const name = places.find((p) => p.id === to)?.name ?? TOP;
  toast.success(`Moved ${item.name} to ${name}.`, {
    action: {
      label: "Undo",
      onClick: () =>
        void send(item, item.parentId).then((e) => e && toast.error(e)),
    },
  });
  return null;
}

export function MoveDialog({
  item,
  places,
  onDone,
  onClose,
}: {
  item: ManagedItem | null;
  places: FolderChoice[];
  onDone: () => void;
  onClose: () => void;
}) {
  // Keeps the item while the dialog fades out.
  const [shown, setShown] = useState(item);
  if (item && item !== shown) setShown(item);
  return (
    <Dialog open={item !== null} onOpenChange={(open) => !open && onClose()}>
      {shown && (
        <MoveContent
          key={shown.id}
          item={shown}
          places={places}
          onDone={onDone}
        />
      )}
    </Dialog>
  );
}

/** A radio can't hold an empty value, so the top level needs one. */
const TOP_VALUE = "top";

function MoveContent({
  item,
  places,
  onDone,
}: {
  item: ManagedItem;
  places: FolderChoice[];
  onDone: () => void;
}) {
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const choices = [
    { value: TOP_VALUE, name: TOP, here: item.parentId === null, indent: 0 },
    ...placesFor(places, item).map((p) => ({
      value: p.id,
      name: p.name,
      here: item.parentId === p.id,
      indent: p.depth + 1,
    })),
  ];

  async function move() {
    setBusy(true);
    setError(undefined);
    const wrong = await moveTo(
      item,
      chosen === TOP_VALUE ? null : chosen,
      places,
    );
    setBusy(false);
    if (wrong) setError(wrong);
    else onDone();
  }

  return (
    <DialogContent
      title={`Move ${item.name}`}
      className="md:w-[min(400px,calc(100vw-96px-48px))] lg:w-[400px]"
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={busy}>Cancel</Button>
          </DialogClose>
          <Button
            variant="primary"
            busy={busy}
            disabled={!chosen}
            onClick={move}
          >
            Move here
          </Button>
        </>
      }
    >
      <RadioPrimitive.Root
        aria-label={`Move ${item.name}`}
        value={chosen}
        onValueChange={(value) => {
          setChosen(value);
          setError(undefined);
        }}
      >
        {choices.map((c) => (
          <RadioPrimitive.Item
            key={c.value}
            value={c.value}
            disabled={c.here || busy}
            style={{ paddingLeft: 8 + 24 * c.indent }}
            className="flex h-12 w-full items-center gap-2 rounded-md pr-2 text-left hover:bg-control-hover disabled:hover:bg-transparent data-[state=checked]:bg-accent-muted lg:h-10"
          >
            <Folder aria-hidden className="size-4 shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            {c.here && (
              <span className={cn("shrink-0 text-fg-muted", TYPE.small)}>
                Here now
              </span>
            )}
            <RadioPrimitive.Indicator>
              <Check aria-hidden className="size-4 shrink-0" />
            </RadioPrimitive.Indicator>
          </RadioPrimitive.Item>
        ))}
      </RadioPrimitive.Root>
      {error && <FieldError id="move-error">{error}</FieldError>}
    </DialogContent>
  );
}
