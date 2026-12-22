import { format, parseISO } from "date-fns";
import type { HeldUntil } from "@/server/invitations";

// Placeholder copy, not yet worded by the designer.

/**
 * When an import's invitations go out, for its last step: soon, or on the day
 * HQ opens ("2027-01-01").
 */
export const invitationsGoOut = (on: string | null) =>
  on
    ? `Invitations go out on ${format(parseISO(on), "MMMM d")}.`
    : "Invitations go out over the next few minutes.";

const at = (time: Date, timeZone: string | undefined) => {
  const day = time.toLocaleDateString("en-US", { timeZone, dateStyle: "long" });
  const clock = time.toLocaleTimeString("en-US", {
    timeZone,
    timeStyle: "short",
  });
  return `${day} at ${clock.replace(/\s/g, " ")}`;
};

const zoneName = (time: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "long" })
    .formatToParts(time)
    .find((part) => part.type === "timeZoneName")!.value;

/**
 * The exact moment, before anyone imports. It's always midnight in the
 * chapter's time zone, so a wrong zone only stands out next to the time on the
 * officer's own device.
 */
export function invitationsGoOutAt(
  held: NonNullable<HeldUntil>,
  deviceZone?: string,
) {
  const time = new Date(held.at);
  const chapter = at(time, held.timeZone);
  const device = at(time, deviceZone);
  const line = `Invitations go out on ${chapter}, ${zoneName(time, held.timeZone)}.`;
  return device === chapter ? line : `${line} That's ${device} on this device.`;
}
