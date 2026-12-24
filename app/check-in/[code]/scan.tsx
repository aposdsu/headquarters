"use client";

import { useEffect, useRef, useState } from "react";
import { AuthScreen } from "@/components/auth-screen";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { Button } from "@/components/ui/button";
import { sendCheckIn } from "@/lib/check-in-request";
import { distanceWords } from "@/lib/distance";
import { ScanResult, type Result } from "./results";

// After a fresh scan: asks for the member's location once, then checks them
// in, or says why not.

export function ScanForm({
  eventId,
  title,
  place,
  pass,
  online,
  photo,
  timeZone,
}: {
  eventId: string;
  title: string;
  place: string | null;
  pass: string;
  /** The event only meets on a call: there is no location to check. */
  online: boolean;
  /** Whether a photo can be sent instead of scanning. */
  photo: boolean;
  timeZone: string;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const clock = (at: Date) =>
    new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone,
    }).format(at);

  const photoHref = photo ? `/check-in/${eventId}/photo` : null;

  // Where they were, so trying again needs neither the location nor a scan.
  const sent = useRef<GeolocationCoordinates>(undefined);
  const checkIn = async (coords?: GeolocationCoordinates) => {
    sent.current = coords;
    const answer = await sendCheckIn({
      eventId,
      pass,
      latitude: coords?.latitude,
      longitude: coords?.longitude,
    });
    setBusy(false);
    // The "You're signed out" dialog says so.
    if (answer === "signed-out") return;
    if (typeof answer === "string") return setResult({ kind: answer });
    const { outcome, at, distanceMeters } = answer;
    const time = at ? clock(new Date(at)) : "";
    switch (outcome) {
      case "checked-in":
        return setResult({ kind: "checked-in", title, place, time });
      case "already":
        return setResult({ kind: "already", time });
      case "added":
        return setResult({ kind: "added" });
      case "too-far":
        return setResult({
          kind: "too-far",
          distance: distanceWords(distanceMeters ?? 0),
          place,
          photoHref,
        });
      case "not-signed-up":
        return setResult({ kind: "not-signed-up" });
      case "closed":
        return setResult({ kind: "closed", time });
      case "expired":
        return setResult({ kind: "expired" });
    }
  };

  const share = () => {
    if (busy) return;
    if (!("geolocation" in navigator)) {
      setResult({ kind: "no-location", photoHref });
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => void checkIn(coords),
      () => {
        setBusy(false);
        setResult({ kind: "no-location", photoHref });
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  };

  // With nowhere to be, a fresh scan is all it takes.
  const scanned = useRef(false);
  useEffect(() => {
    if (!online || scanned.current) return;
    scanned.current = true;
    void checkIn();
  });

  const onRetry = () => {
    if (busy) return;
    setBusy(true);
    // HQ says so if the scan has expired by now, or if the first try worked.
    void checkIn(sent.current);
  };

  if (result) {
    return (
      <ScanResult result={result} eventId={eventId} retry={{ busy, onRetry }} />
    );
  }
  // The code on screen is only good briefly, so it takes a fresh scan.
  const needsJavaScript = (
    <NeedsJavaScriptNote>
      Checking in needs JavaScript. Turn it on in your browser, then scan the
      code again.
    </NeedsJavaScriptNote>
  );
  if (online) {
    return (
      <AuthScreen heading={`Check in to ${title}`}>
        {needsJavaScript}
        <Button
          variant="primary"
          busy
          size="page"
          className="mt-4 noscript:hidden"
        >
          Checking…
        </Button>
      </AuthScreen>
    );
  }
  return (
    <AuthScreen
      heading={
        place ? `Check in to ${title} at ${place}` : `Check in to ${title}`
      }
    >
      {needsJavaScript}
      <p className="mt-4 text-center">
        HQ checks that you&apos;re at the event. It uses your location once and
        doesn&apos;t keep it.
      </p>
      <Button
        variant="primary"
        busy={busy}
        onClick={share}
        size="page"
        className="mt-4"
      >
        {busy ? "Checking…" : "Share my location"}
      </Button>
    </AuthScreen>
  );
}
