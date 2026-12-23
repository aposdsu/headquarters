import { Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { ToDo } from "@/server/term-to-do";
import { Box } from "../../../../../groups/parts";

/** What a term still needs, each with where it stands, opening where it's done. */
export function ToDoBox({ title, rows }: { title: string; rows: ToDo[] }) {
  if (!rows.length) return null;
  return (
    <Box title={title}>
      {rows.map((row) => (
        <li key={row.title} className="border-border-muted not-first:border-t">
          <Link
            href={row.href}
            prefetch={false}
            className="flex min-h-11 items-center gap-3 py-3 pr-3 pl-4 focus-inside hover:bg-control-hover"
          >
            <span className="min-w-0 flex-1">
              <span className={cn("block", TYPE.itemTitle)}>{row.title}</span>{" "}
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {row.left ?? "Done"}
              </span>
            </span>
            {row.left === null && (
              <Check aria-hidden className="size-4 shrink-0 text-success-fg" />
            )}
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-fg-muted"
            />
          </Link>
        </li>
      ))}
    </Box>
  );
}
