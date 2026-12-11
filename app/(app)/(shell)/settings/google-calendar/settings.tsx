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
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { Switch } from "@/components/ui/switch";
import type { GoogleCalendar } from "@/server/google/member-calendar";
import { cn } from "@/lib/utils";
import {
  connectGoogleCalendar,
  disconnect,
  showGoogleCalendar,
} from "./actions";

// DESIGN.md › Google Calendar settings: not connected, coming back from
// Google, the connected page and disconnecting.

const PAGE = "/settings/google-calendar";
const SMALL =
  "text-[13px] leading-[18px] md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]";
const ITEM_TITLE =
  "text-[15px] leading-5 font-semibold md:leading-[22px] lg:text-sm lg:leading-5";

type Calendars =
  | null
  | { status: "ok"; list: GoogleCalendar[] }
  | { status: "not-connected" | "failed" | "access-ended" };

export function GoogleCalendarSettings({
  connection,
  calendars,
  cameBack,
}: {
  connection: { email: string; connectedOn: string } | null;
  calendars: Calendars;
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
          That Google account is connected to another HQ account. Choose a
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
        <Connected connection={connection} calendars={calendars} />
      ) : (
        <NotConnected />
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

/** DESIGN.md › Empty state, in a box. */
function NotConnected() {
  return (
    <section className="flex flex-col items-center gap-2 rounded-md border border-border-default bg-canvas p-8 text-center">
      <Calendar aria-hidden className="size-6 text-fg-muted" />
      <h3 className="text-base leading-6 font-semibold">
        Google Calendar isn&apos;t connected
      </h3>
      <p className="max-w-[70ch] text-fg-muted">
        Connect it to see your own events next to the chapter&apos;s and add
        events you sign up for to your calendar. Officers only ever see how many
        people are free, never who or why.
      </p>
      <form action={connectGoogleCalendar} className="mt-2">
        <ConnectButton variant="primary">Connect Google Calendar</ConnectButton>
      </form>
    </section>
  );
}

function Connected({
  connection,
  calendars,
}: {
  connection: { email: string; connectedOn: string };
  calendars: Calendars;
}) {
  const router = useRouter();
  const list = calendars?.status === "ok" ? calendars.list : [];
  const [shown, setShown] = useOptimistic(
    list,
    (all, change: { id: string; shown: boolean }) =>
      all.map((c) => (c.id === change.id ? { ...c, shown: change.shown } : c)),
  );
  const [, startSaving] = useTransition();
  const [reloading, startReload] = useTransition();
  const change = (id: string, value: boolean) =>
    startSaving(async () => {
      setShown({ id, shown: value });
      const result = await showGoogleCalendar({ calendarId: id, shown: value });
      if (result.ok) toast.success("Saved.");
      else toast.error("Couldn't save. Try again.");
      router.refresh();
    });

  return (
    <>
      {calendars?.status === "access-ended" && (
        <Flash
          variant="attention"
          action={
            <form action={connectGoogleCalendar}>
              <ConnectButton size="small">Reconnect</ConnectButton>
            </form>
          }
        >
          Google Calendar stopped working. Reconnect it to see your own events.
        </Flash>
      )}

      {/* Account: a facts row. */}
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
          aria-labelledby="show-in-hq"
          className="overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          <h3
            id="show-in-hq"
            className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
          >
            Show in HQ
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
              {shown.map((c) => (
                <li
                  key={c.id}
                  className="border-b border-border-muted last:border-b-0"
                >
                  <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 px-4 py-3">
                    <span className="min-w-0 truncate">{c.name}</span>
                    <Switch
                      checked={c.shown}
                      onCheckedChange={(value) => change(c.id, value)}
                    />
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className={cn(SMALL, "mt-2 text-fg-muted")}>
          Hidden calendars don&apos;t show in HQ and don&apos;t count toward
          your free time.
        </p>
      </div>

      <DisconnectButton />
    </>
  );
}

function DisconnectButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, startDisconnect] = useTransition();
  const confirm = () =>
    startDisconnect(async () => {
      const result = await disconnect();
      if (!result.ok) {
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
        description="HQ stops reading your calendars and deletes the busy times it kept. Events HQ added to your Google Calendar stay there."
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
