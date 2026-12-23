"use client";

import {
  CalendarDays,
  CircleAlert,
  CircleCheck,
  Clock,
  Lock,
  MapPin,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StatusLabel } from "@/components/ui/status-label";
import { withUndo } from "@/components/ui/undo";
import { ordinal } from "@/lib/leaderboard";
import type { SharedEvent } from "@/lib/messages/shared-event";
import type { MessageView } from "@/lib/messages/shapes";
import { cn, within15s } from "@/lib/utils";
import { cancelSignUp, signUp } from "../../events/actions";
import { Bubble } from "../message";
import { eventCards, type Known } from "./store";

// An event in a chat: its card, or only its link for someone who can't see it.

export const eventOf = (message: MessageView) =>
  message.card?.kind === "event" ? message.card.eventId : null;

export const addressOf = (id: string) =>
  `${window.location.origin}/events/${id}`;

export function useKnown(id: string | null): Known | undefined {
  const get = () => (id ? eventCards.get(id) : undefined);
  return useSyncExternalStore(eventCards.subscribe, get, get);
}

const box =
  "mt-0.5 grid w-75 max-w-full gap-1 rounded-2xl border border-border-default bg-canvas px-3.5 py-3 text-sm";

export function EventInChat({
  message,
  mine,
}: {
  message: MessageView;
  mine: boolean;
}) {
  const id = eventOf(message)!;
  const known = useKnown(id);
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const seen = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting) eventCards.look(id);
    });
    seen.observe(place.current!);
    return () => seen.disconnect();
  }, [id]);
  return (
    <div
      ref={place}
      className={cn(
        "flex max-w-full flex-col",
        mine ? "items-end" : "items-start",
      )}
    >
      {!known ? (
        <Loading />
      ) : known.event ? (
        <Card event={known.event} />
      ) : (
        <Bubble
          text={addressOf(id)}
          href={addressOf(id)}
          mine={mine}
          first={!message.text.trim()}
          last
        />
      )}
    </div>
  );
}

function Loading() {
  return (
    <div role="status" className={box}>
      {/* Placeholder copy, not yet worded by the designer. */}
      <span className="sr-only">Loading the event…</span>
      {["w-3/4", "w-full", "w-1/2"].map((width) => (
        <span
          key={width}
          className={cn(
            "my-1 h-3 animate-pulse rounded-full bg-control-hover motion-reduce:animate-none",
            width,
          )}
        />
      ))}
    </div>
  );
}

function Fact({
  icon: Icon,
  attention = false,
  children,
}: {
  icon: LucideIcon;
  attention?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "flex items-center gap-2",
        attention ? "text-attention-fg" : "text-fg-muted",
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </span>
  );
}

function Card({ event }: { event: NonNullable<Known["event"]> }) {
  const { id, title, spots, standing } = event;
  const settled = ["cancelled", "over", "signed-up"].includes(standing.is);
  return (
    <div className={box}>
      <Link
        href={`/events/${id}`}
        prefetch={false}
        className="relative justify-self-start text-base leading-6 font-semibold wrap-anywhere before:absolute before:inset-x-0 before:-inset-y-2.5 hover:underline"
      >
        {title}
      </Link>
      {standing.is === "cancelled" && (
        <StatusLabel variant="danger" className="my-0.5 justify-self-start">
          Cancelled
        </StatusLabel>
      )}
      <Fact icon={CalendarDays}>{event.when}</Fact>
      {event.place && <Fact icon={MapPin}>{event.place}</Fact>}
      <Fact icon={Users}>
        {spots.limit === null
          ? `${spots.taken} signed up`
          : `${spots.taken} of ${spots.limit} spots`}
      </Fact>
      {event.counts && <Fact icon={CircleCheck}>{event.counts}</Fact>}
      {event.overlaps && !settled && (
        <Fact icon={CircleAlert} attention>
          {`Overlaps ${event.overlaps}`}
        </Fact>
      )}
      <Stands event={event} />
    </div>
  );
}

/** Where the member stands, at the bottom of the card. */
function Stands({ event }: { event: SharedEvent }) {
  const { standing } = event;
  const link = (words: string) => (
    <Link
      href={`/events/${event.id}`}
      prefetch={false}
      className="relative font-semibold text-link before:absolute before:-inset-x-0.5 before:-inset-y-3 hover:underline"
    >
      {words}
    </Link>
  );
  const line = (words: string, Icon?: LucideIcon) => (
    <span className="mt-2 flex items-center gap-2 font-semibold">
      {Icon && <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />}
      {words}
    </span>
  );
  const asks = (words: string, does: string | null) => (
    <span className="mt-2 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1">
      <span className="font-semibold">{words}</span>
      {does && link(does)}
    </span>
  );
  switch (standing.is) {
    case "cancelled":
      return null;
    case "over":
      return line("This event is over");
    case "not-for-you":
      return line("Only some people can sign up", Lock);
    case "not-open":
      return line(`Sign-ups open ${standing.opens}`, Clock);
    case "signed-up":
      return (
        <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
          <CircleCheck
            aria-hidden
            className="size-4.5 shrink-0 text-success-fg"
          />
          <span>{"You're signed up"}</span>
          <span className="ml-auto">{link("View event")}</span>
        </span>
      );
    case "locked":
      return line("Sign-ups are locked", Lock);
    case "held":
      return asks("A spot is held for you", "Accept or decline");
    case "waiting":
      return line(`You're ${ordinal(standing.place)} in line`, Clock);
    case "full":
      return asks(
        "This event is full",
        standing.hasWaitlist ? "Join the waiting list" : null,
      );
    case "can-sign-up":
      return <SignUp event={event} />;
  }
}

type Answer = Awaited<ReturnType<typeof signUp>>;

/** The refusal's own words, or a generic failure. */
const failed = (answer: Answer | null, otherwise: string) =>
  toast.error(
    (answer?.ok === false &&
      answer.error === "invalid-input" &&
      answer.fieldErrors[""]?.[0]) ||
      otherwise,
  );

function SignUp({ event }: { event: SharedEvent }) {
  const [busy, setBusy] = useState(false);

  async function add() {
    setBusy(true);
    // A dropped or slow request: trying again is safe.
    const answer = await within15s(signUp({ id: event.id })).catch(() => null);
    setBusy(false);
    if (!answer?.ok) {
      failed(
        answer,
        answer
          ? // Placeholder copy, not yet worded by the designer.
            "Couldn't sign you up."
          : "Couldn't sign you up. Check your connection and try again.",
      );
      // HQ refused, so something changed since the card was read.
      if (answer) eventCards.lookAgain(event.id);
      return;
    }
    eventCards.put({
      ...event,
      spots: { ...event.spots, taken: event.spots.taken + 1 },
      standing: { is: "signed-up" },
    });
    toast.success(
      "Signed up.",
      withUndo(() => void undo()),
    );
  }

  async function undo() {
    const answer = await within15s(cancelSignUp({ id: event.id })).catch(
      () => null,
    );
    if (answer?.ok) eventCards.put(event);
    else
      failed(
        answer,
        // Placeholder copy, not yet worded by the designer.
        "Couldn't cancel your sign-up. Check your connection and try again.",
      );
  }

  return (
    <Button className="mt-2 w-full" busy={busy} onClick={() => void add()}>
      {busy ? "Signing up…" : "Sign up"}
    </Button>
  );
}
