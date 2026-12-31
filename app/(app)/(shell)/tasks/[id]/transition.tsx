import { format, parseISO } from "date-fns";
import { CircleCheck } from "lucide-react";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import type { MemberName } from "@/server/members/name";
import {
  ACCOUNT_STEPS,
  accountSteps,
  changesHands,
  JOINING_STEP,
  stepsLeft as accountStepsLeft,
  type AccountStep,
  type Transition,
  type Side,
} from "@/server/transitions";
import { stepsFirst } from "@/lib/hand-over";
import { Box, DetailGrid } from "../../groups/parts";
import {
  AccountSteps,
  CompleteForThem,
  TickOff,
  type StepRow,
} from "./transition-parts";

// The transition task: a position moving from this term's holders to
// next term's. The incoming holders take over the position's own account
// first, then one holder from each side ticks it off; admins and the
// executive board can complete it for them.

const STEPS: Record<
  Exclude<AccountStep, typeof JOINING_STEP>,
  { title: string; description: string }
> = {
  "backup-phone": {
    title: "Change the backup phone number",
    description:
      "In the account's Google settings, under Security. Use your own number.",
  },
  "backup-email": {
    title: "Change the backup email",
    description: "Use your own email, not the outgoing holder's.",
  },
  "two-step": {
    title: "Turn on 2-Step Verification on your phone",
    description: "Remove the outgoing holders' phones.",
  },
  password: {
    title: "Change the password",
    description: "Then the outgoing holders can't sign in.",
  },
};

/** "Maya Chen", "Maya Chen and Ethan Nguyen". */
const andList = (names: string[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(names);
const orList = (names: string[]) =>
  new Intl.ListFormat("en", { type: "disjunction" }).format(names);

const namesOf = (people: MemberName[]) => people.map((p) => p.name);
const day = (date: string) => format(parseISO(date), "MMM d");

/** Above the account steps: how an incoming holder gets in to do them. */
export const signInLines = (h: Transition): string[] => [
  `Do these signed in to ${h.position.accountEmail}.`,
  // Nobody who holds it now is there to share the password.
  ...(h.people.outgoing.length || h.people.staying.length
    ? []
    : ["If nobody can give you its password, ask an admin for a new one."]),
];

/** An account step's words, before it's done. */
export function stepWords(
  h: Transition,
  step: AccountStep,
): { title: string; description: string } {
  const staying = namesOf(h.people.staying);
  if (step === JOINING_STEP) {
    return {
      // Nobody to name when the ones who had it are only down for next term.
      title: staying.length
        ? `Get the password from ${orList(staying)}`
        : "Get the password",
      description:
        "Then add your own phone to its 2-Step Verification, and leave the others as they are.",
    };
  }
  const { title, description } = STEPS[step];
  const gone = `no longer holds ${h.position.name}`;
  const words =
    h.people.outgoing.length || step === "backup-phone"
      ? description
      : {
          "backup-email": "Use your own email.",
          "two-step": `Remove the phone of anyone who ${gone}${
            staying.length
              ? `, and leave ${andList(staying.map((n) => `${n}'s`))}`
              : ""
          }.`,
          password: `Then anyone who ${gone} can't sign in.`,
        }[step];
  return {
    title,
    // Changing it shuts out whoever stays too.
    description:
      step === "password" && staying.length
        ? `${words} Give the new one to ${andList(staying)}, in person.`
        : words,
  };
}

/** Whether the incoming holders still have account steps to do. */
const stepsLeft = (h: Transition) =>
  accountStepsLeft({ ...h, accountEmail: h.position.accountEmail }, (step) =>
    Boolean(h.steps[step]),
  );

/** The task's one label: it reads in progress until it's due soon. */
const LABEL = {
  "not-started": { variant: "default", text: "In progress" },
  "in-progress": { variant: "default", text: "In progress" },
  "due-soon": { variant: "attention", text: "Due soon" },
  done: { variant: "done", text: "Done" },
  closed: { variant: "done", text: "Closed" },
} as const;

/** "Hand-over done. Grace Liu has Treasurer's permissions now. Maya Chen's have ended." */
export function doneLine(h: Transition): string {
  const incoming = namesOf(h.people.incoming);
  const ended = h.people.outgoing.map((p) => `${p.name}'s`);
  return [
    `Hand-over done. ${andList(incoming)} ${incoming.length === 1 ? "has" : "have"} ${h.position.name}'s permissions now.`,
    ended.length ? `${andList(ended)} have ended.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The confirmation for completing a transition without the side that hasn't ticked. */
export function completeWords(h: Transition) {
  const without =
    h.steps.outgoing || h.people.outgoing.length === 0
      ? h.people.incoming
      : h.people.outgoing;
  const outgoing = namesOf(h.people.outgoing);
  const incoming = namesOf(h.people.incoming);
  const gets = `${andList(incoming)} ${incoming.length === 1 ? "gets" : "get"}`;
  const description = outgoing.length
    ? `${andList(outgoing)} ${outgoing.length === 1 ? "loses" : "lose"} ${h.position.name}'s permissions now, and ${gets} them, before ${h.to.name} starts. This is recorded in the audit log.`
    : `${gets} ${h.position.name}'s permissions now, before ${h.to.name} starts. Nobody loses theirs. This is recorded in the audit log.`;
  return {
    title: `Complete the hand-over without ${andList(namesOf(without))}?`,
    description,
    warning:
      changesHands(h) && stepsLeft(h)
        ? `The account steps aren't all done, so ${
            outgoing.length
              ? "the outgoing holders"
              : `someone who no longer holds ${h.position.name}`
          } may still be able to sign in to ${h.position.accountEmail}.`
        : null,
  };
}

/** Which side the member ticks off, or null for someone holding it in both terms who doesn't. */
const sideIn = (h: Transition, memberId: string): Side | null =>
  h.people.incoming.some((p) => p.id === memberId)
    ? "incoming"
    : h.people.outgoing.some((p) => p.id === memberId)
      ? "outgoing"
      : null;

/** The sides that tick it off: no outgoing one when nobody leaves. */
export const sides = (h: Transition): Side[] =>
  h.people.outgoing.length ? ["outgoing", "incoming"] : ["incoming"];

/** "Waiting for Maya Chen or Ethan Nguyen": whoever can tick off that side. */
const waitingFor = (h: Transition, side: Side) =>
  `Waiting for ${orList(namesOf(side === "incoming" ? h.people.incoming : h.people.outgoing))}`;

/**
 * What's next for this member, after the due date on the task's row: "You
 * keep Treasurer in both terms", "Waiting for Grace Liu", "2 of 4 account
 * steps done" or "Tick off your part".
 */
export function rowLine(h: Transition, memberId: string): string {
  const side = sideIn(h, memberId);
  if (!side) return `You keep ${h.position.name} in both terms`;
  if (h.steps[side]) {
    return waitingFor(h, side === "incoming" ? "outgoing" : "incoming");
  }
  if (side === "incoming" && stepsLeft(h)) {
    if (!changesHands(h)) return stepsFirst(false);
    const done = ACCOUNT_STEPS.filter((s) => h.steps[s]).length;
    return done === 0
      ? "Start with the account steps"
      : `${done} of ${ACCOUNT_STEPS.length} account steps done`;
  }
  return "Tick off your part";
}

/** Where a side stands: "Waiting for Maya Chen" or "Ticked off by Maya Chen, Mar 21". */
export function sideLine(
  h: Transition,
  side: Side,
  timeZone: string,
): { done: boolean; text: string } {
  const tick = h.steps[side];
  if (tick) {
    const by = tick.by ? `by ${tick.by.name}, ` : "";
    return {
      done: true,
      text: `Ticked off ${by}${formatChapterTime(tick.at, timeZone, "MMM d")}`,
    };
  }
  return { done: false, text: waitingFor(h, side) };
}

export function TransitionTask({
  transition: h,
  memberId,
  canComplete,
  timeZone,
  narrow,
}: {
  transition: Transition;
  memberId: string;
  /** Admins and the executive board. */
  canComplete: boolean;
  timeZone: string;
  /** In the details panel, arranged as on phones. */
  narrow?: boolean;
}) {
  const open = h.state !== "done" && h.state !== "closed";
  const side = sideIn(h, memberId);
  const label = LABEL[h.state];

  const mine = side && h.steps[side];
  const other: Side = side === "incoming" ? "outgoing" : "incoming";
  const waitingFor = sideLine(h, other, timeZone);
  const waitingLine = !mine
    ? null
    : mine.by?.id === memberId
      ? `You ticked it off.${waitingFor.done ? "" : ` ${waitingFor.text}.`}`
      : `${sideLine(h, side, timeZone).text}.${waitingFor.done ? "" : ` ${waitingFor.text}.`}`;

  const facts = [
    ...h.people.outgoing.map((p) => ["Outgoing", p.name]),
    ...h.people.incoming.map((p) => ["Incoming", p.name]),
  ];

  return (
    <DetailGrid
      narrow={narrow}
      head={
        <>
          <span>
            <StatusLabel variant={label.variant}>{label.text}</StatusLabel>
          </span>
          <p className={cn("text-fg-muted", TYPE.small)}>
            {h.from.name} to {h.to.name} · due {day(h.from.endsOn)}
          </p>
          {h.state === "closed" && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              {h.from.name} ended before the hand-over was done.{" "}
              {h.people.outgoing.length > 0
                ? `${andList(h.people.outgoing.map((p) => `${p.name}'s`))} permissions ended on ${day(h.from.endsOn)}; ${andList(h.people.incoming.map((p) => `${p.name}'s`))} start on ${day(h.to.startsOn)}.`
                : `${andList(h.people.incoming.map((p) => `${p.name}'s`))} permissions start on ${day(h.to.startsOn)}.`}
            </p>
          )}
        </>
      }
      side={
        <>
          {open && side && (
            <TickOff
              transitionId={h.id}
              waitingLine={waitingLine}
              first={
                side === "incoming" && stepsLeft(h)
                  ? stepsFirst(changesHands(h))
                  : null
              }
            />
          )}
          {open && canComplete && (
            <CompleteForThem
              transitionId={h.id}
              {...completeWords(h)}
              invisible={!narrow}
            />
          )}
          <ul className="rounded-md border border-border-default bg-canvas">
            {facts.map(([who, name]) => (
              <li
                key={`${who} ${name}`}
                className="border-border-muted px-4 py-2 not-first:border-t"
              >
                {who} <strong className="font-semibold">{name}</strong>
              </li>
            ))}
            {h.people.staying.map((p) => (
              <li
                key={p.id}
                className="border-border-muted px-4 py-2 not-first:border-t"
              >
                {p.name} holds {h.position.name} in both terms and keeps its
                permissions.
              </li>
            ))}
          </ul>
        </>
      }
      main={
        <>
          {h.state === "done" && <Flash variant="success">{doneLine(h)}</Flash>}
          {h.position.accountEmail && (
            <Box
              title={
                changesHands(h)
                  ? "First, take over the position account"
                  : "Get the position account"
              }
            >
              <li className={cn("px-4 py-3 text-fg-muted", TYPE.small)}>
                <span className="font-mono">{h.position.accountEmail}</span> ·
                for {h.to.name}&apos;s holders
              </li>
              {side === "incoming" && open && changesHands(h) && (
                <li className="px-4 pb-3">
                  <Flash variant="info">
                    {signInLines(h).map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </Flash>
                </li>
              )}
              <AccountSteps
                transitionId={h.id}
                editable={side === "incoming" && open && !h.steps.incoming}
                steps={accountSteps(h).map((step): StepRow => {
                  const done = h.steps[step];
                  const words = stepWords(h, step);
                  return {
                    step,
                    title: words.title,
                    description: done
                      ? `Done${done.by ? ` by ${done.by.name}` : ""}, ${formatChapterTime(done.at, timeZone, "MMM d")}`
                      : words.description,
                    done: Boolean(done),
                  };
                })}
              />
            </Box>
          )}
          <Box title="Hand it over">
            {sides(h).map((s) => {
              const line = sideLine(h, s, timeZone);
              return (
                <li
                  key={s}
                  className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2 first:border-0"
                >
                  <span className="min-w-0 flex-1">
                    <span className={cn("block", TYPE.itemTitle)}>
                      {s === "outgoing"
                        ? "Outgoing holders"
                        : "Incoming holders"}
                    </span>
                    <span
                      className={cn(
                        "flex items-center gap-1 text-fg-muted",
                        TYPE.small,
                      )}
                    >
                      {line.done && (
                        <CircleCheck
                          aria-hidden
                          className="size-4 shrink-0 text-done-fg"
                        />
                      )}
                      {line.text}
                    </span>
                  </span>
                </li>
              );
            })}
          </Box>
        </>
      }
    />
  );
}
