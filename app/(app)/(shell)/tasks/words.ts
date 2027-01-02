import { formatChapterTime } from "@/server/chapter-time";
import type { OwnTask, Submission } from "@/server/tasks";
import { taskDay } from "./state-label";

/** What a task says when it closed before the change was made. */
export const CLOSED = "This task has closed, so it can't be changed.";

// How a task's dates and state are written: "Due Fri, Mar 19".
/** "Tue, Feb 2", the chapter's day a moment fell on. */
export function doneDay(at: Date, timeZone: string): string {
  return formatChapterTime(at, timeZone, "EEE, MMM d");
}

/** "by Priya Raman, Mon, Mar 15", beside a form's Approved or Sent back label. */
export function decidedLine(
  sent: Pick<Submission, "decidedBy" | "decidedByMemberId" | "decidedAt">,
  readerId: string,
  timeZone: string,
): string {
  const who =
    sent.decidedByMemberId === readerId ? "you" : (sent.decidedBy ?? null);
  return [
    who && `by ${who}`,
    sent.decidedAt && doneDay(sent.decidedAt, timeZone),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The line under a task the app adds for an event: how it ticks off, or how it did. */
function eventMeta(
  task: OwnTask,
  event: NonNullable<OwnTask["event"]>,
  timeZone: string,
): string {
  const submit = event.what === "attendance";
  if (task.doneAt) {
    const who = event.doneBy ?? "you";
    const did = submit
      ? event.doneBy
        ? "decided it"
        : "submitted attendance"
      : "closed it";
    return `Done ${doneDay(task.doneAt, timeZone)}, when ${who} ${did}`;
  }
  if (submit) return "Added by the app · Ticks off when you submit attendance";
  return event.thenApproved
    ? "Added by the app · Ticks off when it's closed. Someone else then approves it."
    : "Added by the app · Ticks off when it's closed";
}

/** The row's metadata line, saying when. */
export function taskMeta(task: OwnTask, timeZone: string): string {
  if (task.event) return eventMeta(task, task.event, timeZone);
  if (task.doneAt) return `Done ${doneDay(task.doneAt, timeZone)}`;
  if (task.state === "closed") return `Closed ${taskDay(task.closesOn)}`;
  if (task.answers?.state === "submitted") {
    return `Sent ${doneDay(task.answers.at, timeZone)}`;
  }
  if (task.answers) {
    const due = task.state === "overdue" ? "Was due" : "Due";
    return `Sent back ${doneDay(task.answers.at, timeZone)} · ${due} ${taskDay(task.dueOn)}`;
  }
  switch (task.state) {
    case "overdue":
      return `Was due ${taskDay(task.dueOn)} · Closes ${taskDay(task.closesOn)}`;
    default:
      return task.how === "dues"
        ? `Due ${taskDay(task.dueOn)} · Ticks off when your dues are paid`
        : `Due ${taskDay(task.dueOn)}`;
  }
}
