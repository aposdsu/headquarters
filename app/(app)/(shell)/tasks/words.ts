import { formatChapterTime } from "@/server/chapter-time";
import type { OwnTask } from "@/server/tasks";
import { taskDay } from "./state-label";

export { taskDay };

// How a task's dates and state are written: "Due Fri, Mar 19".


/** "Tue, Feb 2", the chapter's day a moment fell on. */
export function doneDay(at: Date, timeZone: string): string {
  return formatChapterTime(at, timeZone, "EEE, MMM d");
}

/** The row's metadata line, saying when. */
export function taskMeta(task: OwnTask, timeZone: string): string {
  switch (task.state) {
    case "done":
      return `Done ${doneDay(task.doneAt!, timeZone)}`;
    case "closed":
      return `Closed ${taskDay(task.closesOn)}`;
    case "overdue":
      return `Was due ${taskDay(task.dueOn)} · Closes ${taskDay(task.closesOn)}`;
    default:
      return `Due ${taskDay(task.dueOn)}`;
  }
}
