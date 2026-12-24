"use client";

import { useEffect, useRef } from "react";
import { Flash } from "@/components/ui/flash";
import { timeZoneLabel } from "@/lib/time-zones";
import type { EmailState } from "@/server/email/state";
import type { HeldUntil } from "@/server/invitations";

// When the invitations an import or an update makes go out, while they wait
// for the day HQ opens. It's always midnight in the chapter's time zone, so a
// wrong zone only stands out next to the time on the officer's own device.

type Held = NonNullable<HeldUntil>;

const dayAndTime = (at: string, timeZone?: string) => {
  const time = new Date(at);
  const day = time.toLocaleDateString("en-US", { timeZone, dateStyle: "long" });
  const clock = time.toLocaleTimeString("en-US", {
    timeZone,
    timeStyle: "short",
  });
  return `${day} at ${clock.replace(/\s/g, " ")}`;
};

/** "January 1", in the chapter's time zone. */
export const heldDay = ({ at, timeZone }: Held) =>
  new Date(at).toLocaleDateString("en-US", {
    timeZone,
    month: "long",
    day: "numeric",
  });

/** The moment in the chapter's time zone, and on this device when it differs. */
export function goOutAt({ at, timeZone }: Held, deviceZone?: string) {
  const chapter = dayAndTime(at, timeZone);
  const device = dayAndTime(at, deviceZone);
  return {
    line: `Invitations go out on ${chapter}, ${timeZoneLabel(timeZone)}.`,
    onDevice: device === chapter ? null : `That's ${device} on this device.`,
  };
}

/** After sending one person's: `sent`, or when it goes out while it waits. */
export function sentOrWaits(
  { name, heldUntil }: { name: string; heldUntil?: HeldUntil },
  email: EmailState,
  sent: string,
) {
  if (heldUntil) {
    return `Their invitation goes out on ${heldDay(heldUntil)}.`;
  }
  if (email === "works") return sent;
  return `${name}'s invitation goes out by itself, once ${
    email === "paused" ? "Gmail takes more email" : "HQ can send email again"
  }.`;
}

/** The last step's sentence; null when nobody was invited. */
export function invitationsWentOut(
  held: HeldUntil,
  deviceZone?: string,
  { count = 2, email = "works" }: { count?: number; email?: EmailState } = {},
) {
  if (count === 0) return null;
  if (!held) return SOON[email][count === 1 ? "one" : "many"];
  const { line, onDevice } = goOutAt(held, deviceZone);
  return [
    line,
    onDevice &&
      `${onDevice} If the time zone is wrong, change it before then, and the invitations move with it.`,
    email === "stopped" &&
      "HQ can't send email yet, so an admin has to fix that first.",
  ]
    .filter(Boolean)
    .join(" ");
}

const STOPPED = "HQ can't send email right now";
const PAUSED = "Gmail isn't taking more email from HQ for now";
const USUAL = "Invitations go out over the next few minutes.";
const SOON: Record<EmailState, Record<"one" | "many", string>> = {
  works: { one: USUAL, many: USUAL },
  paused: {
    one: `${PAUSED}. HQ sends the invitation by itself, within a day or so. You don't need to resend it.`,
    many: `${PAUSED}. HQ sends the invitations by itself, within a day or so. You don't need to resend any.`,
  },
  stopped: {
    one: `${STOPPED}. The invitation goes out by itself once an admin fixes it. You don't need to resend it.`,
    many: `${STOPPED}. The invitations go out by themselves once an admin fixes it. You don't need to resend any.`,
  },
};

/** What an update did about email: its invitations, and its links to a new sign-in email. */
export function updateSent(
  {
    invitations,
    linked,
    held,
    email,
  }: {
    invitations: number;
    /** The names of the people who get a link. */
    linked: string[];
    held: HeldUntil;
    email: EmailState;
  },
  deviceZone?: string,
): string {
  const [name] = linked;
  const first = name?.split(" ")[0];
  const one = linked.length === 1;
  // With invitations too, their sentence has said it.
  const wait = linked.length > 0 && invitations === 0 && email !== "works";
  return [
    invitations > 0 &&
      invitationsWentOut(held, deviceZone, { count: invitations, email }),
    wait &&
      (email === "stopped"
        ? `${STOPPED}, so ${one ? `the link to ${first} waits` : "the links wait"} until an admin fixes it.`
        : `${PAUSED}, so ${one ? `the link to ${first}` : "the links"} may take a day or so.`),
    one &&
      `${name}'s sign-in email changes once ${first} opens ${wait ? "it" : "the link"}.`,
    linked.length > 1 &&
      `${linked.length} sign-in emails change once those members open their links.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** The line above the preview's tabs, or a warning when this device disagrees. */
export function InvitationsGoOut({
  held,
  canChangeZone,
  before,
}: {
  held: Held;
  canChangeZone: boolean;
  /** What the green button does. */
  before: "import" | "update";
}) {
  const { line, onDevice } = goOutAt(held);
  if (!onDevice) return <p className="mt-3">{line}</p>;
  return (
    <Flash variant="attention" className="mt-3">
      <strong>Check the chapter&apos;s time zone.</strong> {line} {onDevice}{" "}
      {canChangeZone ? (
        // A new tab, so the chosen file isn't lost.
        <a
          href="/settings/chapter/general"
          target="_blank"
          rel="noreferrer"
          className="text-link underline"
        >
          Change the time zone
        </a>
      ) : (
        `If the time zone is wrong, ask an admin to change it before you ${before}.`
      )}
    </Flash>
  );
}

/**
 * Reads the time zone again whenever the officer comes back to this tab, while
 * the page shows when invitations go out.
 */
export function useInvitationsFrom(
  shown: boolean,
  onRead: (held: HeldUntil) => void,
) {
  const latest = useRef(onRead);
  useEffect(() => {
    latest.current = onRead;
  });
  useEffect(() => {
    if (!shown) return;
    const read = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch("/api/invitations-from", {
          signal: AbortSignal.timeout(15_000),
        });
        if (response.ok) latest.current((await response.json()) as HeldUntil);
      } catch {
        // The line stays as it was; the next return reads it again.
      }
    };
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [shown]);
}
