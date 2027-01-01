"use client";

import {
  Award,
  CalendarOff,
  CalendarX,
  Ellipsis,
  FileText,
  Paperclip,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button, INVISIBLE_ON_DESKTOP } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { RadioGroup } from "@/components/ui/radio-group";
import { TYPE } from "@/components/ui/type";
import { cancelledBeforeWords } from "@/lib/cancelled-before";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, within15s } from "@/lib/utils";
import { AddGuestsDialog } from "./[id]/add-guests-dialog";
import { LinkMinutesDialog, type MinutesLinking } from "./[id]/minutes";
import { cancel, describeCancel, describeDelete, remove } from "./actions";

// Cancelling and deleting an event: each asks first what it changes, and a
// date of a series asks which dates.

type Scope = "this" | "following" | "all";
type Mode = "cancel" | "delete";

type CancelInfo = {
  events: number;
  people: { id: string; name: string; initials: string }[];
  /** Which credit goes, when an event that has started gave some. */
  creditTaken: string | null;
  /** How many of the dates it reaches have participants. */
  datesWithParticipants: number;
};
type DeleteInfo = {
  /** Why these dates can't be deleted; null when they can. */
  refusal: string | null;
  events: number;
  members: number;
  files: number;
  /** The Google calendars holding a copy of the events. */
  googleCalendars: string[];
  /** The credit closing gave, which deleting takes back. */
  credit?: { members: number; words: string };
};

export type LifecycleEvent = {
  id: string;
  /** The date as "Thu, Mar 5", for the series choices. */
  day: string;
  /** The event belongs to a series, so the dialogs ask which dates. */
  inSeries: boolean;
  cancelled: boolean;
  /** It hasn't started, or the chapter lets an event be cancelled once it has. */
  cancellable: boolean;
  /** No participants, or it's cancelled: with participants, only cancelling is offered. */
  deletable: boolean;
  /** Only suggested, so nobody has signed up and nobody was told. */
  suggested?: boolean;
};

const list = (words: string[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(words);

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * The two confirmations and how to open them. `ask` reads what the change
 * would do, then opens the dialog; `busy` is the one being read. After a
 * cancellation the page goes to `afterCancel` when given, and refreshes
 * otherwise.
 */
export function useEventLifecycle(event: LifecycleEvent, afterCancel?: string) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState<Mode | null>(null);
  const [scope, setScope] = useState<Scope>("this");
  const [cancelInfo, setCancelInfo] = useState<CancelInfo | null>(null);
  const [deleteInfo, setDeleteInfo] = useState<DeleteInfo | null>(null);
  const [message, setMessage] = useState("");
  // The reason was left empty after a try at it, so it says why it's needed.
  const [reasonTried, setReasonTried] = useState(false);
  const [working, setWorking] = useState(false);
  // Someone signed up after the delete dialog opened.
  const [signedUpMeanwhile, setSignedUpMeanwhile] = useState(false);
  // Only the latest question's answer is shown when the scope changes fast.
  const latest = useRef(0);

  async function read(which: Mode, chosen: Scope): Promise<boolean> {
    const asked = ++latest.current;
    try {
      const input = { id: event.id, applyTo: chosen };
      if (which === "cancel") {
        const result = await within15s(describeCancel(input), { read: true });
        if (!result.ok) throw new Error(result.error);
        if (asked === latest.current) setCancelInfo(result.data);
      } else {
        const result = await within15s(describeDelete(input), { read: true });
        if (!result.ok) throw new Error(result.error);
        if (asked === latest.current) setDeleteInfo(result.data);
      }
      return true;
    } catch {
      toast.error("Couldn't check who this affects. Try again.");
      return false;
    }
  }

  async function ask(which: Mode, chosen: Scope = "this") {
    if (busy) return;
    setBusy(which);
    if (await read(which, chosen)) {
      setScope(chosen);
      setMessage("");
      setReasonTried(false);
      setSignedUpMeanwhile(false);
      setMode(which);
    }
    setBusy(null);
  }

  async function chooseScope(chosen: Scope) {
    setScope(chosen);
    if (mode) await read(mode, chosen);
  }

  const reasonNeeded = (cancelInfo?.datesWithParticipants ?? 0) > 0;
  const reasonMissing = reasonNeeded && message.trim() === "";

  async function confirmCancel() {
    if (reasonMissing) setReasonTried(true);
    if (working || reasonMissing) return;
    setWorking(true);
    try {
      const result = await within15s(
        cancel({
          id: event.id,
          applyTo: scope,
          ...(message.trim() && { message }),
        }),
      );
      if (!result.ok) {
        if (result.error === "forbidden") {
          toast.error("You can't change this event.");
        } else if (
          result.error === "invalid-input" &&
          result.fieldErrors.message?.[0]
        ) {
          toast.error(result.fieldErrors.message[0]);
        } else {
          toast.error("Couldn't cancel the event. Try again.");
        }
        setWorking(false);
        return;
      }
      // The event's page, where they are next, shows the message that went out.
      const keptFirst = saidKeptFirst(result);
      const { before, cancelled } = result.data;
      if (before) {
        const { kind, text } = cancelledBeforeWords(before, {
          more: cancelled > 0,
          hasMessage: message.trim() !== "",
        });
        toast[kind](text);
      } else if (!keptFirst) {
        toast.success("Cancelled. Everyone signed up is being told.");
      }
      setMode(null);
      setMessage("");
      if (afterCancel) router.push(afterCancel);
    } catch {
      toast.error("Couldn't cancel the event. Try again.");
    }
    setWorking(false);
  }

  async function confirmDelete() {
    if (working) return;
    setWorking(true);
    try {
      const result = await within15s(remove({ id: event.id, applyTo: scope }));
      if (!result.ok) {
        const why =
          result.error === "invalid-input" ? result.fieldErrors[""]?.[0] : null;
        if (result.error === "forbidden") {
          toast.error("You can't change this event.");
        } else if (why && !event.inSeries) {
          // The dialog said it could go; someone signed up since.
          setSignedUpMeanwhile(true);
        } else if (why) {
          toast.error(why, { duration: Infinity });
        } else {
          toast.error("Couldn't delete the event. Try again.");
        }
        setWorking(false);
        return;
      }
      toast.success(
        !event.cancelled && (deleteInfo?.members ?? 0) > 0
          ? "Deleted. Everyone signed up was notified."
          : "Deleted.",
      );
      router.push("/events");
    } catch {
      toast.error("Couldn't delete the event. Try again.");
      setWorking(false);
    }
  }

  const choices = event.inSeries && (
    <div className="mt-4">
      <RadioGroup
        hideLabel
        label="Which events?"
        value={scope}
        onChange={(v) => void chooseScope(v)}
        options={[
          { value: "this", label: "This event", hint: `Only ${event.day}.` },
          {
            value: "following",
            label: "This and following events",
            hint: `${event.day} and every date after it.`,
          },
          {
            value: "all",
            label: "All events",
            hint: "Every date in the series.",
          },
        ]}
      />
    </div>
  );

  const dialog = (
    <Dialog
      open={mode !== null}
      onOpenChange={(open) => !open && !working && setMode(null)}
    >
      {mode === "cancel" && cancelInfo && (
        <DialogContent
          title="Cancel this event?"
          description={
            <>
              It stays in the app, marked cancelled, and never counts toward
              anyone&apos;s progress. Everyone signed up is told in the app, and
              by email unless they&apos;ve turned that email off.
              {cancelInfo.creditTaken && (
                <span className="mt-2 block">{cancelInfo.creditTaken}</span>
              )}
            </>
          }
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={working}>Keep event</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={working}
                onClick={confirmCancel}
                aria-disabled={reasonMissing || undefined}
                aria-describedby={
                  reasonMissing ? "cancel-reason-needed" : undefined
                }
                className={cn(
                  reasonMissing &&
                    "cursor-not-allowed opacity-50 hover:bg-button-danger",
                )}
              >
                {working ? "Cancelling…" : "Cancel event"}
              </Button>
            </>
          }
        >
          <Field
            id="cancel-message"
            error={
              reasonMissing && reasonTried
                ? "Say why it's cancelled."
                : undefined
            }
            label={
              <>
                Reason{" "}
                <span className={cn("font-normal text-fg-muted", TYPE.small)}>
                  {reasonNeeded ? "Required" : "Optional"}
                </span>
              </>
            }
            hint={
              !reasonNeeded
                ? "Shown on the event page."
                : cancelInfo.events > 1
                  ? `Required because ${cancelInfo.datesWithParticipants} of these dates ${cancelInfo.datesWithParticipants === 1 ? "has" : "have"} participants.`
                  : "Everyone signed up reads this in the email, and it's shown on the event page."
            }
          >
            {(props) => (
              <textarea
                {...props}
                value={message}
                maxLength={1000}
                placeholder="For example, the venue is closed."
                onChange={(e) => {
                  setMessage(e.target.value);
                  if (e.target.value.trim() === "") {
                    setReasonTried((tried) => tried || message.trim() !== "");
                  }
                }}
                className={cn(
                  fieldClass(),
                  "field-sizing-content h-auto max-h-[calc(8lh+18px)] min-h-[calc(3lh+18px)] py-2",
                )}
              />
            )}
          </Field>
          <PeopleTold people={cancelInfo.people} />
          {choices}
          {reasonMissing && (
            <p
              id="cancel-reason-needed"
              className={cn("mt-2 text-fg-muted", TYPE.small)}
            >
              Write why it&apos;s cancelled to turn on Cancel event.
            </p>
          )}
        </DialogContent>
      )}
      {mode === "delete" && deleteInfo && (
        <DialogContent
          title="Delete this event?"
          description={
            signedUpMeanwhile
              ? undefined
              : event.suggested
                ? "This can't be undone. Nobody else was told about it."
                : event.cancelled
                  ? "This can't be undone. The app deletes its sign-up list, files and check-ins. Nobody is told again, because they were told when it was cancelled."
                  : "This can't be undone. The app deletes its files."
          }
          footer={
            signedUpMeanwhile ? (
              <>
                <DialogClose asChild>
                  <Button>Close</Button>
                </DialogClose>
                <Button
                  onClick={() => {
                    setMode(null);
                    void ask("cancel", scope);
                  }}
                >
                  Cancel event…
                </Button>
              </>
            ) : (
              <>
                <DialogClose asChild>
                  <Button disabled={working}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={working}
                  disabled={deleteInfo.refusal !== null}
                  aria-describedby={
                    deleteInfo.refusal ? "delete-refused" : undefined
                  }
                  onClick={confirmDelete}
                >
                  {working ? "Deleting…" : "Delete event"}
                </Button>
              </>
            )
          }
        >
          {signedUpMeanwhile ? (
            <Flash variant="danger">
              <span className="block">
                Someone signed up while this was open, so it can&apos;t be
                deleted.
              </span>
              <span className="block">
                Cancel it instead, so they&apos;re told why.
              </span>
            </Flash>
          ) : (
            <>
              {!event.suggested && <DeleteChanges info={deleteInfo} />}
              {choices}
              {deleteInfo.refusal && (
                <p
                  id="delete-refused"
                  className={cn("mt-4 text-danger-fg", TYPE.small)}
                >
                  {deleteInfo.refusal}
                </p>
              )}
            </>
          )}
        </DialogContent>
      )}
    </Dialog>
  );

  return { ask, busy, dialog };
}

/** Who a cancellation tells: the count, and the first few names. */
function PeopleTold({ people }: { people: CancelInfo["people"] }) {
  const [all, setAll] = useState(false);
  const shown = all ? people : people.slice(0, 4);
  return (
    <div className="mt-4 overflow-hidden rounded-md border border-border-default">
      <p className="border-b border-border-muted bg-canvas-subtle px-4 py-2 font-semibold">
        {people.length === 0
          ? "Nobody is told"
          : people.length === 1
            ? "1 person is told"
            : `${people.length} people are told`}
      </p>
      {shown.length > 0 && (
        <ul>
          {shown.map((p) => (
            <li
              key={p.id}
              className="flex items-center gap-3 border-t border-border-muted px-4 py-2 first:border-0"
            >
              <MemberAvatar initials={p.initials} size={24} />
              {p.name}
            </li>
          ))}
        </ul>
      )}
      {!all && people.length > shown.length && (
        <button
          type="button"
          className="w-full border-t border-border-muted px-4 py-2 text-left text-link focus-inside"
          onClick={() => setAll(true)}
        >
          Show {people.length - shown.length} more
        </button>
      )}
    </div>
  );
}

/** What deleting changes, one row each, leaving out any that don't apply. */
function DeleteChanges({ info }: { info: DeleteInfo }) {
  const rows: { icon: ReactNode; text: string; under?: string }[] = [
    ...(info.events > 1
      ? [
          {
            icon: <CalendarOff aria-hidden />,
            text: `${info.events} events are deleted`,
          },
        ]
      : []),
    ...(info.members > 0
      ? [
          {
            icon: <Users aria-hidden />,
            text: `${plural(info.members, "member", "members")} ${info.members === 1 ? "loses" : "lose"} their spot`,
          },
        ]
      : []),
    ...(info.credit
      ? [
          {
            icon: <Award aria-hidden />,
            text: `${plural(info.credit.members, "member", "members")} ${info.credit.members === 1 ? "loses" : "lose"} the credit closing gave`,
            under: info.credit.words,
          },
        ]
      : []),
    ...(info.googleCalendars.length > 0
      ? [
          {
            icon: <CalendarX aria-hidden />,
            text: `It comes off the ${list(info.googleCalendars)} ${info.googleCalendars.length === 1 ? "calendar" : "calendars"} in Google`,
            under: "Guests get Google's cancellation.",
          },
        ]
      : []),
    ...(info.files > 0
      ? [
          {
            icon: <Paperclip aria-hidden />,
            text: `${plural(info.files, "file is", "files are")} deleted`,
          },
        ]
      : []),
  ];
  if (rows.length === 0) return null;
  return (
    <ul className="overflow-hidden rounded-md border border-border-default">
      {rows.map((row) => (
        <li
          key={row.text}
          className="flex items-start gap-3 border-t border-border-muted px-4 py-2 first:border-0"
        >
          <span className="mt-0.5 text-fg-muted [&_svg]:size-4">
            {row.icon}
          </span>
          <span>
            <span className="block">{row.text}</span>
            {row.under && (
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {row.under}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** What the Add guests dialog needs; null while the guests switch is off. */
export type GuestsOffer = {
  calendarName: string | null;
  /** Spots under the attendance limit; null when there is no limit. */
  spotsLeft: number | null;
};

/**
 * The event page's More actions menu: Add guests, Cancel event… and Delete
 * event….
 */
export function MoreActions({
  event,
  editable = true,
  guests = null,
  minutes = null,
}: {
  event: LifecycleEvent;
  /** False for an organiser or chair without edit access: no danger items. */
  editable?: boolean;
  guests?: GuestsOffer | null;
  /** For someone who may link minutes, while there are none. On desktop it's a button of its own. */
  minutes?: MinutesLinking | null;
}) {
  const { ask, busy, dialog } = useEventLifecycle(event);
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);
  const addsGuests = guests !== null && !event.cancelled;
  return (
    <>
      {/* Not modal: a modal menu hides the rest of the page from screen readers. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          {/* The icon alone on phones, as wide as it is tall. */}
          <Button
            className={cn(
              "max-page-md:w-9 max-page-md:px-0",
              INVISIBLE_ON_DESKTOP,
            )}
            busy={busy !== null}
          >
            <Ellipsis
              aria-hidden
              className={cn(busy !== null && "max-page-md:hidden")}
            />
            <span className="max-page-md:sr-only">More actions</span>
          </Button>
        </DropdownMenuTrigger>
        {/* On phones the button is near the left edge, so the menu is moved
            in to line up with the page. */}
        <DropdownMenuContent align="end" collisionPadding={16}>
          {minutes && (
            <>
              <DropdownMenuItem
                className="page-lg:hidden"
                onSelect={() => setLinking(true)}
              >
                <FileText aria-hidden />
                Link minutes
              </DropdownMenuItem>
              {editable && !addsGuests && (
                <div className="page-lg:hidden">
                  <DropdownMenuSeparator />
                </div>
              )}
            </>
          )}
          {addsGuests && (
            <>
              <DropdownMenuItem onSelect={() => setAdding(true)}>
                <UserPlus aria-hidden />
                Add guests
              </DropdownMenuItem>
              {editable && <DropdownMenuSeparator />}
            </>
          )}
          {editable && !event.cancelled && event.cancellable && (
            <DropdownMenuItem
              className="text-danger-fg [&_svg]:text-danger-fg"
              onSelect={() => void ask("cancel")}
            >
              <CalendarX aria-hidden />
              Cancel event…
            </DropdownMenuItem>
          )}
          {editable && event.deletable && (
            <DropdownMenuItem
              className="text-danger-fg [&_svg]:text-danger-fg"
              onSelect={() => void ask("delete")}
            >
              <Trash2 aria-hidden />
              Delete event…
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
      {minutes && linking && (
        <LinkMinutesDialog
          linking={minutes}
          onClose={() => setLinking(false)}
        />
      )}
      {guests && (
        <AddGuestsDialog
          open={adding}
          onOpenChange={setAdding}
          eventId={event.id}
          calendarName={guests.calendarName}
          spotsLeft={guests.spotsLeft}
        />
      )}
    </>
  );
}

/** The edit form's danger buttons: Cancel event… and Delete event…. */
export function LifecycleButtons({ event }: { event: LifecycleEvent }) {
  const { ask, busy, dialog } = useEventLifecycle(event, `/events/${event.id}`);
  return (
    <>
      {!event.cancelled && event.cancellable && (
        <Button
          variant="danger-outline"
          busy={busy === "cancel"}
          onClick={() => void ask("cancel")}
        >
          <CalendarX aria-hidden />
          Cancel event…
        </Button>
      )}
      {event.deletable && (
        <Button
          variant="danger-outline"
          busy={busy === "delete"}
          onClick={() => void ask("delete")}
        >
          <Trash2 aria-hidden />
          Delete event…
        </Button>
      )}
      {dialog}
    </>
  );
}
