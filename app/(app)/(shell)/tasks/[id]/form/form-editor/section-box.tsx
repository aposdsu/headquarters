"use client";

import { Ellipsis, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemText,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { SectionDraft } from "../draft";
import { GoToSelect } from "./go-to-select";
import { LOOP } from "./question-problems";
import { box, boxHeader } from "./form-box-styles";

/** A section: its title, its description and what comes after it. */
export function SectionBox({
  section,
  at,
  sections,
  loop,
  change,
  remove,
}: {
  section: SectionDraft;
  at: number;
  sections: SectionDraft[];
  /** What comes after it is an earlier section. */
  loop: boolean;
  change: (edit: Partial<SectionDraft>) => void;
  remove: () => void;
}) {
  const heading = `Section ${at + 1} of ${sections.length}`;
  const error = loop ? LOOP : undefined;
  return (
    <section aria-label={heading} className={cn(box, "border-border-default")}>
      <div className={boxHeader}>
        <h2 className={cn("mr-auto", TYPE.sectionTitle)}>{heading}</h2>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="invisible"
              size="icon"
              aria-label={`More for section ${at + 1}`}
            >
              <Ellipsis aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {at === 0 ? (
              <DropdownMenuItem disabled className="items-start py-1.5">
                <Trash2 aria-hidden className="mt-0.5" />
                <DropdownMenuItemText reason="The form starts here">
                  Delete section
                </DropdownMenuItemText>
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                className="text-danger-fg [&_svg]:text-danger-fg"
                onSelect={remove}
              >
                <Trash2 aria-hidden />
                Delete section
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex flex-col gap-4 p-4">
        <Field id={`${section.key}-title`} label="Section title">
          {(props) => (
            <input
              {...props}
              value={section.title}
              maxLength={200}
              onChange={(e) => change({ title: e.target.value })}
              className={fieldClass()}
            />
          )}
        </Field>
        <Field id={`${section.key}-description`} label="Description" optional>
          {(props) => (
            <textarea
              {...props}
              value={section.description}
              maxLength={500}
              rows={3}
              onChange={(e) => change({ description: e.target.value })}
              className={cn(fieldClass(), "h-auto py-2 md:h-auto lg:h-auto")}
            />
          )}
        </Field>
        <Field
          id={`${section.key}-next`}
          label="After this section"
          error={error}
        >
          {(props) => (
            <GoToSelect
              {...props}
              value={section.next}
              at={at}
              sections={sections}
              nextLabel="Go to the next section"
              named={(n) => `Go to section ${n}`}
              onChange={(next) => change({ next })}
              className={fieldClass(error)}
            />
          )}
        </Field>
      </div>
    </section>
  );
}
