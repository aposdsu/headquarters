"use client";

import { ChevronRight } from "lucide-react";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { KIND_LABELS } from "@/server/task-form-model";
import type { QuestionDraft } from "../draft";
import { Problems, UNTITLED } from "./question-problems";
import { box } from "./form-box-styles";

/** A closed question: one row to open it. */
export function ClosedQuestion({
  q,
  number,
  problems,
  onOpen,
}: {
  q: QuestionDraft;
  number: number;
  problems: Problems;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        box,
        "flex min-h-14 w-full flex-wrap items-center gap-2 px-4 py-3 text-left hover:bg-control-hover",
        problems.label || problems.options || problems.loop
          ? "border-danger-fg"
          : "border-border-default",
      )}
    >
      <span className="min-w-20 flex-1">
        <span className={cn("block truncate", TYPE.itemTitle)}>
          {number}. {q.label.trim() || UNTITLED}
        </span>
        <span className={cn("block text-fg-muted", TYPE.small)}>
          {KIND_LABELS[q.kind]}
        </span>
      </span>
      {q.required && <StatusLabel>Required</StatusLabel>}
      <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
    </button>
  );
}
