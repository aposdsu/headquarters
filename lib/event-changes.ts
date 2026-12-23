/**
 * The parts of the event form that count as one change: parts that only make
 * sense together (a start and its end, who can see it and its calendar) are
 * one, so two people can't each change half of it.
 */
export const EVENT_PARTS = [
  "title",
  "times",
  "locations",
  "description",
  "attendCredit",
  "driverCredit",
  "organiser",
  "chairs",
  "volunteerChairs",
  "attendanceLimit",
  "signUps",
  "audience",
  "checkIn",
  "typedCode",
  "reminder",
] as const;
export type EventPart = (typeof EVENT_PARTS)[number];

/** The error key for a part someone else changed since the form opened. */
export const changedKey = (part: EventPart) => `changed.${part}`;
/** Beside it, who changed it: their name, "Someone else" or "You". */
export const changedByKey = (part: EventPart) => `by.${part}`;

export const RELOAD_TO_SEE =
  "This has changed since you opened it. Reload the page to see it.";
/** What the form says first, before each part to choose for. */
export const CHANGED_MEANWHILE =
  "This changed while you had it open, so nothing was saved.";

/** A part both people changed: what it is now, and who changed it. */
export type Clash = { part: EventPart; said: string; by: string };

export function changedParts(fieldErrors: Record<string, string[]>): Clash[] {
  return EVENT_PARTS.flatMap((part) => {
    const said = fieldErrors[changedKey(part)]?.[0];
    const by = fieldErrors[changedByKey(part)]?.[0];
    return said && by ? [{ part, said, by }] : [];
  });
}
