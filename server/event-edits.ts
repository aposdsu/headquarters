import { and, eq, gte, inArray, isNull, ne, or } from "drizzle-orm";
import {
  audienceKeys,
  outsideWhoCanSee,
  type Audience,
  type Reach,
} from "../lib/audience.ts";
import { CLOSES_LABELS, OPENS_LABELS } from "../lib/check-in-times.ts";
import { formatDuration, parseDuration } from "../lib/duration.ts";
import {
  changedByKey,
  changedKey,
  EVENT_PARTS,
  type EventPart,
} from "../lib/event-changes.ts";
import { REMINDER_CHOICES } from "../lib/event-reminder.ts";
import { sanitizeRichText } from "../lib/rich-text.ts";
import { stillInHq, type AudienceRow } from "./audience.ts";
import { formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  auditLog,
  calendars,
  events,
  groups,
  requirements,
} from "./db/schema.ts";
import type { EventDetail } from "./events.ts";
import { logError } from "./log.ts";
import { loadMemberNames } from "./members/name.ts";
import { loadPositionNames } from "./position-names.ts";

// Saving the event form when the event may have changed since it opened. The
// form says what it showed then, so only what the person changed is saved.
// A part someone else changed meanwhile is refused, saying who and to what.

const DAY = 24 * 60 * 60 * 1000;

type CreditRow = { requirementId: string; credit: string };

/** The form's fields, as it sends them. */
export type EventFields = {
  title: string;
  starts: string;
  ends: string;
  allDay: boolean;
  locations: { text: string; note?: string }[];
  description: string;
  attendCredit: CreditRow[];
  runCredit: CreditRow[];
  driverCredit: CreditRow[];
  organiserId?: string;
  chairIds: string[];
  chairCredits: { memberId: string; requirementId: string; amount: number }[];
  volunteerChairs: number | null;
  attendanceLimit: number | null;
  signUpsOpen: string | null;
  signUpsLock: string | null;
  whoCanSee: "everyone" | Audience;
  whoCanSignUp: "everyone-who-can-see" | Audience;
  checkInOpens?: EventDetail["checkInOpens"];
  checkInCloses?: EventDetail["checkInCloses"];
  offersTypedCode?: boolean;
  calendarId?: string | null;
  reminder?: EventDetail["reminder"];
};

/** The event as it is now, in the fields the form sends. */
async function fieldsOf(
  tx: Database,
  event: EventDetail,
  timeZone: string,
): Promise<EventFields> {
  const kinds = await kindsOf(tx, event);
  const wall = (at: Date) =>
    formatChapterTime(at, timeZone, "yyyy-MM-dd'T'HH:mm");
  const credit = (rows: EventDetail["attendCredit"]) =>
    rows.map((r) => ({
      requirementId: r.requirementId,
      credit:
        kinds.get(r.requirementId) === "hours"
          ? formatDuration(r.amount)
          : String(r.amount),
    }));
  return {
    title: event.title,
    starts: wall(event.starts),
    // An all-day event ends at midnight after its last date.
    ends: wall(new Date(event.ends.getTime() - (event.allDay ? DAY : 0))),
    allDay: event.allDay,
    locations: event.locations.map((l) => ({
      text: l.text,
      note: l.note ?? undefined,
    })),
    description: event.descriptionHtml,
    attendCredit: credit(event.attendCredit),
    runCredit: credit(event.runCredit),
    driverCredit: credit(event.driverCredit),
    organiserId: event.organiserId ?? undefined,
    chairIds: event.chairIds,
    chairCredits: event.chairCredits,
    volunteerChairs: event.volunteerChairs,
    attendanceLimit: event.attendanceLimit,
    signUpsOpen: event.signUpsOpenAt && wall(event.signUpsOpenAt),
    signUpsLock: event.signUpsLockAt && wall(event.signUpsLockAt),
    whoCanSee: event.whoCanSee,
    whoCanSignUp: event.whoCanSignUp,
    checkInOpens: event.checkInOpens,
    checkInCloses: event.checkInCloses,
    offersTypedCode: event.offersTypedCode,
    calendarId: event.pickedCalendarId,
    reminder: event.reminder,
  };
}

async function kindsOf(tx: Database, event: EventDetail) {
  const ids = [
    ...event.attendCredit,
    ...event.runCredit,
    ...event.driverCredit,
  ].map((c) => c.requirementId);
  if (!ids.length) return new Map<string, string>();
  const rows = await tx
    .select({ id: requirements.id, kind: requirements.kind })
    .from(requirements)
    .where(inArray(requirements.id, ids));
  return new Map(rows.map((r) => [r.id, r.kind]));
}

const audienceKey = (a: string | Audience) =>
  typeof a === "string" ? a : audienceKeys(a).sort().join();

type Audiences = Pick<EventFields, "whoCanSee" | "whoCanSignUp">;

/**
 * The same fields without the choices deleted since. The form doesn't show
 * those, so an event that still names one isn't a change to it.
 */
export async function withoutDeleted<T extends Audiences>(
  tx: Database,
  all: T[],
): Promise<T[]> {
  const chosen = all
    .flatMap((f) => [f.whoCanSee, f.whoCanSignUp])
    .filter((a) => typeof a !== "string");
  const live = await stillInHq(tx, [
    ...chosen.flatMap((a) =>
      a.accountTypeIds.map((accountTypeId) => ({ accountTypeId })),
    ),
    ...chosen.flatMap((a) => a.groupIds.map((groupId) => ({ groupId }))),
    ...chosen.flatMap((a) =>
      a.positionIds.map((positionId) => ({ positionId })),
    ),
  ]);
  const left = (a: Audience): Audience => ({
    accountTypeIds: a.accountTypeIds.filter((id) => live.has(id)),
    groupIds: a.groupIds.filter((id) => live.has(id)),
    positionIds: a.positionIds.filter((id) => live.has(id)),
  });
  return all.map((f) => ({
    ...f,
    whoCanSee: f.whoCanSee === "everyone" ? f.whoCanSee : left(f.whoCanSee),
    whoCanSignUp:
      f.whoCanSignUp === "everyone-who-can-see"
        ? f.whoCanSignUp
        : left(f.whoCanSignUp),
  }));
}

/** Each part as a value to compare, whatever order its choices came in. */
function partsOf(f: EventFields): Record<EventPart, string> {
  // "1h 30m" and "1:30" are the same credit.
  const credit = (rows: CreditRow[]) =>
    rows.map((r) => [r.requirementId, parseDuration(r.credit) ?? r.credit]);
  const day = (wall: string) => wall.slice(0, 10);
  const values: Record<EventPart, unknown> = {
    title: f.title,
    times: f.allDay ? [day(f.starts), day(f.ends)] : [f.starts, f.ends, "at"],
    locations: f.locations.map((l) => [l.text, l.note || null]),
    description: sanitizeRichText(f.description),
    attendCredit: credit(f.attendCredit),
    driverCredit: credit(f.driverCredit),
    organiser: f.organiserId,
    chairs: [
      [...f.chairIds].sort(),
      f.chairCredits
        .map((c) => `${c.memberId}:${c.requirementId}:${c.amount}`)
        .sort(),
    ],
    volunteerChairs: f.volunteerChairs,
    attendanceLimit: f.attendanceLimit,
    signUps: [f.signUpsOpen, f.signUpsLock],
    audience: [
      calendarKey(f),
      audienceKey(f.whoCanSee),
      audienceKey(f.whoCanSignUp),
    ],
    checkIn: [f.checkInOpens, f.checkInCloses],
    typedCode: f.offersTypedCode,
    reminder: f.reminder,
  };
  return Object.fromEntries(
    EVENT_PARTS.map((p) => [p, JSON.stringify(values[p]) ?? ""]),
  ) as Record<EventPart, string>;
}

/** The calendar it goes on: the one picked, or its main requirement's. */
const calendarKey = (f: EventFields) =>
  f.calendarId ?? `main:${f.attendCredit[0]?.requirementId}`;

/** Its own calendar choice and audiences, whatever the main requirement is. */
const ownAudience = (f: EventFields) =>
  [
    f.calendarId ?? null,
    audienceKey(f.whoCanSee),
    audienceKey(f.whoCanSignUp),
  ].join("|");

export type MergedEdit = {
  /** The fields to save: what the person changed, the rest as it is now. */
  fields: EventFields;
  changed: ReadonlySet<EventPart>;
  /** Whether they changed who can see it, and who can sign up. */
  changedSee: boolean;
  changedSignUp: boolean;
  /** Each part someone else changed too, under its error key. */
  refused: Record<string, string[]>;
};

/**
 * What the person changed on the form, compared with what it showed when it
 * opened, laid over the event as it is now.
 */
export async function mergeEdit(
  tx: Database,
  {
    event,
    sent,
    loaded,
    actorId,
    timeZone,
  }: {
    event: EventDetail;
    sent: EventFields;
    loaded: Omit<EventFields, "chairCredits"> &
      Partial<Pick<EventFields, "chairCredits">> & { at: number };
    actorId: string;
    timeZone: string;
  },
): Promise<MergedEdit> {
  const now = await fieldsOf(tx, event, timeZone);
  const [liveSent, liveLoaded, liveNow] = (await withoutDeleted(tx, [
    sent,
    { ...loaded, chairCredits: loaded.chairCredits ?? [] },
    now,
  ])) as [EventFields, EventFields, EventFields];
  const mine = partsOf(liveSent);
  const then = partsOf(liveLoaded);
  // The form leaves out what this member can't set, and shows itself as the
  // organiser of an event with none.
  const current = partsOf({
    ...liveNow,
    organiserId: now.organiserId ?? loaded.organiserId,
    chairCredits: loaded.chairCredits ? now.chairCredits : [],
    ...(loaded.checkInOpens === undefined && {
      checkInOpens: undefined,
      checkInCloses: undefined,
    }),
    ...(loaded.offersTypedCode === undefined && { offersTypedCode: undefined }),
    ...(loaded.reminder === undefined && { reminder: undefined }),
  });
  const changed = new Set(EVENT_PARTS.filter((p) => mine[p] !== then[p]));
  // Both only gave it another main requirement, whose calendar it follows:
  // that's the credit's row to choose, not one of its own.
  const onlyFollows = [liveSent, liveNow].every(
    (f) => ownAudience(f) === ownAudience(liveLoaded),
  );
  const clashing = [...changed].filter(
    (p) =>
      then[p] !== current[p] &&
      mine[p] !== current[p] &&
      !(p === "audience" && onlyFollows),
  );

  const take = <T>(part: EventPart, theirs: T, ours: T) =>
    changed.has(part) ? theirs : ours;
  const changedSee =
    audienceKey(liveSent.whoCanSee) !== audienceKey(liveLoaded.whoCanSee);
  const changedSignUp =
    audienceKey(liveSent.whoCanSignUp) !== audienceKey(liveLoaded.whoCanSignUp);
  const times = changed.has("times") ? sent : now;
  const chairs = changed.has("chairs") ? sent : now;
  const signUps = changed.has("signUps") ? sent : now;
  const checkIn = changed.has("checkIn") ? sent : null;
  return {
    fields: {
      title: take("title", sent.title, now.title),
      starts: times.starts,
      ends: times.ends,
      allDay: times.allDay,
      locations: take("locations", sent.locations, now.locations),
      description: take("description", sent.description, now.description),
      attendCredit: take("attendCredit", sent.attendCredit, now.attendCredit),
      // The form doesn't show it, so it's never theirs to change.
      runCredit: now.runCredit,
      driverCredit: take("driverCredit", sent.driverCredit, now.driverCredit),
      // Left out, each of these stays as it is.
      organiserId: take("organiser", sent.organiserId, undefined),
      chairIds: chairs.chairIds,
      chairCredits: chairs.chairCredits,
      volunteerChairs: take(
        "volunteerChairs",
        sent.volunteerChairs,
        now.volunteerChairs,
      ),
      attendanceLimit: take(
        "attendanceLimit",
        sent.attendanceLimit,
        now.attendanceLimit,
      ),
      signUpsOpen: signUps.signUpsOpen,
      signUpsLock: signUps.signUpsLock,
      whoCanSee: changedSee ? sent.whoCanSee : now.whoCanSee,
      whoCanSignUp: changedSignUp ? sent.whoCanSignUp : now.whoCanSignUp,
      checkInOpens: checkIn?.checkInOpens,
      checkInCloses: checkIn?.checkInCloses,
      offersTypedCode: take("typedCode", sent.offersTypedCode, undefined),
      calendarId:
        sent.calendarId === loaded.calendarId ? undefined : sent.calendarId,
      reminder: take("reminder", sent.reminder, undefined),
    },
    changed,
    changedSee,
    changedSignUp,
    refused: clashing.length
      ? await whatChanged(tx, event, clashing, {
          actorId,
          since: new Date(loaded.at),
          timeZone,
        })
      : {},
  };
}

/** Whether who can see it, who can sign up or its calendar isn't what's sent. */
export async function audienceDiffers(
  tx: Database,
  event: EventDetail,
  sent: EventFields,
  timeZone: string,
): Promise<boolean> {
  const now = await fieldsOf(tx, event, timeZone);
  const [mine, theirs] = (await withoutDeleted(tx, [sent, now])) as [
    EventFields,
    EventFields,
  ];
  return (
    audienceKey(mine.whoCanSee) !== audienceKey(theirs.whoCanSee) ||
    audienceKey(mine.whoCanSignUp) !== audienceKey(theirs.whoCanSignUp) ||
    (sent.calendarId !== undefined && calendarKey(sent) !== calendarKey(now))
  );
}

/** The actions that change what the event form shows. */
const FORM_CHANGES = ["events.update", "events.volunteer-to-chair"];

/**
 * Who changed the event since then, each once, with null for anyone who isn't
 * a member. A change made from another date of a repeating event can reach
 * this one, so those count.
 */
export async function changedBy(
  tx: Database,
  event: EventDetail,
  since: Date,
  except?: string,
): Promise<(string | null)[]> {
  const ids = event.seriesId
    ? (
        await tx
          .select({ id: events.id })
          .from(events)
          .where(eq(events.seriesId, event.seriesId))
      ).map((e) => e.id)
    : [event.id];
  const rows = await tx
    .selectDistinct({ memberId: auditLog.actorMemberId })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.recordType, "event"),
        inArray(auditLog.recordId, ids),
        inArray(auditLog.action, FORM_CHANGES),
        gte(auditLog.at, since),
        except
          ? or(
              isNull(auditLog.actorMemberId),
              ne(auditLog.actorMemberId, except),
            )
          : undefined,
      ),
    );
  return rows.map((r) => r.memberId);
}

/**
 * Changes that reach events but are logged under what was deleted: a
 * calendar's events move and can change who sees them, and a requirement goes
 * from every event's credit.
 */
const LOGGED_ELSEWHERE: Partial<Record<EventPart, readonly string[]>> = {
  audience: ["calendars.delete", "requirements.delete"],
  attendCredit: ["requirements.delete"],
  driverCredit: ["requirements.delete"],
  chairs: ["requirements.delete"],
};

/** Which of those have happened since then. */
async function deletedSince(tx: Database, since: Date): Promise<Set<string>> {
  const rows = await tx
    .selectDistinct({ action: auditLog.action })
    .from(auditLog)
    .where(
      and(
        inArray(auditLog.action, [...LOGGED_ELSEWHERE.audience!]),
        gte(auditLog.at, since),
      ),
    );
  return new Set(rows.map((r) => r.action));
}

/** A sentence for each part: who changed it, and what it is now. */
async function whatChanged(
  tx: Database,
  event: EventDetail,
  parts: EventPart[],
  {
    actorId,
    since,
    timeZone,
  }: { actorId: string; since: Date; timeZone: string },
): Promise<Record<string, string[]>> {
  // Until there's a better sentence. Whatever goes wrong with the words, the
  // form still gets a row to choose from instead of a save that keeps failing.
  const out: Record<string, string[]> = Object.fromEntries(
    parts.flatMap((part) => [
      [changedKey(part), ["it changed after you opened this."]],
      [changedByKey(part), ["Someone else"]],
    ]),
  );
  try {
    // The log says who saved the event, not which part, so with more than one
    // person there's no telling whose this was.
    const [by, ...others] = await changedBy(tx, event, since);
    const names = await loadMemberNames(tx, [
      ...(by ? [by] : []),
      ...(event.organiserId ? [event.organiserId] : []),
      ...event.chairIds,
    ]);
    const nameOf = (id: string | null) => (id && names.get(id)?.name) || null;
    const one =
      !by || others.length
        ? "Someone else"
        : by === actorId
          ? "You"
          : (nameOf(by) ?? "Someone else");
    const deleted = await deletedSince(tx, since);
    for (const part of parts) {
      const who = LOGGED_ELSEWHERE[part]?.some((a) => deleted.has(a))
        ? "Someone else"
        : one;
      out[changedByKey(part)] = [who];
      try {
        const [did, now = ""] = await changeWords(
          tx,
          event,
          part,
          timeZone,
          nameOf,
        );
        out[changedKey(part)] = [
          `${who} ${did}${who === "You" ? " in another window" : ""}.${now && ` ${now}`}`,
        ];
      } catch (error) {
        logError(`No sentence for a changed ${part}`, error);
      }
    }
  } catch (error) {
    logError("Couldn't tell who changed an event", error);
  }
  return out;
}

/** What was done to the part, and, where that doesn't say it, how it is now. */
async function changeWords(
  tx: Database,
  event: EventDetail,
  part: EventPart,
  timeZone: string,
  nameOf: (id: string | null) => string | null,
): Promise<[did: string, now?: string]> {
  const at = (d: Date) =>
    `${formatChapterTime(d, timeZone, "EEE, MMM d")} at ${formatChapterTime(d, timeZone, "h:mm a")}`;
  switch (part) {
    case "title":
      return [`changed it to "${event.title}"`];
    case "times":
      return [`changed it to ${timesInWords(event, timeZone)}`];
    case "locations":
      return [
        event.locations.length
          ? `changed it to ${placesInWords(event.locations.map((l) => l.text))}`
          : "took it off",
      ];
    case "description":
      return [event.descriptionHtml ? "changed it" : "took it off"];
    case "attendCredit":
    case "driverCredit":
      return [
        event[part].length
          ? `changed it to ${await creditInWords(tx, event, event[part])}`
          : "took it off",
      ];
    case "organiser": {
      const name = nameOf(event.organiserId);
      return [name ? `changed it to ${name}` : "took them off"];
    }
    case "chairs":
      return event.chairIds.length
        ? [
            "changed the chairs or their credit",
            `They're now ${listed(event.chairIds.flatMap((id) => nameOf(id) ?? []))}.`,
          ]
        : ["took them off"];
    case "volunteerChairs": {
      const n = event.volunteerChairs;
      return [
        n === null
          ? "turned it off"
          : `changed it to ${n} ${n === 1 ? "member" : "members"}`,
      ];
    }
    case "attendanceLimit":
      return [
        event.attendanceLimit === null
          ? "took it off"
          : `changed it to ${event.attendanceLimit}`,
      ];
    case "signUps":
      return [
        "changed when they open and lock",
        `${event.signUpsOpenAt ? `They open ${at(event.signUpsOpenAt)}` : "They're open from the start"} and lock ${
          event.signUpsLockAt ? at(event.signUpsLockAt) : "when the event ends"
        }.`,
      ];
    case "audience": {
      const [see, sign, calendar] = await audienceInWords(tx, event);
      return [
        "changed it",
        `Who can see it: ${see}. Who can sign up: ${sign}. Calendar: ${calendar}.`,
      ];
    }
    case "checkIn":
      return [
        "changed when it opens and closes",
        `It opens ${
          event.checkInOpens === "30-before-start"
            ? "30 minutes before"
            : lower(OPENS_LABELS[event.checkInOpens])
        } and closes ${
          event.checkInCloses === "at-end"
            ? "when the event ends"
            : lower(CLOSES_LABELS[event.checkInCloses])
        }.`,
      ];
    case "typedCode":
      return [`turned it ${event.offersTypedCode ? "on" : "off"}`];
    case "reminder":
      return [
        event.reminder === "none"
          ? "turned it off"
          : `changed it to ${lower(REMINDER_CHOICES.find((c) => c.value === event.reminder)!.label)}`,
      ];
  }
}

/** "Mariner's Point and Scripps Park", or the first "and 2 more". */
const placesInWords = (places: string[]) =>
  places.length > 2
    ? `${places[0]} and ${places.length - 1} more`
    : places.join(" and ");

const listed = (names: string[]) =>
  new Intl.ListFormat("en-US", { type: "conjunction" }).format(names);
const lower = (words: string) => words[0]!.toLowerCase() + words.slice(1);

/** "Tue, Mar 2, 7:00–9:30 PM", or the dates of an all-day event. */
function timesInWords(event: EventDetail, timeZone: string): string {
  const at = (d: Date, pattern: string) =>
    formatChapterTime(d, timeZone, pattern);
  const last = new Date(event.ends.getTime() - (event.allDay ? DAY : 0));
  const sameDay = at(event.starts, "yyyy-MM-dd") === at(last, "yyyy-MM-dd");
  const first = at(event.starts, "EEE, MMM d");
  if (event.allDay) {
    return sameDay ? first : `${first} – ${at(last, "EEE, MMM d")}`;
  }
  if (!sameDay) {
    return `${first}, ${at(event.starts, "h:mm a")} – ${at(last, "EEE, MMM d, h:mm a")}`;
  }
  // The am or pm once, at the end, when both ends share it.
  const shared = at(event.starts, "a") === at(last, "a");
  return `${first}, ${at(event.starts, shared ? "h:mm" : "h:mm a")}–${at(last, "h:mm a")}`;
}

async function creditInWords(
  tx: Database,
  event: EventDetail,
  rows: EventDetail["attendCredit"],
): Promise<string> {
  const kinds = await kindsOf(tx, event);
  const named = new Map(
    (
      await tx
        .select({ id: requirements.id, name: requirements.name })
        .from(requirements)
        .where(
          inArray(
            requirements.id,
            rows.map((r) => r.requirementId),
          ),
        )
    ).map((r) => [r.id, r.name]),
  );
  return rows
    .map((r) => {
      const hours = kinds.get(r.requirementId) === "hours";
      return `${named.get(r.requirementId)} ${hours ? formatDuration(r.amount) : r.amount}`;
    })
    .join(", ");
}

/** An audience with everything it chose deleted. */
function nobodyLeft(a: Audience): string {
  const kinds = [
    ["account type", a.accountTypeIds],
    ["group", a.groupIds],
    ["position", a.positionIds],
  ] as const;
  const kind = kinds.find(([, ids]) => ids.length)?.[0];
  // Deleting a calendar for single members leaves its events for nobody.
  if (!kind) return "nobody chosen";
  return `nobody chosen, since ${
    audienceKeys(a).length === 1
      ? `the ${kind} was`
      : // Placeholder copy, not yet worded by the designer.
        "everything chosen was"
  } deleted`;
}

/** Who can see it, who can sign up, and its calendar's name. */
async function audienceInWords(tx: Database, event: EventDetail) {
  // One after another: inside a transaction they share one connection.
  const names = async (a: Audience, stored: Audience) => {
    const found: string[] = [];
    for (const [table, name, ids] of [
      [accountTypes, accountTypes.pluralName, a.accountTypeIds],
      [groups, groups.name, a.groupIds],
    ] as const) {
      if (!ids.length) continue;
      const rows = await tx
        .select({ name })
        .from(table)
        .where(inArray(table.id, ids));
      found.push(...rows.map((r) => r.name));
    }
    if (a.positionIds.length) {
      const called = await loadPositionNames(tx);
      found.push(...a.positionIds.flatMap((id) => called.get(id) ?? []));
    }
    return found.join(", ") || nobodyLeft(stored);
  };
  const [shown] = (await withoutDeleted(tx, [event])) as [EventDetail];
  const [calendar] = event.calendarId
    ? await tx
        .select({ name: calendars.name })
        .from(calendars)
        .where(eq(calendars.id, event.calendarId))
    : [];
  return [
    shown.whoCanSee === "everyone"
      ? "Everyone"
      : await names(shown.whoCanSee, event.whoCanSee as Audience),
    shown.whoCanSignUp === "everyone-who-can-see"
      ? "Everyone who can see it"
      : await names(shown.whoCanSignUp, event.whoCanSignUp as Audience),
    calendar?.name ?? "None",
  ] as const;
}

type Who = {
  whoCanSee: Audience | null;
  whoCanSignUp: Audience | null;
  /** Who can see the calendar it's on. */
  calendar: "everyone" | AudienceRow[];
};

/**
 * Whether going from one audience to another could let anyone see the event,
 * or sign up for it, who couldn't before. Judged by what's chosen and who it
 * reaches today, so a type nobody has yet still counts.
 */
export function opensUp(reach: Reach, from: Who, to: Who): boolean {
  const wider = (a: Audience | null, b: Audience | null) =>
    a !== null && (b === null || outsideWhoCanSee(reach, a, b).length > 0);
  const idsOf = (rows: AudienceRow[]) =>
    rows.map((r) => r.accountTypeId ?? r.groupId ?? r.positionId ?? r.memberId);
  const calendarWider =
    from.calendar !== "everyone" &&
    (to.calendar === "everyone" ||
      idsOf(to.calendar).some(
        (id) => !idsOf(from.calendar as AudienceRow[]).includes(id),
      ));
  return (
    calendarWider ||
    wider(from.whoCanSee, to.whoCanSee) ||
    wider(from.whoCanSignUp ?? from.whoCanSee, to.whoCanSignUp ?? to.whoCanSee)
  );
}
