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

/** What refusing those says first, before each part. */
export const CHANGED_SINCE = "This has changed since you opened it.";
export const RELOAD_TO_SEE = `${CHANGED_SINCE} Reload the page to see it.`;

/** The parts refused because someone else changed them, each with who and to what. */
export function changedParts(
  fieldErrors: Record<string, string[]>,
): { part: EventPart; said: string }[] {
  return EVENT_PARTS.flatMap((part) => {
    const said = fieldErrors[changedKey(part)]?.[0];
    return said ? [{ part, said }] : [];
  });
}
