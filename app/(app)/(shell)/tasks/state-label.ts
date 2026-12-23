import { format, parseISO } from "date-fns";
import type { TaskState } from "@/server/tasks";

/** The one status label a task shows, or null for one not yet due soon. */
export const STATE_LABEL: Record<
  TaskState,
  { variant: "attention" | "danger" | "done"; text: string } | null
> = {
  open: null,
  "due-soon": { variant: "attention", text: "Due soon" },
  overdue: { variant: "danger", text: "Overdue" },
  done: { variant: "done", text: "Done" },
  closed: { variant: "done", text: "Closed" },
};

/** Where a form's answers stand, in place of how late the task is. */
export const ANSWERS_LABEL = {
  submitted: { variant: "attention", text: "Waiting for approval" },
  approved: { variant: "success", text: "Approved" },
  "sent-back": { variant: "danger", text: "Sent back" },
} as const;

/** "Fri, Mar 19", for a "yyyy-mm-dd" day. */
export function taskDay(day: string): string {
  return format(parseISO(day), "EEE, MMM d");
}
