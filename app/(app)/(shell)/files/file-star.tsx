"use client";

import { Star } from "lucide-react";
import { useOptimistic, useTransition } from "react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusLabel } from "@/components/ui/status-label";
import { Tooltip } from "@/components/ui/tooltip";
import { cn, within15s } from "@/lib/utils";
import type { Starred } from "@/server/shared-files/starred";
import { star, starForEveryone } from "./actions";
import { FAILED, GONE } from "./file-actions";

// Stars on shared files and folders: a member's own, which only they see, and
// the ones an officer gives for everyone.

export type StarredItem = Starred & {
  type: "file" | "folder";
  id: string;
  name: string;
};

const target = ({ type, id }: Pick<StarredItem, "type" | "id">) =>
  type === "file" ? { fileId: id } : { folderId: id };

type Saved = Awaited<ReturnType<typeof star | typeof starForEveryone>>;

/** Saves a star, and says so when it can't; answers whether it did. */
async function saved(type: StarredItem["type"], saving: Promise<Saved>) {
  // Not a form: a form open on the page still holds what was typed in it.
  const result = await within15s(saving, { read: true }).catch(() => null);
  if (result?.ok) return true;
  toast.error(result?.error === "not-found" ? GONE[type] : FAILED);
  return false;
}

export async function saveStarForEveryone(
  item: Pick<StarredItem, "type" | "id">,
  on: boolean,
) {
  if (await saved(item.type, starForEveryone({ ...target(item), on }))) {
    toast.success(on ? "Starred for everyone." : "Unstarred for everyone.");
  }
}

const everyoneWords = ({ by }: { by: string | null }) =>
  by ? `Starred for everyone by ${by}` : "Starred for everyone";

const filled = "size-4 shrink-0 fill-current text-attention-fg";

/** The star of something starred for everyone, where it can't be pressed. */
export function EveryoneStar({
  id,
  by,
  focusable = false,
  className,
}: {
  id?: string;
  by: string | null;
  /** So the keyboard can open its tooltip; not inside a link. */
  focusable?: boolean;
  className?: string;
}) {
  const words = everyoneWords({ by });
  return (
    <Tooltip label={words}>
      <span
        role="img"
        aria-label={words}
        tabIndex={focusable ? 0 : undefined}
        data-star={id}
        className={cn("inline-flex shrink-0", className)}
      >
        <Star aria-hidden className={filled} />
      </span>
    </Tooltip>
  );
}

export function ForEveryone({ className }: { className?: string }) {
  return (
    <StatusLabel className={className}>
      <span className="flex items-center gap-1">
        <Star aria-hidden className="size-3" />
        For everyone
      </span>
    </StatusLabel>
  );
}

const button = cn(
  "relative flex size-9 shrink-0 items-center justify-center rounded-md hover:bg-control-hover aria-expanded:bg-control-hover md:size-10 lg:size-8",
  // The tap area is 44px whatever its size.
  "before:absolute before:-inset-1 md:before:-inset-0.5 lg:before:hidden",
);

/**
 * The star at the end of a row or tile. It stars for the member at once; who
 * may star for everyone chooses which from a menu, and to anyone else a star
 * for everyone is only an icon.
 */
export function StarButton({
  item,
  canStarForEveryone,
  className,
}: {
  item: StarredItem;
  canStarForEveryone: boolean;
  className?: string;
}) {
  const [, start] = useTransition();
  const [mine, setMine] = useOptimistic(item.starred);
  const [everyone, setEveryone] = useOptimistic(item.starredForEveryone);

  if (everyone && !canStarForEveryone) {
    return (
      <EveryoneStar
        id={item.id}
        by={everyone.by}
        focusable
        className={cn(
          "size-9 items-center justify-center md:size-10 lg:size-8",
          className,
        )}
      />
    );
  }

  const starForMe = () =>
    start(async () => {
      setMine(!mine);
      await saved(item.type, star({ ...target(item), on: !mine }));
    });
  const starForAll = () =>
    start(async () => {
      setEveryone(everyone ? null : { by: null });
      await saveStarForEveryone(item, !everyone);
    });

  const on = mine || everyone !== null;
  const control = (
    <button
      type="button"
      aria-label={`Star ${item.name}`}
      aria-pressed={on}
      data-star={item.id}
      onClick={canStarForEveryone ? undefined : starForMe}
      className={cn(button, className)}
    >
      <Star aria-hidden className={on ? filled : "size-4 text-fg-muted"} />
    </button>
  );
  const words = everyone
    ? everyoneWords(everyone)
    : mine
      ? "Starred by you"
      : undefined;

  if (!canStarForEveryone) {
    return <Tooltip label={words}>{control}</Tooltip>;
  }
  return (
    <DropdownMenu modal={false}>
      <Tooltip label={words}>
        <DropdownMenuTrigger asChild>{control}</DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={starForMe}>
          <Star aria-hidden />
          {mine ? "Unstar for you" : "Star for you"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={starForAll}>
          <Star aria-hidden />
          {everyone ? "Unstar for everyone" : "Star for everyone"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
