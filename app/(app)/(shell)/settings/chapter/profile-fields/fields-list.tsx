"use client";

import { ArrowDown, ArrowUp, Ellipsis, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { moveField } from "../../actions";
import { DeleteFieldDialog } from "./delete-dialog";
import { LIST, rowLine, type FieldRow } from "./rows";

// Profile fields: one box, a row per field in the order profiles show them.
// The built-in fields come first and can't move; the chapter's own have a
// "…" menu to move or delete them. Each change saves on its own.

export function FieldsList({ rows }: { rows: FieldRow[] }) {
  const [deleting, setDeleting] = useState<FieldRow | null>(null);
  const [busy, setBusy] = useState(false);
  // What was just moved keeps keyboard focus once the page re-renders.
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (focus) document.getElementById(focus)?.focus();
  }, [focus, rows]);
  const own = rows.filter((r) => !r.builtIn);

  async function move(field: FieldRow, direction: "up" | "down") {
    setBusy(true);
    try {
      const result = await within15s(moveField({ id: field.id, direction }));
      if (!result.ok) throw new Error(result.error);
      setFocus(`more-${field.id}`);
      toast.success("Moved.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't move the field. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const menu = (field: FieldRow) => {
    const i = own.indexOf(field);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={busy}>
          <Button
            id={`more-${field.id}`}
            variant="invisible"
            size="icon"
            aria-label={`More for ${field.name}`}
            className="-mr-2"
          >
            <Ellipsis aria-hidden className="text-fg-muted" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          aria-labelledby={`more-${field.id}`}
          align="end"
          className="min-w-48"
        >
          {i > 0 && (
            <DropdownMenuItem onSelect={() => void move(field, "up")}>
              <ArrowUp aria-hidden />
              Move up
            </DropdownMenuItem>
          )}
          {i < own.length - 1 && (
            <DropdownMenuItem onSelect={() => void move(field, "down")}>
              <ArrowDown aria-hidden />
              Move down
            </DropdownMenuItem>
          )}
          {own.length > 1 && <DropdownMenuSeparator />}
          <DropdownMenuItem
            onSelect={() => setDeleting(field)}
            className="text-danger-fg [&_svg]:text-danger-fg"
          >
            <Trash2 aria-hidden />
            Delete field…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const add = (className?: string) => (
    <Link
      href={`${LIST}/new`}
      className={buttonClass("default", "small", className)}
    >
      <Plus aria-hidden />
      Add field
    </Link>
  );

  return (
    <div>
      <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
        Profiles show these in this order. The first {rows.length - own.length}{" "}
        are built into HQ.
      </p>
      <section
        aria-labelledby="profile-fields-box"
        className="overflow-hidden rounded-md border border-border-default"
      >
        <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
          <h3 id="profile-fields-box" className={TYPE.sectionTitle}>
            Profile fields
          </h3>
          <span className="min-w-5.5 rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
            {rows.length}
          </span>
          <div className="ml-auto hidden md:block">{add()}</div>
        </div>
        <ul>
          {rows.map((field) => (
            <li
              key={field.id}
              className="flex min-h-14 flex-wrap items-center gap-3 border-border-muted px-4 py-2 not-first:border-t"
            >
              <Link href={`${LIST}/${field.id}`} className="min-w-20 flex-1">
                <span className={cn(TYPE.itemTitle, "block")}>
                  {field.name}
                </span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {rowLine(field)}
                </span>
              </Link>
              {field.askDuringOnboarding && <StatusLabel>Required</StatusLabel>}
              {!field.builtIn && menu(field)}
            </li>
          ))}
        </ul>
      </section>
      <div className="mt-2 md:hidden">{add("h-9 w-full")}</div>

      <DeleteFieldDialog
        field={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => setFocus(null)}
      />
    </div>
  );
}
