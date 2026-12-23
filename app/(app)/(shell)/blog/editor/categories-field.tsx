"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TYPE } from "@/components/ui/type";
import { CATEGORIES_MAX } from "@/lib/blog";
import { TABLET_UP, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import type { Category } from "@/server/blog/read";

/** One or two of the chapter's categories: a list under the field, a sheet on phones. */
export function CategoriesField({
  id,
  categories,
  value,
  error,
  onChange,
}: {
  id: string;
  categories: Category[];
  value: string[];
  error?: string;
  onChange: (ids: string[]) => void;
}) {
  const tabletUp = useMedia(TABLET_UP);
  const [open, setOpen] = useState(false);
  const chosen = categories
    .filter((c) => value.includes(c.id))
    .map((c) => c.name)
    .join(", ");
  const full = value.length >= CATEGORIES_MAX;

  const list = (
    <div role="group" aria-label="Choose categories">
      {categories.map((c) => {
        const on = value.includes(c.id);
        return (
          <CheckboxRow
            key={c.id}
            checked={on}
            disabled={full && !on}
            onCheckedChange={(next) =>
              onChange(
                next ? [...value, c.id] : value.filter((v) => v !== c.id),
              )
            }
          >
            {c.name}
          </CheckboxRow>
        );
      })}
      {full && (
        <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
          You can choose two.
        </p>
      )}
    </div>
  );
  return (
    <Field id={id} label="Categories" hint="Choose one or two." error={error}>
      {(props) => {
        const button = (
          <button
            {...props}
            type="button"
            aria-label={`Categories, ${chosen || "Choose categories"}`}
            onClick={tabletUp ? undefined : () => setOpen(true)}
            className={cn(
              fieldClass(error),
              "flex items-center justify-between gap-2 text-left md:w-80",
            )}
          >
            <span className={cn("truncate", !chosen && "text-fg-muted")}>
              {chosen || "Choose categories"}
            </span>
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 text-fg-muted"
            />
          </button>
        );
        return tabletUp ? (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>{button}</PopoverTrigger>
            <PopoverContent align="start" className="w-80">
              {list}
            </PopoverContent>
          </Popover>
        ) : (
          <>
            {button}
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogContent
                title="Categories"
                // Each choice applies at once, so there's nothing to discard.
                changed={false}
                footer={
                  <Button variant="primary" onClick={() => setOpen(false)}>
                    Done
                  </Button>
                }
              >
                {list}
              </DialogContent>
            </Dialog>
          </>
        );
      }}
    </Field>
  );
}
