import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

/**
 * What an amount was for, with what describes it on a small line under it: a
 * table's first column where it has only this and the amount.
 */
export function What({
  note,
  about,
  opens,
  className,
}: {
  note: string;
  /** "Sat, Mar 6", "Supplies". */
  about: (string | false | null)[];
  /** Its row opens the note in full, so here it ends after 4 lines. */
  opens: boolean;
  className?: string;
}) {
  return (
    <span className={cn("wrap-anywhere", className)}>
      <span className={cn("block", TYPE.itemTitle, opens && "line-clamp-4")}>
        {note}
      </span>
      <span className={cn("block text-fg-muted", TYPE.small)}>
        {about.filter(Boolean).join(" · ")}
      </span>
    </span>
  );
}
