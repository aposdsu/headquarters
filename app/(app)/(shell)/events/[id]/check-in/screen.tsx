"use client";

import { Maximize, QrCode as QrIcon, Search, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { QrCode } from "@/components/qr-code";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { fieldClass } from "@/components/ui/field";
import { Counter } from "@/components/ui/label";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { ScreenRow } from "@/server/actions/check-in";
import { checkInPeople, openScreen, readScreen } from "./actions";

// The organiser's side of check-in. While check-in is open the screen asks
// its browser where it is (members must be near it), then shows the QR code,
// which changes every 20 seconds. Everyone checked in is listed, newest first,
// refreshed every 5 seconds. "Check someone in" works whether check-in is
// open or not.

export type Person = { id: string; name: string; initials: string };

type Screen = {
  title: string;
  state: "not-open" | "open" | "closed";
  opens: string;
  closes: string;
  /** Members check in with the QR code now. */
  scanning: boolean;
  /** The event only meets on a call: there is no location to share. */
  online: boolean;
  /** How long until the code changes. */
  msLeft: number;
  code: { path: string | null; typed: string | null } | null;
  rows: ScreenRow[];
  signedUp: number;
};

const REFRESH_MS = 5_000;
const STEP_S = 20;

type Place = "asking" | "shared" | "refused";

export function CheckInScreen({
  eventId,
  initial,
  signedUp,
  others,
}: {
  eventId: string;
  initial: Screen;
  signedUp: Person[];
  others: Person[];
}) {
  const [screen, setScreen] = useState(initial);
  // Elapsed time on this device's monotonic clock, for the countdown.
  const [receivedAt, setReceivedAt] = useState(() => performance.now());
  const [nowMs, setNowMs] = useState(receivedAt);
  const [place, setPlace] = useState<Place>("asking");
  const [full, setFull] = useState(false);
  const [adding, setAdding] = useState(false);
  const [awake, setAwake] = useState<boolean | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await within15s(readScreen({ eventId }), {
        background: true,
      });
      if (result.ok) {
        // Each member's photo link as first seen: a fresh link every
        // refresh would load the photo again.
        setScreen((before) => {
          const seen = new Map(before.rows.map((r) => [r.memberId, r]));
          return {
            ...result.data,
            rows: result.data.rows.map((r) => ({
              ...r,
              photoUrl: seen.get(r.memberId)?.photoUrl ?? r.photoUrl,
            })),
          };
        });
        // Both at once, or the countdown starts above the code's 20 seconds.
        const at = performance.now();
        setReceivedAt(at);
        setNowMs(at);
      }
    } catch {
      // A dropped request: the next refresh tries again.
    }
  }, [eventId]);

  // Where the event is: this screen's location, shared once when it opens.
  const wantsPlace = screen.scanning && !screen.online;
  useEffect(() => {
    if (!wantsPlace || place !== "asking") return;
    const share = async () => {
      try {
        const { coords } = await currentPosition();
        const result = await within15s(
          openScreen({
            eventId,
            latitude: coords.latitude,
            longitude: coords.longitude,
          }),
        );
        setPlace(result.ok ? "shared" : "refused");
        // The code comes once the place is saved.
        if (result.ok) await refresh();
      } catch {
        setPlace("refused");
      }
    };
    void share();
  }, [eventId, wantsPlace, place, refresh]);

  // The list every 5 seconds, and the code as soon as it changes.
  useEffect(() => {
    const every = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(every);
  }, [refresh]);
  // The code to show: the QR code (once the screen knows where it is, unless
  // there is nowhere to be), the typed code, or both.
  const qr =
    screen.scanning && (screen.online || place === "shared")
      ? (screen.code?.path ?? null)
      : null;
  const typed = screen.code?.typed ?? null;
  const hasCode = !!qr || !!typed;
  const msLeft = screen.msLeft - (nowMs - receivedAt);
  useEffect(() => {
    if (!screen.code) return;
    const next = setTimeout(refresh, Math.max(screen.msLeft, 0) + 50);
    return () => clearTimeout(next);
  }, [screen.code, screen.msLeft, refresh]);
  useEffect(() => {
    const tick = setInterval(() => setNowMs(performance.now()), 1_000);
    return () => clearInterval(tick);
  }, []);

  // The screen stays on while it's open, where the browser can.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const stayOn = async () => {
      try {
        lock = await navigator.wakeLock.request("screen");
        setAwake(true);
      } catch {
        // No wake lock in this browser, or it refused.
        setAwake(false);
      }
    };
    void stayOn();
    return () => void lock?.release();
  }, []);

  // This site's address, known only in the browser.
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
  const host = origin.replace(/^https?:\/\//, "");

  const rows = screen.rows;
  const checkedIn = new Set(rows.map((r) => r.memberId));
  const seconds = Math.max(1, Math.ceil(msLeft / 1000));

  const codeBox = (big: boolean) => {
    if (screen.state !== "open") {
      return (
        <Empty
          heading={
            screen.state === "closed"
              ? "Check-in has closed"
              : // Placeholder copy, not yet worded by the designer.
                "Check-in hasn't opened"
          }
          line={
            screen.state === "closed"
              ? `It closed at ${screen.closes}. You can still check people in by hand.`
              : // Placeholder copy, not yet worded by the designer.
                `It opens at ${screen.opens}. You can still check people in by hand.`
          }
        />
      );
    }
    const locating =
      screen.scanning && !qr ? (
        <Empty
          heading={
            // Placeholder copy, not yet worded by the designer.
            place !== "refused"
              ? "Finding this phone's location…"
              : "HQ couldn't get this phone's location"
          }
          line={
            // Placeholder copy, not yet worded by the designer.
            place !== "refused"
              ? "Members check in by being near this phone. Allow location when your browser asks."
              : "Members check in by being near this phone. Allow location for this site in your browser's settings, then reload this page."
          }
        />
      ) : null;
    if (!hasCode) return locating;
    // Full screen, the code is as large as the screen allows, with room under
    // it for the bar, the typed code when there is one, and Close. It never
    // gets too small to scan: a shorter screen scrolls to the rest.
    const width = !big
      ? "w-72 max-w-full md:w-80"
      : typed
        ? "w-[max(240px,min(calc(100vw-64px),calc(100vh-280px)))]"
        : "w-[max(240px,min(calc(100vw-64px),calc(100vh-160px)))]";
    // Square, and smaller where the screen has no room for it.
    const square = cn("aspect-square h-auto", width);
    return (
      <div className="flex flex-col items-center">
        {locating}
        {qr && (
          <>
            {origin ? (
              <QrCode
                value={`${origin}${qr}`}
                label="QR code"
                className={cn("p-4", square)}
              />
            ) : (
              // The server can't make the link, so it only holds the space.
              <div className={square} />
            )}
            <a href={qr} className="sr-only">
              Check-in link
            </a>
          </>
        )}
        <div className={cn("mt-3 flex flex-col items-center gap-1", width)}>
          <div className="h-1 w-full overflow-hidden rounded-full bg-progress-track">
            <div
              className="h-full rounded-full bg-accent-emphasis motion-safe:transition-[width] motion-safe:duration-1000 motion-safe:ease-linear"
              style={{
                width: `${Math.min(100, (Math.max(msLeft, 0) / (STEP_S * 1000)) * 100)}%`,
              }}
            />
          </div>
          <p className={cn("text-fg-muted tabular-nums", TYPE.small)}>
            New code in {seconds}s
          </p>
        </div>
        {typed && (
          <div className="mt-3 flex flex-col items-center gap-1 text-center">
            <p
              data-testid="typed-code"
              className={cn(
                "font-mono text-[2rem] leading-10 font-semibold tracking-[0.1em]",
                big && "md:text-5xl md:leading-14",
              )}
            >
              {typed}
            </p>
            <p
              className={cn(
                "text-fg-muted",
                big ? "max-w-[480px]" : "max-w-72",
                TYPE.small,
              )}
            >
              Share this screen in the call, or read the code out. Members type
              it at {host}/check-in.
            </p>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[386px_minmax(0,1fr)] noscript:block">
      {/* A code that can't change stops working, so none shows without
          JavaScript. */}
      <div className="flex min-w-0 flex-col gap-4 noscript:hidden">
        <div className="rounded-md border border-border-default p-6 lg:p-8">
          {codeBox(false)}
        </div>
        <div className="flex flex-wrap gap-2">
          {hasCode && (
            <Button onClick={() => setFull(true)}>
              <Maximize aria-hidden />
              Full screen
            </Button>
          )}
          <Button onClick={() => setAdding(true)}>
            <UserPlus aria-hidden />
            Check someone in
          </Button>
        </div>
        {awake === false && hasCode && (
          <p className={cn("text-fg-muted", TYPE.small)}>
            Keep this screen on while people check in.
          </p>
        )}
      </div>

      <section className="min-w-0 rounded-md border border-border-default">
        <header className="flex items-center justify-between gap-2 border-b border-border-default px-4 py-3">
          <h2 className={cn("flex items-center gap-2", TYPE.sectionTitle)}>
            Checked in <Counter>{rows.length}</Counter>
          </h2>
          <span className={cn("text-fg-muted", TYPE.small)}>
            {rows.length} of {screen.signedUp} signed up
          </span>
        </header>
        {rows.length === 0 ? (
          // Placeholder copy, not yet worded by the designer.
          <p className="p-4 text-fg-muted">Nobody has checked in yet.</p>
        ) : (
          <ul className="divide-y divide-border-default">
            {rows.map((r) => (
              <li
                key={r.memberId}
                className="flex flex-wrap items-center gap-3 px-4 py-2"
              >
                <MemberAvatar
                  initials={r.initials}
                  photoUrl={r.photoUrl}
                  size={32}
                />
                <span className="min-w-20 flex-1 truncate">{r.name}</span>
                {r.method === "photo" && (
                  <StatusLabel variant="attention">To review</StatusLabel>
                )}
                <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
                  {r.method === "hand"
                    ? "By hand"
                    : r.method === "photo"
                      ? "Sent a photo"
                      : r.time}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {full && (
        <FullScreen onClose={() => setFull(false)}>{codeBox(true)}</FullScreen>
      )}
      {adding && (
        <CheckSomeoneIn
          eventId={eventId}
          signedUp={signedUp.filter((p) => !checkedIn.has(p.id))}
          others={others.filter((p) => !checkedIn.has(p.id))}
          onClose={() => setAdding(false)}
          onDone={refresh}
        />
      )}
    </div>
  );
}

/** This browser's location, or a refusal where it has none or isn't allowed. */
function currentPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("This browser has no location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 15_000,
    });
  });
}

function Empty({ heading, line }: { heading: string; line: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-6 text-center">
      <QrIcon aria-hidden className="size-8 text-fg-muted" />
      <h2 className="font-semibold">{heading}</h2>
      <p className="text-fg-muted">{line}</p>
    </div>
  );
}

/** The code box alone, filling the screen, for a projector or a phone held up. */
function FullScreen({
  onClose,
  children,
}: {
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const leave = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal
      aria-label="Full screen"
      className="fixed inset-0 z-50 flex overflow-y-auto bg-canvas p-8"
    >
      {/* Centred by its margins, so a window too short for it can scroll to
          both ends. */}
      <div className="m-auto flex flex-col items-center gap-6">
        {children}
        <Button onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

function CheckSomeoneIn({
  eventId,
  signedUp,
  others,
  onClose,
  onDone,
}: {
  eventId: string;
  signedUp: Person[];
  others: Person[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const q = query.trim().toLowerCase();
  const matches = (p: Person) => !q || p.name.toLowerCase().includes(q);
  const listed = signedUp.filter(matches);
  // Members who didn't sign up show only for a search.
  const found = q ? others.filter(matches) : [];
  const toggle = (id: string, on: boolean) =>
    setChosen((all) => {
      const next = new Set(all);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const submit = async () => {
    if (busy || chosen.size === 0) return;
    setBusy(true);
    let ok = false;
    try {
      const result = await within15s(
        checkInPeople({ eventId, memberIds: [...chosen] }),
      );
      ok = result.ok;
    } catch {
      ok = false;
    }
    setBusy(false);
    if (!ok) {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't check them in. Try again.");
      return;
    }
    toast.success(
      chosen.size === 1
        ? "Checked in 1 person."
        : `Checked in ${chosen.size} people.`,
    );
    onDone();
    onClose();
  };

  const row = (p: Person, notSignedUp: boolean) => (
    <CheckboxRow
      key={p.id}
      checked={chosen.has(p.id)}
      onCheckedChange={(on) => toggle(p.id, on)}
      detail={notSignedUp ? "Not signed up" : undefined}
    >
      {p.name}
    </CheckboxRow>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Check someone in"
        changed={chosen.size > 0}
        footer={
          <>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              busy={busy}
              disabled={chosen.size === 0}
              onClick={submit}
            >
              {chosen.size ? `Check in ${chosen.size}` : "Check in"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <label className="relative block">
            <span className="sr-only">Find a member</span>
            <Search
              aria-hidden
              className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a member"
              className={cn(fieldClass(), "pl-9")}
            />
          </label>
          <div>
            <h3 className="font-semibold">
              Signed up, not checked in ({signedUp.length})
            </h3>
            {listed.map((p) => row(p, false))}
            {found.map((p) => row(p, true))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
