"use client";

import { Mail, Share, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CodeToCopy } from "@/components/codes";
import {
  EmailAddressesField,
  withAddresses,
} from "@/components/email-addresses-field";
import { SquareAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { Counter } from "@/components/ui/label";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { isEmailAddress } from "@/lib/guests";
import { isSignedOut } from "@/lib/signed-out";
import { cn, saved, within15s } from "@/lib/utils";
import {
  readSharing,
  share,
  stopSharing,
  turnOffAdding,
} from "./share-actions";

// A calendar's share screen, with Google Calendar's steps and wording:
// sharing it with people by email, for those with "Share calendars", and its
// public addresses, for everyone who sees a calendar the whole chapter sees.

const NOT_SHARED = "Google didn't share the calendar. Try again.";
const REFUSED = "You can't share this calendar.";

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

type Sharing = Extract<
  Awaited<ReturnType<typeof readSharing>>,
  { ok: true }
>["data"];

/** The share button, as an icon in the Filter panel or a button on the calendar's settings. */
export function ShareCalendar({
  calendar,
  canShare,
  icon = false,
}: {
  calendar: { id: string; name: string };
  /** They have "Share calendars". */
  canShare: boolean;
  icon?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState<Sharing | "loading" | "failed">(
    "loading",
  );
  const [text, setText] = useState("");
  const [addresses, setAddresses] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load() {
    setSharing("loading");
    try {
      const result = await within15s(readSharing({ calendarId: calendar.id }), {
        read: true,
      });
      setSharing(result.ok ? result.data : "failed");
    } catch {
      setSharing("failed");
    }
  }

  function change(next: boolean) {
    if (busy) return;
    setOpen(next);
    if (!next) return;
    setText("");
    setAddresses([]);
    setFailed(false);
    void load();
  }

  const setPeople = (next: (was: string[]) => string[]) =>
    setSharing((s) =>
      typeof s === "string" ? s : { ...s, people: next(s.people ?? []) },
    );

  // What's typed counts before it's on the list, so nobody has to press Add.
  const typed = isEmailAddress(text.trim())
    ? withAddresses(addresses, text)
    : addresses;
  const ready = typed.length > 0 && typed.every(isEmailAddress);

  async function send() {
    setBusy(true);
    setFailed(false);
    setAddresses(typed);
    setText("");
    const done: string[] = [];
    // One at a time, so a failure part-way keeps the rest on the list.
    for (const email of typed) {
      const result = await within15s(
        share({ calendarId: calendar.id, email }),
      ).catch(() => null);
      if (result?.ok) {
        done.push(email.toLowerCase());
        continue;
      }
      // The "You're signed out" dialog says so; the addresses stay listed.
      if (isSignedOut(result)) break;
      if (result?.error === "forbidden") toast.error(REFUSED);
      else setFailed(true);
      break;
    }
    setBusy(false);
    setPeople((was) => [...new Set([...was, ...done])].sort());
    setAddresses(typed.filter((a) => !done.includes(a.toLowerCase())));
    if (done.length === typed.length) {
      toast.success(`Shared with ${people(done.length)}.`);
    }
  }

  async function stop(email: string) {
    const result = await within15s(
      stopSharing({ calendarId: calendar.id, email }),
    ).catch(() => null);
    if (result?.ok) {
      setPeople((was) => was.filter((p) => p !== email));
      toast.success(`Stopped sharing with ${email}.`);
    } else {
      toast.error(
        result?.error === "forbidden"
          ? REFUSED
          : // Placeholder copy, not yet worded by the designer.
            "Couldn't stop sharing. Try again.",
      );
    }
  }

  return (
    <>
      {icon ? (
        <Button
          variant="invisible"
          size="icon"
          aria-label={`Share ${calendar.name} calendar`}
          onClick={() => change(true)}
          className="size-8 md:size-8 lg:size-8"
        >
          <Share aria-hidden />
        </Button>
      ) : (
        <Button onClick={() => change(true)}>
          <Share aria-hidden />
          Share
        </Button>
      )}
      <Dialog open={open} onOpenChange={change}>
        <DialogContent
          title={`Share ${calendar.name} calendar`}
          className="h-[90dvh] md:h-auto md:w-[min(640px,calc(100vw-96px-48px))] lg:w-[640px]"
          footer={
            canShare && (
              <>
                <DialogClose asChild>
                  <Button disabled={busy}>Close</Button>
                </DialogClose>
                <Button
                  variant="primary"
                  busy={busy}
                  disabled={!ready}
                  onClick={() => void send()}
                >
                  {busy ? "Sharing…" : `Share with ${people(typed.length)}`}
                </Button>
              </>
            )
          }
        >
          <div className="flex flex-col gap-6">
            {failed && <Flash variant="danger">{NOT_SHARED}</Flash>}
            {canShare && (
              <section className="flex flex-col gap-4">
                <h3 className={TYPE.sectionTitle}>
                  Share with specific people
                </h3>
                <EmailAddressesField
                  label="Email addresses"
                  hint="They can see all event details. Google emails them a link."
                  text={text}
                  onText={setText}
                  addresses={addresses}
                  onAddresses={setAddresses}
                  disabled={busy}
                />
                {typeof sharing !== "string" && !!sharing.people?.length && (
                  <SharedWith
                    people={sharing.people}
                    onStop={stop}
                    disabled={busy}
                  />
                )}
              </section>
            )}
            {sharing === "loading" ? (
              <div aria-busy>
                <SkeletonRows />
              </div>
            ) : sharing === "failed" ? (
              <Flash
                variant="danger"
                action={
                  <Button size="small" onClick={() => void load()}>
                    Try again
                  </Button>
                }
              >
                {/* Placeholder copy, not yet worded by the designer. */}
                Couldn&apos;t load who this calendar is shared with.
              </Flash>
            ) : sharing.public ? (
              <Subscribe
                sharing={sharing}
                onAddingOff={() => setSharing({ ...sharing, adding: false })}
              />
            ) : (
              <p className={cn("text-fg-muted", TYPE.small)}>
                {calendar.name} is private in Google, so it has no public
                address. Only the people you add here can see it there.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SharedWith({
  people,
  onStop,
  disabled,
}: {
  people: string[];
  onStop: (email: string) => Promise<void>;
  disabled: boolean;
}) {
  const [stopping, setStopping] = useState<string | null>(null);
  return (
    <section
      aria-label="Shared with"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h4 className={TYPE.sectionTitle}>Shared with</h4>
        <Counter>{people.length}</Counter>
      </div>
      <ul>
        {people.map((email) => (
          <li
            key={email}
            className="flex min-h-14 flex-wrap items-center gap-3 border-border-muted px-4 py-2 not-first:border-t lg:min-h-12"
          >
            <SquareAvatar icon={Mail} size={32} />
            <span className="min-w-20 flex-1">
              <span className={cn(TYPE.itemTitle, "block truncate")}>
                {email}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                Can see all event details
              </span>
            </span>
            <Button
              variant="invisible"
              size="icon"
              aria-label={`Stop sharing with ${email}`}
              disabled={disabled || stopping !== null}
              onClick={async () => {
                setStopping(email);
                await onStop(email);
                setStopping(null);
              }}
              className="-mr-2"
            >
              <X aria-hidden className="text-fg-muted" />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Subscribe({
  sharing,
  onAddingOff,
}: {
  sharing: Sharing;
  onAddingOff: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const { addresses } = sharing;

  async function turnOff() {
    setSaving(true);
    const ok = await saved(turnOffAdding());
    setSaving(false);
    if (!ok) {
      toast.error("Couldn't save. Try again.");
      return;
    }
    toast.success("Saved. HQ no longer adds the events you sign up for.");
    onAddingOff();
  }

  return (
    <section className="flex flex-col gap-4">
      <h3 className={TYPE.sectionTitle}>Subscribe</h3>
      {!addresses ? (
        <p className={cn("text-fg-muted", TYPE.small)}>
          {sharing.opening
            ? "HQ is still opening this calendar in Google. Its links show here when it's ready."
            : // Placeholder copy, not yet worded by the designer.
              "HQ is still making this calendar in Google. Its addresses show here once it's there."}
        </p>
      ) : (
        <>
          {sharing.adding && (
            <Flash
              variant="attention"
              action={
                <Button
                  size="small"
                  busy={saving}
                  onClick={() => void turnOff()}
                >
                  Turn off adding
                </Button>
              }
            >
              You already add events you sign up for to Google Calendar.
              Subscribing as well shows them twice.
            </Flash>
          )}
          <Address
            label="Public URL to this calendar"
            address={addresses.publicUrl}
          />
          <Address
            label="Public address in iCal format"
            address={addresses.icalUrl}
          />
          <p className={cn("text-fg-muted", TYPE.small)}>
            In Google Calendar, choose Other calendars, then From URL, and paste
            the iCal address. In Apple Calendar, choose File, then New Calendar
            Subscription.
          </p>
          {/* Side by side while both labels fit, one under the other on a narrow phone. */}
          <div className="flex flex-wrap gap-2 md:hidden">
            <a
              href={addresses.addUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonClass("default", "control", "flex-1 px-1")}
            >
              Add to Google Calendar
            </a>
            <a
              href={addresses.icalUrl.replace(/^https:/, "webcal:")}
              className={buttonClass("default", "control", "flex-1 px-1")}
            >
              Add to Apple Calendar
            </a>
          </div>
        </>
      )}
    </section>
  );
}

function Address({ label, address }: { label: string; address: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="font-semibold">{label}</p>
      <CodeToCopy code={address} label={`Copy ${label}`} />
    </div>
  );
}
