"use client";

import { Calendar } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";
import { Button, wrapsLabel } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { GoogleCalendar } from "@/server/google/member-calendar";
import type { AddingSettings } from "@/server/google/member-copies";
import { cn, saved } from "@/lib/utils";
import {
  addAll,
  connectGoogleCalendar,
  disconnect,
  setAdding,
  countGoogleCalendarAsBusy,
} from "./actions";

// Google Calendar settings: not connected, coming back from
// Google, the connected page and disconnecting.

const PAGE = "/settings/google-calendar";
const SMALL =
  "text-[0.8125rem] leading-4.5 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5";
const ITEM_TITLE =
  "text-[0.9375rem] leading-5 font-semibold md:leading-5.5 lg:text-sm lg:leading-5";

type Offer = { count: number; calendarName: string } | null;

type Calendars =
  | null
  | { status: "ok"; list: GoogleCalendar[] }
  | { status: "not-connected" | "failed" | "access-ended" };

export function GoogleCalendarSettings({
  connection,
  calendars,
  addsEvents,
  adding,
  addable,
  offer,
  cameBack,
}: {
  connection: { email: string; connectedOn: string } | null;
  calendars: Calendars;
  /** Whether the app adds events to members' calendars at all. While it
   * doesn't, nothing here may say it does. */
  addsEvents: boolean;
  /** Null while it doesn't: no "Events you sign up for" box. */
  adding: AddingSettings | null;
  /** The Google calendars the member owns, which copies can go to. */
  addable: { id: string; name: string }[];
  offer: Offer;
  cameBack: "connected" | "cancelled" | "taken" | "failed" | null;
}) {
  const router = useRouter();
  // "Connected." once, then the address loses its ?connected=1.
  const toasted = useRef(false);
  useEffect(() => {
    if (cameBack !== "connected" || toasted.current) return;
    toasted.current = true;
    toast.success("Connected.");
    router.replace(PAGE);
  }, [cameBack, router]);

  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      {cameBack === "cancelled" && (
        <Flash variant="attention">
          Google Calendar wasn&apos;t connected. Connect it when you&apos;re
          ready.
        </Flash>
      )}
      {cameBack === "taken" && (
        <Flash variant="danger">
          That Google account is connected to another account. Choose a
          different one.
        </Flash>
      )}
      {cameBack === "failed" && (
        <Flash
          variant="danger"
          action={
            <form action={connectGoogleCalendar}>
              <ConnectButton variant="default" size="small">
                Try again
              </ConnectButton>
            </form>
          }
        >
          Couldn&apos;t connect to Google. Try again.
        </Flash>
      )}
      {connection ? (
        <Connected
          connection={connection}
          calendars={calendars}
          addsEvents={addsEvents}
          adding={adding}
          addable={addable}
          offer={offer}
        />
      ) : (
        <NotConnected addsEvents={addsEvents} />
      )}
    </div>
  );
}

function ConnectButton({
  children,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" busy={pending} {...props}>
      {pending ? "Connecting…" : children}
    </Button>
  );
}

/** Empty state inside a box: icon, title, one sentence and one button. */
function NotConnected({ addsEvents }: { addsEvents: boolean }) {
  return (
    <section className="flex flex-col items-center gap-2 rounded-md border border-border-default bg-canvas p-8 text-center">
      <Calendar aria-hidden className="size-6 text-fg-muted" />
      <h3 className="text-base leading-6 font-semibold">
        Google Calendar isn&apos;t connected
      </h3>
      <p className="max-w-[70ch] text-fg-muted">
        Connect it to see your own events next to the chapter&apos;s
        {addsEvents && " and add events you sign up for to your calendar"}.
        Officers only ever see how many people are free, never who or why.
      </p>
      <form action={connectGoogleCalendar} className="mt-2">
        <ConnectButton variant="primary" className={wrapsLabel}>
          Connect Google Calendar
        </ConnectButton>
      </form>
    </section>
  );
}

function Connected({
  connection,
  calendars,
  addsEvents,
  adding,
  addable,
  offer,
}: {
  connection: { email: string; connectedOn: string };
  calendars: Calendars;
  addsEvents: boolean;
  adding: AddingSettings | null;
  addable: { id: string; name: string }[];
  offer: Offer;
}) {
  const router = useRouter();
  const list = calendars?.status === "ok" ? calendars.list : [];
  const [counted, setCounted] = useOptimistic(
    list,
    (all, change: { id: string; busy: boolean }) =>
      all.map((c) =>
        c.id === change.id ? { ...c, countsAsBusy: change.busy } : c,
      ),
  );
  const [, startSaving] = useTransition();
  const [reloading, startReload] = useTransition();
  const change = (id: string, value: boolean) =>
    startSaving(async () => {
      setCounted({ id, busy: value });
      if (
        await saved(countGoogleCalendarAsBusy({ calendarId: id, busy: value }))
      )
        toast.success("Saved.");
      else toast.error("Couldn't save. Try again.");
      router.refresh();
    });

  return (
    <>
      {(calendars?.status === "access-ended" || adding?.stopped) && (
        <Flash
          variant="attention"
          action={
            <form action={connectGoogleCalendar}>
              <ConnectButton size="small">Reconnect</ConnectButton>
            </form>
          }
        >
          Reconnect Google Calendar to see your own events.
        </Flash>
      )}

      <section className="flex items-start gap-3 rounded-md border border-border-default bg-canvas px-4 py-3">
        <Calendar
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-fg-muted"
        />
        <span className="min-w-0">
          <span className={cn(ITEM_TITLE, "block truncate")}>
            {connection.email}
          </span>
          <span className={cn(SMALL, "block text-fg-muted")}>
            Connected {connection.connectedOn}
          </span>
        </span>
      </section>

      <div>
        <section
          aria-labelledby="count-as-busy"
          className="overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          <h3
            id="count-as-busy"
            className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
          >
            Count as busy
          </h3>
          {calendars?.status === "failed" ? (
            <Flash
              variant="danger"
              className="m-4"
              action={
                <Button
                  size="small"
                  busy={reloading}
                  onClick={() => startReload(() => router.refresh())}
                >
                  Try again
                </Button>
              }
            >
              Couldn&apos;t load your Google calendars.
            </Flash>
          ) : (
            <ul>
              {counted.map((c) => (
                <li
                  key={c.id}
                  className="border-b border-border-muted last:border-b-0"
                >
                  <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 px-4 py-3">
                    <span className="min-w-0 truncate">{c.name}</span>
                    <Switch
                      checked={c.countsAsBusy}
                      onCheckedChange={(value) => change(c.id, value)}
                    />
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className={cn(SMALL, "mt-2 text-fg-muted")}>
          A calendar you don&apos;t count still shows on Events, but it
          won&apos;t mark clashes or change Fits your free time.
        </p>
      </div>

      {adding && (
        <SignedUpEvents
          adding={adding}
          calendars={addable}
          mainId={connection.email}
          offer={offer}
        />
      )}

      <DisconnectButton addsEvents={addsEvents} />
    </>
  );
}

const events = (n: number) => `${n} ${n === 1 ? "event" : "events"}`;

/**
 * The "Events you sign up for" box: adding on or off, which calendar, and
 * the catch-up offer for this term's events that aren't there yet.
 */
function SignedUpEvents({
  adding,
  calendars,
  mainId,
  offer,
}: {
  adding: AddingSettings;
  mainId: string;
  calendars: { id: string; name: string }[];
  offer: Offer;
}) {
  const router = useRouter();
  const [on, setOn] = useOptimistic(adding.on);
  // A member's main calendar's id is their Google address.
  const main = calendars.find((c) => c.id === mainId) ?? calendars[0];
  const [chosen, setChosen] = useOptimistic(
    adding.calendarId ?? main?.id ?? "",
  );
  const [, startSaving] = useTransition();
  const [addingAll, startAdding] = useTransition();
  const [offerGone, setOfferGone] = useState(false);
  const save = (change: { on: boolean; calendarId?: string }) =>
    startSaving(async () => {
      setOn(change.on);
      if (change.calendarId) setChosen(change.calendarId);
      if (await saved(setAdding(change))) toast.success("Saved.");
      else toast.error("Couldn't save. Try again.");
      router.refresh();
    });
  const addEvents = () =>
    startAdding(async () => {
      const answer = await addAll();
      if (!answer.ok) {
        toast.error("Couldn't add your events. Try again.");
        return;
      }
      setOfferGone(true);
      toast.success(`Added ${events(answer.data.added)}.`);
      router.refresh();
    });

  return (
    <>
      {offer && on && !offerGone && (
        <Flash
          variant="info"
          action={
            // The name comes from Google and is often an email address, so a
            // long one is cut short instead of running past the flash.
            <Button
              size="small"
              busy={addingAll}
              onClick={addEvents}
              className="min-w-0 shrink"
            >
              <span className="truncate">
                {addingAll
                  ? "Adding…"
                  : `Add ${events(offer.count)} to ${offer.calendarName}`}
              </span>
            </Button>
          }
        >
          You&apos;re signed up for {events(offer.count)} this term that{" "}
          {offer.count === 1 ? "isn't" : "aren't"} in your Google Calendar.
        </Flash>
      )}
      <div>
        <section
          aria-labelledby="signed-up-events"
          className="overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          <h3
            id="signed-up-events"
            className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
          >
            Events you sign up for
          </h3>
          {adding.allowed ? (
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 border-b border-border-muted px-4 py-3 last:border-b-0">
              <span className="min-w-0">
                Add events I sign up for to Google Calendar
              </span>
              <Switch
                checked={on}
                onCheckedChange={(value) => save({ on: value })}
              />
            </label>
          ) : (
            // Connected before the app added events, or adding unticked on
            // Google's screen: Google is asked again for just that.
            <div className="flex flex-col items-start gap-3 px-4 py-3">
              <p>
                The app can&apos;t add events to your Google Calendar yet.
                Choose Allow adding events, then allow it on Google&apos;s
                screen.
              </p>
              <form action={connectGoogleCalendar}>
                <ConnectButton size="small">Allow adding events</ConnectButton>
              </form>
            </div>
          )}
          {on && calendars.length > 0 && (
            <div className="flex flex-col gap-1 px-4 py-3">
              <label htmlFor="add-them-to" className="font-semibold">
                Add them to
              </label>
              <Select
                id="add-them-to"
                value={chosen}
                onChange={(calendarId) => save({ on: true, calendarId })}
                options={calendars.map((c) => ({ value: c.id, label: c.name }))}
              />
            </div>
          )}
        </section>
        <p className={cn(SMALL, "mt-2 text-fg-muted")}>
          Cancelling in the app takes the event off again.
        </p>
      </div>
    </>
  );
}

function DisconnectButton({ addsEvents }: { addsEvents: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, startDisconnect] = useTransition();
  const confirm = () =>
    startDisconnect(async () => {
      if (!(await saved(disconnect()))) {
        toast.error("Couldn't disconnect. Try again.");
        return;
      }
      setOpen(false);
      toast.success("Disconnected.");
      router.refresh();
    });
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <Button
        variant="danger-outline"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        Disconnect Google Calendar…
      </Button>
      <DialogContent
        title="Disconnect Google Calendar?"
        description={`The app stops reading your calendars and deletes the busy times it kept.${addsEvents ? " Events it added to your Google Calendar stay there." : ""}`}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy} autoFocus>
                Cancel
              </Button>
            </DialogClose>
            <Button variant="danger" busy={busy} onClick={confirm}>
              {busy ? "Disconnecting…" : "Disconnect"}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
