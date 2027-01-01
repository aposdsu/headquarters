"use client";

import {
  CircleCheck,
  Clock,
  Lock,
  Pencil,
  QrCode,
  StickyNote,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { ActionBar } from "@/components/ui/details-panel";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import { StatusLabel } from "@/components/ui/status-label";
import type { ClosedOutcome } from "@/server/closing";
import { TYPE } from "@/components/ui/type";
import { TypedCodeForm } from "@/components/typed-code-form";
import { ordinal } from "@/lib/leaderboard";
import { signedUpSays } from "@/lib/messages/shared-event";
import { cn, within15s } from "@/lib/utils";
import {
  acceptHeldSpot,
  cancelSignUp,
  declineHeldSpot,
  leaveWaitingList,
  saveNote,
  signUp,
} from "../actions";
import { JoinDialog } from "../join-dialog";
import { AttendanceSheet, type Sent } from "./attendance-sheet";
import { Status } from "./status-line";

// Where the member stands on an event and what they can do about it. One set
// of controls for every width: on phones and tablets it's the sticky action
// bar (the status line, then the buttons); on desktop the bar unwraps into
// the right column, the status and the main button in the action box at the
// top, and the note's button with the other actions under the facts. Once the
// event ends, a member on its list sends their attendance here, until the
// event is closed. In the details panel the bar is the panel's footer.

export type SignUpState =
  | { window: "open"; signedUp: boolean; full: boolean }
  /** `under` is a small line for someone signed up, who can't cancel. */
  | { window: "locked"; signedUp: boolean; full: boolean; under: string }
  | { window: "not-open"; signedUp: boolean; opens: string; under: string }
  /** They can see the event, but it's for others to sign up for. */
  | { window: "not-allowed"; under: string }
  /**
   * Closed, or closed and waiting for a second approval, with a small line:
   * who closed it, or what waiting means for a member on the list.
   */
  | {
      window: "closed";
      waiting: boolean;
      under: string | null;
      /** What closing decided for a member who was on the list. */
      outcome: ClosedOutcome | null;
    };

/**
 * The waiting list, while it's open: where the member stands on it, and
 * what joining offers.
 */
export type WaitlistView = {
  standing:
    | { kind: "none"; nextPlace: number }
    /** `room` is whether they can sign up now, with `how` saying so. */
    | { kind: "waiting"; place: number; room: boolean; how: string }
    | { kind: "held"; acceptBy: string };
  /** The Ask me first choice's sentence, while the chapter lets members choose. */
  askFirstHint: string | null;
};

type Busy = "sign-up" | "cancel" | "leave" | "accept" | "decline";

/** Set while the member can send or change their attendance. */
export type Attendance = {
  sent: Sent | null;
  defaults: { arrived: string | null; left: string | null };
};

type Note = { text: string; forEveryone: boolean };

/**
 * Check-in's place in the bar, while it applies: the organiser's "Open
 * check-in", a member's "Check in", or that they have.
 */
export type CheckInAction =
  | { kind: "run" }
  | {
      kind: "scan";
      /** The ways in the sheet offers. */
      scan: boolean;
      typed: boolean;
      photo: boolean;
    }
  | { kind: "done"; time: string }
  | null;

/**
 * Closing's place in the bar, for those who can close the event: "Close
 * event" once it ends, "Open closing" while the close waits for approval.
 */
export type ClosingAction = "close" | "open-closing" | null;

const NOTE_LIMIT = 200;

type Result =
  | { ok: true }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/** The refusal's own words, or a generic failure. */
function failed(result: Result | null, fallback: string) {
  toast.error(
    (result && !result.ok && result.fieldErrors?.[""]?.[0]) || fallback,
  );
}

export function SignUpActions({
  id,
  state,
  note: savedNote,
  checkIn = null,
  closing = null,
  attendance,
  riders = 0,
  waitlist = null,
}: {
  id: string;
  state: SignUpState;
  /** Null while the event has no waiting list to show. */
  waitlist?: WaitlistView | null;
  note: Note;
  checkIn?: CheckInAction;
  closing?: ClosingAction;
  attendance: Attendance | null;
  /** How many ride in the member's car, told if they cancel. */
  riders?: number;
}) {
  // What the member just did, shown at once; the page's fresh data comes back
  // with the action's answer and says the same. Kept beside the saved state
  // rather than remounting, so the buttons stay the same elements.
  const [justDid, setJustDid] = useState<boolean | null>(null);
  const router = useRouter();
  const signedUp = justDid ?? ("signedUp" in state && state.signedUp);
  const [busy, setBusy] = useState<Busy | null>(null);
  // The place a member joining would get, while the dialog is open.
  const [joining, setJoining] = useState<number | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  // What the sheet opened with, so a refresh of the page under it (the event
  // closing, say) doesn't take it away before it can say why.
  const [sheet, setSheet] = useState<Attendance | null>(null);

  const run = async (
    which: Busy,
    action: () => Promise<Result>,
    done: () => void,
    fallback: string,
  ) => {
    if (busy) return;
    setBusy(which);
    let result: Result | null = null;
    try {
      result = await within15s(action());
    } catch {
      // A dropped or slow request: trying again is safe.
    }
    setBusy(null);
    if (result?.ok) {
      done();
      return true;
    }
    failed(result, fallback);
    // Refused because something changed since the page loaded: show where they
    // stand now.
    if (result?.error === "invalid-input") router.refresh();
    return false;
  };

  const doSignUp = (note?: Note) => {
    let inChat = false;
    return run(
      "sign-up",
      async () => {
        const result = await signUp({
          id,
          ...(note && { note: note.text, noteForEveryone: note.forEveryone }),
        });
        inChat = result.ok && result.data.chat?.isIn === true;
        return result;
      },
      () => {
        setJustDid(true);
        toast.success(signedUpSays(inChat));
      },
      "Couldn't sign you up. Check your connection and try again.",
    );
  };
  const doCancel = () =>
    run(
      "cancel",
      () => cancelSignUp({ id }),
      () => {
        setJustDid(false);
        toast.success("Sign-up cancelled.");
      },
      "Couldn't cancel your sign-up. Check your connection and try again.",
    );

  const doLeave = () =>
    run(
      "leave",
      () => leaveWaitingList({ eventId: id }),
      () => {},
      "Couldn't take you off the waiting list. Check your connection and try again.",
    );
  const doAccept = () =>
    run(
      "accept",
      () => acceptHeldSpot({ eventId: id }),
      () => {
        setJustDid(true);
        toast.success("You're signed up.");
      },
      "Couldn't accept the spot. Check your connection and try again.",
    );
  const doDecline = () =>
    run(
      "decline",
      () => declineHeldSpot({ eventId: id }),
      () => toast.success("Declined. The spot went to the next person."),
      "Couldn't decline the spot. Check your connection and try again.",
    );

  // On phones and tablets the spots fact says it.
  const under = "under" in state && state.window !== "closed" && (
    <span className="hidden page-lg:inline">{state.under}</span>
  );
  const leave = (order: string) => (
    <Button
      size="bar"
      busy={busy === "leave"}
      onClick={doLeave}
      className={cn("page-lg:h-10 page-lg:w-full page-lg:font-medium", order)}
    >
      Leave waiting list
    </Button>
  );
  let status: ReactNode = null;
  let main: ReactNode = null;
  let noteButton = false;
  // Two buttons in words leave no room for the status in the phone's bar, so
  // the spots fact says it there.
  let twoButtons = false;
  if (state.window === "closed" && state.waiting) {
    status =
      closing === "open-closing" ? (
        <Status icon={<Clock aria-hidden className="text-attention-fg" />}>
          Waiting for approval
        </Status>
      ) : (
        <Status
          icon={<Clock aria-hidden className="text-attention-fg" />}
          under={state.under ?? undefined}
        >
          Closed, waiting for approval
        </Status>
      );
    if (closing === "open-closing") {
      main = (
        <Link
          href={`/events/${id}/close`}
          className={buttonClass(
            "default",
            "bar",
            "order-2 page-lg:h-10 page-lg:w-full page-lg:font-medium",
          )}
        >
          Open closing
        </Link>
      );
    }
  } else if (state.window === "closed" && state.outcome) {
    const { label, line } = state.outcome;
    status = (
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1 page-md:flex-row page-md:items-center page-md:gap-2 page-lg:flex-col page-lg:items-start page-lg:gap-1">
        <StatusLabel
          variant={label === null || label === "Attended" ? "done" : "default"}
        >
          {label ?? "Closed"}
        </StatusLabel>
        {line && (
          <span className={cn("min-w-0 text-fg-muted", TYPE.small)}>
            {line}
          </span>
        )}
      </div>
    );
  } else if (state.window === "closed") {
    status = (
      <div className="flex min-w-0 flex-1 items-center gap-2 page-lg:flex-col page-lg:items-start page-lg:gap-1">
        <StatusLabel variant="done">Closed</StatusLabel>
        {state.under && (
          <span className={cn("min-w-0 truncate text-fg-muted", TYPE.small)}>
            {state.under}
          </span>
        )}
      </div>
    );
  } else if (attendance) {
    const sent = attendance.sent !== null;
    status = sent ? (
      <Status
        icon={<Clock aria-hidden className="text-attention-fg" />}
        under="Waiting for approval"
      >
        Attendance sent
      </Status>
    ) : (
      <Status
        icon={<CircleCheck aria-hidden className="text-success-fg" />}
        under={under}
      >
        {"You're signed up"}
      </Status>
    );
    main = (
      <Button
        variant={sent ? "default" : "primary"}
        size="bar"
        onClick={() => setSheet(attendance)}
        className="order-2 page-lg:h-10 page-lg:w-full page-lg:font-medium"
      >
        {sent && <Pencil aria-hidden />}
        {sent ? "Edit attendance" : "Submit attendance"}
      </Button>
    );
  } else if (signedUp) {
    status = (
      <Status
        icon={<CircleCheck aria-hidden className="text-success-fg" />}
        under={under}
      >
        {"You're signed up"}
      </Status>
    );
    if (state.window === "open") {
      noteButton = true;
      main = (
        <Button
          size="bar"
          busy={busy === "cancel"}
          onClick={() => (riders > 0 ? setConfirmCancel(true) : doCancel())}
          className="order-2 page-lg:h-10 page-lg:w-full page-lg:font-medium"
        >
          {busy === "cancel" ? "Cancelling…" : "Cancel sign-up"}
        </Button>
      );
    }
  } else if (waitlist?.standing.kind === "held") {
    status = (
      // On phones and tablets the flash at the top of the page says it.
      <div className="hidden page-lg:contents">
        <Status
          icon={<Clock aria-hidden className="text-attention-fg" />}
          under={waitlist.standing.acceptBy}
        >
          A spot is held for you
        </Status>
      </div>
    );
    main = (
      <div className="contents page-lg:flex page-lg:flex-col page-lg:gap-2">
        <Button
          variant="primary"
          size="bar"
          busy={busy === "accept"}
          onClick={doAccept}
          className="flex-1 page-md:order-2 page-md:flex-none page-lg:order-1 page-lg:h-10 page-lg:w-full page-lg:font-medium"
        >
          Accept spot
        </Button>
        <Button
          size="bar"
          busy={busy === "decline"}
          onClick={doDecline}
          className="order-1 page-lg:order-2 page-lg:h-10 page-lg:w-full page-lg:font-medium"
        >
          Decline
        </Button>
      </div>
    );
  } else if (state.window === "not-allowed") {
    status = (
      <Status
        icon={<Lock aria-hidden className="text-fg-muted" />}
        under={under}
      >
        {"You can't sign up for this event"}
      </Status>
    );
    // The waiting list passes them over, and they can still leave it.
    if (waitlist?.standing.kind === "waiting") main = leave("order-2");
  } else if (waitlist?.standing.kind === "waiting") {
    const { place, room, how } = waitlist.standing;
    status = (
      <Status
        icon={<Clock aria-hidden className="text-attention-fg" />}
        under={
          <span className="hidden page-lg:inline">
            {state.window === "not-open" && `${state.opens}. `}
            {how}
          </span>
        }
      >
        <span className="page-lg:hidden">{`You're ${ordinal(place)} in line`}</span>
        <span className="hidden page-lg:inline">
          {`You're ${ordinal(place)} on the waiting list`}
        </span>
      </Status>
    );
    twoButtons = room;
    main = !room ? (
      leave("order-2")
    ) : (
      <div className="contents page-lg:flex page-lg:flex-col page-lg:gap-2">
        <Button
          variant="primary"
          size="bar"
          busy={busy === "sign-up"}
          onClick={() => doSignUp()}
          className="order-2 flex-1 page-md:flex-none page-lg:order-1 page-lg:h-10 page-lg:w-full page-lg:font-medium"
        >
          {busy === "sign-up" ? "Signing up…" : "Sign up"}
        </Button>
        {leave("order-1 page-lg:order-2")}
      </div>
    );
  } else if (state.window === "not-open") {
    status = (
      <Status icon={<Clock aria-hidden className="text-fg-muted" />}>
        {state.opens}
      </Status>
    );
  } else if (state.window === "locked") {
    status = (
      <Status icon={<Lock aria-hidden className="text-fg-muted" />}>
        Sign-ups are locked
      </Status>
    );
  } else if (state.full && waitlist?.standing.kind === "none") {
    const { nextPlace } = waitlist.standing;
    main = (
      <Button
        size="bar"
        onClick={() => setJoining(nextPlace)}
        className="flex-1 page-md:flex-none page-lg:h-10 page-lg:w-full page-lg:font-medium"
      >
        Join waiting list
      </Button>
    );
  } else if (state.full) {
    status = (
      <Status icon={<Users aria-hidden className="text-fg-muted" />}>
        This event is full
      </Status>
    );
  } else {
    noteButton = true;
    main = (
      <Button
        variant="primary"
        size="bar"
        busy={busy === "sign-up"}
        onClick={() => doSignUp()}
        // Fills the phone's bar; last on a tablet's, as in a tablet dialog.
        className="flex-1 page-md:order-2 page-md:flex-none page-lg:order-1 page-lg:h-10 page-lg:w-full page-lg:font-medium"
      >
        {busy === "sign-up" ? "Signing up…" : "Sign up"}
      </Button>
    );
  }

  // Once check-in opens it takes the bar's main place, until the event ends
  // and attendance takes over.
  const checkingIn = !attendance && state.window !== "closed" ? checkIn : null;
  if (checkingIn?.kind === "run") {
    noteButton = false;
    twoButtons = false;
    main = (
      <Link
        href={`/events/${id}/check-in`}
        className={buttonClass(
          "primary",
          "bar",
          "flex-1 page-md:flex-none page-lg:h-10 page-lg:w-full page-lg:font-medium",
        )}
      >
        <QrCode aria-hidden />
        Open check-in
      </Link>
    );
  } else if (checkingIn?.kind === "scan") {
    noteButton = false;
    twoButtons = false;
    main = (
      <Button
        variant="primary"
        size="bar"
        onClick={() => setScanOpen(true)}
        className="flex-1 page-md:flex-none page-lg:h-10 page-lg:w-full page-lg:font-medium"
      >
        <QrCode aria-hidden />
        Check in
      </Button>
    );
  } else if (checkingIn?.kind === "done") {
    noteButton = false;
    twoButtons = false;
    main = null;
    status = (
      <Status
        icon={<CircleCheck aria-hidden className="text-success-fg" />}
        under={checkingIn.time}
      >
        Checked in
      </Status>
    );
  }

  // Once the event ends, its organiser and chairs close it from here.
  if (closing === "close") {
    noteButton = false;
    twoButtons = false;
    main = (
      <Link
        href={`/events/${id}/close`}
        className={buttonClass(
          "primary",
          "bar",
          "order-2 flex-1 page-md:flex-none page-lg:h-10 page-lg:w-full page-lg:font-medium",
        )}
      >
        Close event
      </Link>
    );
  }

  return (
    <>
      <Dialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <DialogContent
          title="Cancel your sign-up?"
          description={
            riders === 1
              ? "Your 1 rider is told and loses their seat."
              : `Your ${riders} riders are told and lose their seat.`
          }
          footer={
            <>
              <DialogClose asChild>
                <Button>Keep sign-up</Button>
              </DialogClose>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmCancel(false);
                  void doCancel();
                }}
              >
                Cancel sign-up
              </Button>
            </>
          }
        />
      </Dialog>
      <ActionBar className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] page-md:bottom-0 page-md:left-24 page-md:justify-end page-md:px-6 page-lg:contents">
        {status ? (
          // The action box on desktop: the status, then its button.
          <div className="contents page-lg:order-1 page-lg:flex page-lg:flex-col page-lg:gap-3 page-lg:rounded-md page-lg:border page-lg:border-border-default page-lg:bg-canvas page-lg:p-4">
            {twoButtons ? (
              <div className="hidden page-md:contents">{status}</div>
            ) : (
              status
            )}
            {main}
          </div>
        ) : (
          main
        )}
        {noteButton && (
          <Button
            size="bar"
            onClick={() => setNoteOpen(true)}
            aria-label={signedUp ? "Edit note" : undefined}
            className={cn(
              "order-1 page-lg:order-3 page-lg:h-8 page-lg:w-full page-lg:px-3 page-lg:font-medium",
              signedUp && "w-11 px-0 page-md:w-auto page-md:px-4",
            )}
          >
            <StickyNote aria-hidden />
            <span className={cn(signedUp && "max-page-md:sr-only")}>
              {signedUp ? "Edit note" : "Add a note"}
            </span>
          </Button>
        )}
      </ActionBar>
      {scanOpen && checkIn?.kind === "scan" && (
        <Dialog open onOpenChange={setScanOpen}>
          <DialogContent
            title="Check in"
            footer={
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
            }
            hideX
          >
            <CheckInWays
              id={id}
              ways={checkIn}
              onDone={() => setScanOpen(false)}
            />
          </DialogContent>
        </Dialog>
      )}
      {joining !== null && (
        <JoinDialog
          id={id}
          place={joining}
          askFirstHint={waitlist?.askFirstHint ?? null}
          onClose={() => setJoining(null)}
        />
      )}
      {sheet && (
        <AttendanceSheet
          id={id}
          sent={sheet.sent}
          defaults={sheet.defaults}
          onClose={() => setSheet(null)}
        />
      )}
      {noteOpen && (
        <NoteDialog
          id={id}
          signedUp={signedUp}
          note={savedNote}
          onClose={() => setNoteOpen(false)}
          onSignUp={doSignUp}
        />
      )}
    </>
  );
}

/** The "Check in" sheet: each way this event offers, a divider between. */
function CheckInWays({
  id,
  ways,
  onDone,
}: {
  id: string;
  ways: Extract<CheckInAction, { kind: "scan" }>;
  onDone: () => void;
}) {
  const { scan, typed, photo } = ways;
  if (!scan && !typed && !photo) {
    return <p>The organiser checks people in.</p>;
  }
  return (
    <div className="flex flex-col gap-4 [&>*:not(:first-child)]:border-t [&>*:not(:first-child)]:border-border-default [&>*:not(:first-child)]:pt-4">
      {scan && (
        <div>
          <p>Scan the code on the organiser&apos;s phone with your camera.</p>
          <QrCode aria-hidden className="mx-auto mt-4 size-16 text-fg-muted" />
        </div>
      )}
      {typed && (
        <div className="flex flex-col gap-3">
          {scan && (
            <h3 className={TYPE.itemTitle}>
              Can&apos;t scan it, or on the call?
            </h3>
          )}
          <p>Type the code from the organiser&apos;s screen.</p>
          <TypedCodeForm
            inApp
            onResult={(result) => {
              // The code says which event, which may not be this one.
              if (result.outcome === "not-signed-up") {
                toast.error(`You're not signed up for ${result.title}.`);
              } else if (result.id !== id) {
                toast.success(`You're checked in to ${result.title}.`);
              }
              onDone();
            }}
          />
        </div>
      )}
      {photo && (
        <div className="flex flex-col items-start gap-2">
          <p>Can&apos;t scan it?</p>
          <Link href={`/check-in/${id}/photo`} className={buttonClass()}>
            Send a photo instead
          </Link>
        </div>
      )}
    </div>
  );
}

/** "Add a note" before signing up, "Edit note" after. */
function NoteDialog({
  id,
  signedUp,
  note,
  onClose,
  onSignUp,
}: {
  id: string;
  signedUp: boolean;
  note: Note;
  onClose: () => void;
  onSignUp: (note: Note) => Promise<boolean | undefined>;
}) {
  const [text, setText] = useState(signedUp ? note.text : "");
  const [forEveryone, setForEveryone] = useState(
    signedUp ? note.forEveryone : false,
  );
  const [busy, setBusy] = useState(false);
  const length = text.trim().length;
  const tooLong = length > NOTE_LIMIT;

  const submit = async () => {
    if (busy || tooLong) return;
    setBusy(true);
    if (!signedUp) {
      if (await onSignUp({ text, forEveryone })) onClose();
      setBusy(false);
      return;
    }
    let result: Result | null = null;
    try {
      result = await within15s(
        saveNote({ id, note: text, noteForEveryone: forEveryone }),
      );
    } catch {
      result = null;
    }
    setBusy(false);
    if (result?.ok) {
      toast.success(length ? "Saved." : "Note removed.");
      onClose();
    } else {
      failed(result, "Couldn't save. Try again.");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={signedUp ? "Edit note" : "Sign up with a note"}
        footer={
          <>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              busy={busy}
              disabled={tooLong}
              onClick={submit}
            >
              {signedUp
                ? busy
                  ? "Saving…"
                  : "Save note"
                : busy
                  ? "Signing up…"
                  : "Sign up"}
            </Button>
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field
            id="sign-up-note"
            label="Note"
            error={tooLong ? "Keep the note to 200 characters." : undefined}
          >
            {(props) => (
              <div>
                <textarea
                  {...props}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="For example, I'll be 15 minutes late."
                  className={cn(
                    fieldClass(tooLong ? "error" : undefined),
                    "field-sizing-content h-auto max-h-[calc(12lh+18px)] min-h-[calc(3lh+18px)] py-2",
                  )}
                />
                <p
                  className={cn(
                    "mt-1 text-right tabular-nums",
                    TYPE.small,
                    tooLong ? "font-semibold text-danger-fg" : "text-fg-muted",
                  )}
                >
                  {length} of {NOTE_LIMIT}
                </p>
              </div>
            )}
          </Field>
          <RadioGroup
            label="Visibility"
            value={forEveryone ? "everyone" : "organisers"}
            onChange={(v) => setForEveryone(v === "everyone")}
            options={[
              {
                value: "organisers",
                label: "Only the organisers",
                hint: "The organiser and the event's chairs.",
              },
              {
                value: "everyone",
                label: "Everyone on the list",
                hint: "Everyone signed up, and the organisers.",
              },
            ]}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
