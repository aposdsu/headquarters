"use client";

import { CircleAlert, CircleCheck, Clock, MapPin, WifiOff } from "lucide-react";
import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { AuthScreen } from "@/components/auth-screen";
import { Button, buttonClass } from "@/components/ui/button";

// What a member sees after scanning: each result's icon, heading and line,
// and where to go next.

export type Result =
  | { kind: "checked-in"; title: string; place: string | null; time: string }
  | { kind: "already"; time: string }
  | { kind: "added" }
  | {
      kind: "too-far";
      distance: string;
      place: string | null;
      photoHref: string | null;
    }
  | { kind: "no-location"; photoHref: string | null }
  | { kind: "sent" }
  | { kind: "expired" }
  /** Nothing came back from HQ: no signal, or 15 seconds passed. */
  | { kind: "no-answer" }
  /** HQ answered that it couldn't. */
  | { kind: "refused" }
  | { kind: "not-signed-up" }
  | { kind: "closed"; time: string }
  | { kind: "not-open"; time: string };

const success = <CircleCheck aria-hidden className="text-success-fg" />;
const attention = (icon: ReactNode) => (
  <span className="text-attention-fg">{icon}</span>
);

export function ScanResult({
  result,
  eventId,
  retry,
}: {
  result: Result;
  /** Sends the same check-in again, for one that failed. */
  retry?: { busy: boolean; onRetry: () => void };
  /** Where "Back to the event" goes; none for a code HQ couldn't read. */
  eventId: string | null;
}) {
  // The heading says how it went. Nothing else reads it out, whether it takes
  // the form's place, follows another try or is there when the page opens.
  useEffect(() => document.getElementById("page-title")?.focus(), [result]);

  const back = eventId && (
    <Link
      href={`/events/${eventId}`}
      className={buttonClass("default", "control", "mt-4 h-10 w-full lg:h-10")}
    >
      Back to the event
    </Link>
  );
  // Where a photo can't be sent, the organiser checks them in instead.
  const askOrganiser = "Ask the organiser to check you in.";
  const sendPhoto = (href: string | null) =>
    href && (
      <Link
        href={href}
        className={buttonClass(
          "primary",
          "control",
          "mt-4 h-10 w-full lg:h-10",
        )}
      >
        Send a photo instead
      </Link>
    );
  const tryAgain = retry && (
    <Button
      variant="primary"
      busy={retry.busy}
      onClick={retry.onRetry}
      className="mt-4 h-10 w-full lg:h-10"
    >
      {retry.busy ? "Trying again…" : "Try again"}
    </Button>
  );
  switch (result.kind) {
    case "checked-in":
      return (
        <AuthScreen
          icon={success}
          heading="You're checked in"
          line={`${result.place ? `${result.title} at ${result.place}` : result.title}, ${result.time}`}
        >
          {back}
        </AuthScreen>
      );
    case "already":
      return (
        <AuthScreen
          icon={success}
          heading="You're already checked in"
          line={`You checked in at ${result.time}.`}
        >
          {back}
        </AuthScreen>
      );
    case "added":
      return (
        <AuthScreen
          icon={success}
          heading="You're checked in"
          line="You weren't signed up, so HQ added you to the list."
        >
          {back}
        </AuthScreen>
      );
    case "too-far":
      return (
        <AuthScreen
          icon={attention(<MapPin aria-hidden />)}
          heading="You seem to be too far away"
          line={`HQ placed you ${result.distance} from ${result.place ?? "the event"}. ${result.photoHref ? "If you're there, send a photo instead." : askOrganiser}`}
        >
          {sendPhoto(result.photoHref)}
        </AuthScreen>
      );
    case "no-location":
      return (
        <AuthScreen
          icon={attention(<MapPin aria-hidden />)}
          heading="HQ couldn't get your location"
          line={`Allow location for this site in your browser's settings and scan again${result.photoHref ? ", or send a photo instead." : `. ${askOrganiser}`}`}
        >
          {sendPhoto(result.photoHref)}
        </AuthScreen>
      );
    case "sent":
      return (
        <AuthScreen
          icon={success}
          heading="Photo sent"
          line="The organiser reviews it when they close the event."
        >
          {back}
        </AuthScreen>
      );
    case "expired":
      return (
        <AuthScreen
          icon={attention(<Clock aria-hidden />)}
          heading="This code has expired"
          line="Scan the code on the organiser's phone again. It changes every 20 seconds."
        />
      );
    case "no-answer":
      return (
        <AuthScreen
          icon={attention(<WifiOff aria-hidden />)}
          heading="Couldn't check you in"
          line="Check your connection and try again. If it keeps failing, ask the organiser to check you in."
        >
          {tryAgain}
        </AuthScreen>
      );
    case "refused":
      return (
        <AuthScreen
          icon={<CircleAlert aria-hidden className="text-danger-fg" />}
          heading="Couldn't check you in"
          line="Try again. If it keeps failing, ask the organiser to check you in."
        >
          {tryAgain}
        </AuthScreen>
      );
    case "not-signed-up":
      return (
        <AuthScreen
          icon={<CircleAlert aria-hidden className="text-danger-fg" />}
          heading="You're not signed up for this event"
          line="Ask the organiser to add you to the list."
        >
          {back}
        </AuthScreen>
      );
    case "closed":
      return (
        <AuthScreen
          icon={<Clock aria-hidden className="text-fg-muted" />}
          heading="Check-in has closed"
          line={`It closed at ${result.time}. Ask the organiser to check you in.`}
        >
          {back}
        </AuthScreen>
      );
    case "not-open":
      return (
        <AuthScreen
          icon={<Clock aria-hidden className="text-fg-muted" />}
          heading="Check-in hasn't opened"
          line={`It opens at ${result.time}. Scan the code again then.`}
        >
          {back}
        </AuthScreen>
      );
  }
}
