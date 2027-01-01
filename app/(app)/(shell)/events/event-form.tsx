"use client";

import { addDays, format, parse as parseDate } from "date-fns";
import { CircleAlert, FilePen, Plus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  Fragment,
  startTransition,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import {
  LocationField,
  newLocation,
  type LocationValue,
} from "@/components/location-field";
import {
  MemberPicker,
  PickOne,
  type PickableMember,
  wrongChoiceId,
} from "@/components/member-picker";
import {
  RichTextEditor,
  type UploadImage,
} from "@/components/rich-text-editor";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { useKeptRows } from "@/components/signed-out/use-kept-rows";
import { Button } from "@/components/ui/button";
import { DatePicker, showsYear } from "@/components/ui/date-picker";
import { MemberAvatar } from "@/components/ui/avatar";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, FieldError, fieldClass, fieldTap } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { RadioGroup } from "@/components/ui/radio-group";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { StatusLabel } from "@/components/ui/status-label";
import { TimePicker, type TimeOption } from "@/components/ui/time-picker";
import { TYPE } from "@/components/ui/type";
import {
  audienceKeys,
  outsideWhoCanSee,
  reached,
  type Audience,
  type Reach,
} from "@/lib/audience";
import { ALREADY_LISTED, requirementTwice } from "@/lib/event-credit";
import {
  CHANGED_MEANWHILE,
  changedParts,
  EVENT_PARTS,
  RELOAD_TO_SEE,
  type Clash,
  type EventPart,
} from "@/lib/event-changes";
import {
  REMINDER_CHOICES,
  reminderLine,
  wallInstant,
  type EventReminder,
} from "@/lib/event-reminder";
import { keySaved } from "@/lib/kept-rows";
import { defaultSignUpsLock } from "@/lib/sign-ups-lock";
import { sanitizeRichText } from "@/lib/rich-text";
import { prepareUpload } from "@/lib/prepare-upload";
import { parseDuration } from "@/lib/duration";
import { formatTime, lengthWords, repeatChoices } from "@/lib/times";
import type { UploadSettings } from "@/lib/uploads";
import {
  checkInProblem,
  defaultCloses,
  type CheckInCloses,
  type CheckInOpens,
} from "@/lib/check-in-times";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, within15s } from "@/lib/utils";
import { Page } from "../../_shell/page-frame";
import {
  create,
  finishImageUpload,
  link,
  linkPreview,
  startImageUpload,
  unlink,
  update,
} from "./actions";
import { LifecycleButtons } from "./event-lifecycle";
import { DraftLine } from "./draft-line";
import type { DraftForm } from "./draft-form";
import { DiscardDraftDialog } from "./discard-draft";
import { useEventDraft } from "./use-event-draft";
import type { AddedFile } from "@/components/add-file-dialog";
import type { ActionResult } from "@/server/actions/define";
import type { EventFile, NewEventFile } from "@/server/event-files";
import type { LinkChoice, LinkedSet } from "@/server/linked-events";
import { EventFilesField } from "./event-files-field";
import { FindATime } from "./find-a-time";
import { onlineOnly } from "@/lib/locations";
import { CheckInFields, type WallTimes } from "./check-in-fields";
import { LinkedEventsField, type Part } from "./linked-events-field";
import { NeedsJavaScript } from "./needs-javascript";
import {
  buildRepeat,
  noRepeat,
  RepeatFields,
  seriesSentence,
} from "./repeat-fields";

/** A description with no words, picture or table in it. */
const noContent = (html: string) => {
  if (/<(img|table)\b/.test(html)) return false;
  // Walks the text outside the tags: any character but a space is content.
  let inTag = false;
  for (const char of html) {
    if (char === "<") inTag = true;
    else if (char === ">") inTag = false;
    else if (!inTag && char.trim() !== "") return false;
  }
  return true;
};

// The event form, after Google Calendar's: "New event" opens it empty with
// sensible defaults, and "Edit event" opens it filled in. Desktop has two
// columns under the full-width top (the title and the time line); phones
// and tablets have one, with the right column's sections after the details.

export type Requirement = { id: string; name: string; kind: string };
/** A calendar the event can go on; `seenBy` is null when it's for everyone. */
export type CalendarChoice = {
  id: string;
  name: string;
  color: string;
  requirementId: string | null;
  seenBy: string | null;
  /** Its editors approve what this member puts on it. */
  approved: boolean;
};

/** A date and a time of day: "2027-03-02" and minutes after midnight. */
export type When = { date: string; time: number | null };

export type EventValues = {
  title: string;
  start: When;
  end: When;
  allDay: boolean;
  locations: { text: string; note: string }[];
  description: string;
  attendCredit: CreditValue[];
  driverCredit: CreditValue[];
  organiserId: string;
  chairIds: string[];
  chairCredits: ChairCreditValue[];
  volunteerChairs: number | null;
  attendanceLimit: number | null;
  signUpsOpen: When | null;
  signUpsLock: When | null;
  /** "main" while it follows its main requirement's calendar, or a calendar's id. */
  calendar: string;
  whoCanSee: "everyone" | Audience;
  whoCanSignUp: "everyone-who-can-see" | Audience;
  checkInOpens: CheckInOpens;
  /** Null while it follows the event's own starting choice. */
  checkInCloses: CheckInCloses | null;
  reminder: EventReminder;
  /** Null while it follows the locations: on when every one is a call link. */
  offersTypedCode: boolean | null;
};
type CreditValue = { requirementId: string; credit: string };
type ChairCreditValue = CreditValue & { memberId: string };

/**
 * What extra credit for chairs can be given toward, while the chapter gives
 * it: every requirement, and each term with the requirements set for it.
 */
export type ChairCreditChoices = {
  requirements: Requirement[];
  terms: {
    name: string;
    startsOn: string;
    endsOn: string;
    current: boolean;
    requirementIds: string[];
  }[];
};

/** An account type, group or position "Only some people" can choose. */
export type AudienceChoice = PickableMember & {
  kind: "account-type" | "group" | "position";
};

/** Someone on the list now, with the reach keys that include them. */
type SignedUp = {
  id: string;
  name: string;
  initials: string;
  accountType: string;
  keys: string[];
  /** The dates of the event or its series they're on, as epoch milliseconds. */
  dates: number[];
};

const KEY_OF = {
  "account-type": "accountTypeIds",
  group: "groupIds",
  position: "positionIds",
} as const;

const LISTS = [
  {
    key: "attendCredit",
    label: "Credit for attending",
    hint: "The event shows on the first requirement's calendar. Enter 0 to count the event without credit.",
  },
  {
    key: "driverCredit",
    label: "Credit for drivers",
    optional: true,
    hint: "Members who drive in a carpool get this on top.",
  },
] as const;
type ListKey = (typeof LISTS)[number]["key"];

const TIME_TYPO = "Enter a time like 2:30 PM.";
const END_BEFORE_START = "Enter an end time after the start time.";
const END_DATE_BEFORE = "Choose an end date on or after the start date.";
const NO_REQUIREMENT = "Choose a requirement.";
const NO_CREDIT = "Enter the credit, or 0.";
const WHOLE_NUMBER = "Enter a whole number, like 2.";

type Row = CreditValue & { key: string };
type ChairRow = ChairCreditValue & { key: string };

const creditName = (row: CreditValue) => row.requirementId;
const chairCreditName = (row: ChairCreditValue) =>
  row.memberId && row.requirementId
    ? `${row.memberId} ${row.requirementId}`
    : "";

/**
 * The term a date falls in: the one whose dates include it, or between terms
 * the current one.
 */
const termOn = (terms: ChairCreditChoices["terms"], date: string) =>
  terms.find((t) => t.startsOn <= date && date <= t.endsOn) ??
  terms.find((t) => t.current) ??
  null;

/** Why a requirement can't take chair credit on this date, or null when it can. */
function chairCreditBlocked(
  requirement: Requirement,
  term: ChairCreditChoices["terms"][number] | null,
) {
  if (requirement.kind === "percentage") {
    return "A percentage can't be given as credit";
  }
  if (!term?.requirementIds.includes(requirement.id)) {
    return term ? `Not set for ${term.name}` : "Not set for this event's term";
  }
  return null;
}

/** A chair credit row's amount in its requirement's unit, or null when it isn't one. */
function chairAmount(kind: string | undefined, text: string) {
  const typed = text.trim();
  const amount =
    kind === "hours"
      ? parseDuration(typed)
      : /^\d{1,6}$/.test(typed)
        ? Number(typed)
        : null;
  return amount ? amount : null;
}
const noChanges = () => () => {};
type Errors = Record<string, string>;

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const wall = (w: When) => `${w.date}T${hhmm(w.time ?? 0)}`;
// The format holds the whole date, so the reference date is never used.
const day = (date: string) => parseDate(date, "yyyy-MM-dd", new Date(0));
const shiftDate = (date: string, days: number) =>
  format(addDays(day(date), days), "yyyy-MM-dd");
const dayDiff = (a: string, b: string) =>
  Math.round((day(b).getTime() - day(a).getTime()) / 86_400_000);
/** Minutes from one date and time to another. */
const between = (a: When, b: When) =>
  dayDiff(a.date, b.date) * 1440 + (b.time ?? 0) - (a.time ?? 0);

/** The event's start and end as instants on a wall clock: only their differences and times of day are used. */
function wallTimes(start: When, end: When, allDay: boolean): WallTimes {
  const at = (w: When, time: number) =>
    new Date(Date.parse(`${w.date}T00:00:00Z`) + time * 60_000);
  return allDay
    ? { starts: at(start, 0), ends: at(end, 1440) }
    : { starts: at(start, start.time ?? 0), ends: at(end, end.time ?? 0) };
}

/** The end time's list: quarter-hours after the start, each with its length. */
function endOptions(start: When, end: When): TimeOption[] {
  const sameDay = start.date === end.date;
  const from = sameDay ? (start.time ?? 0) + 15 : 0;
  const options: TimeOption[] = [];
  for (let m = Math.ceil(from / 15) * 15; m < 1440; m += 15) {
    const length = between(start, { date: end.date, time: m });
    options.push({
      minutes: m,
      label:
        length > 0
          ? `${formatTime(m)} (${lengthWords(length)})`
          : formatTime(m),
    });
  }
  return options;
}

/** The values each part of the form is made of. Every value is in one. */
export const VALUES_OF: Record<EventPart, readonly (keyof EventValues)[]> = {
  title: ["title"],
  times: ["start", "end", "allDay"],
  locations: ["locations"],
  description: ["description"],
  attendCredit: ["attendCredit"],
  driverCredit: ["driverCredit"],
  organiser: ["organiserId"],
  chairs: ["chairIds", "chairCredits"],
  volunteerChairs: ["volunteerChairs"],
  attendanceLimit: ["attendanceLimit"],
  signUps: ["signUpsOpen", "signUpsLock"],
  audience: ["calendar", "whoCanSee", "whoCanSignUp"],
  checkIn: ["checkInOpens", "checkInCloses"],
  typedCode: ["offersTypedCode"],
  reminder: ["reminder"],
};

/** Each part's name, and the field or group of fields it's in. */
const PARTS: Record<EventPart, { name: string; at: string }> = {
  title: { name: "Title", at: "event-title" },
  times: { name: "Date and time", at: "event-times" },
  locations: { name: "Location", at: "event-location" },
  description: { name: "Description", at: "event-description" },
  attendCredit: { name: "Credit for attending", at: "event-attendCredit" },
  driverCredit: { name: "Credit for drivers", at: "event-driverCredit" },
  organiser: { name: "Organiser", at: "event-organiser" },
  chairs: { name: "Event chairs", at: "event-chairs-field" },
  volunteerChairs: { name: "Volunteer to chair", at: "event-volunteer" },
  attendanceLimit: { name: "Attendance limit", at: "event-attendanceLimit" },
  signUps: { name: "Sign-ups", at: "event-signUps" },
  audience: { name: "Audience", at: "event-whoCanSee" },
  checkIn: { name: "Check-in", at: "event-checkInOpens" },
  typedCode: { name: "Typed code", at: "event-typedCode" },
  reminder: { name: "Reminder", at: "event-reminder" },
};

/** What the form showed when it opened, and when that was. */
type Loaded = { values: EventValues; at: number };

/** One set of values with a part taken from another. */
export function withPart(
  into: EventValues,
  from: EventValues,
  part: EventPart,
): EventValues {
  const taken = VALUES_OF[part].map((key) => [key, from[key]]);
  return { ...into, ...Object.fromEntries(taken) };
}

export const samePart = (a: EventValues, b: EventValues, part: EventPart) =>
  VALUES_OF[part].every((key) => comparable(a, key) === comparable(b, key));

/**
 * A value to compare: a description without its image links, which are signed
 * afresh each time, and lists of people and choices in any order.
 */
function comparable(v: EventValues, key: keyof EventValues): string {
  if (key === "description") return sanitizeRichText(v.description);
  if (key === "whoCanSee" || key === "whoCanSignUp") {
    const audience = v[key];
    return typeof audience === "string"
      ? audience
      : JSON.stringify([...audienceKeys(audience)].sort());
  }
  return key === "chairIds" || key === "chairCredits"
    ? JSON.stringify(v[key].map((x) => JSON.stringify(x)).sort())
    : JSON.stringify(v[key]);
}

/**
 * After a refused save: the parts this member left alone that someone else
 * changed, to fill in, and what the form counts as shown from here on. A part
 * with a row to choose from is never filled in, even when the member didn't
 * touch the field itself: the calendar follows the main requirement, so
 * changing that one is a change to who it's for.
 */
export function catchUpWith(
  mine: EventValues,
  loaded: EventValues,
  theirs: EventValues,
  choosing: readonly EventPart[],
): { fill: EventPart[]; loaded: EventValues } {
  const left = EVENT_PARTS.filter(
    (part) => !choosing.includes(part) && samePart(mine, loaded, part),
  );
  return {
    fill: left.filter((part) => !samePart(theirs, loaded, part)),
    loaded: left.reduce((all, part) => withPart(all, theirs, part), loaded),
  };
}

const idsOf = (a: Audience | string) =>
  typeof a === "string"
    ? []
    : [...a.accountTypeIds, ...a.groupIds, ...a.positionIds];

/** The choices as the audience they make, leaving out any deleted since. */
function audienceOf(choices: AudienceChoice[], ids: string[]): Audience {
  const a: Audience = { accountTypeIds: [], groupIds: [], positionIds: [] };
  for (const id of ids) {
    const c = choices.find((x) => x.id === id);
    if (c) a[KEY_OF[c.kind]].push(id);
  }
  return a;
}

/** A saved event's values as the form shows them, to compare with its own. */
export function asShown(
  v: EventValues,
  choices: AudienceChoice[],
): EventValues {
  const shown = (a: Audience) => audienceOf(choices, idsOf(a));
  return {
    ...v,
    whoCanSee: v.whoCanSee === "everyone" ? v.whoCanSee : shown(v.whoCanSee),
    whoCanSignUp:
      v.whoCanSignUp === "everyone-who-can-see"
        ? v.whoCanSignUp
        : shown(v.whoCanSignUp),
  };
}

const newRow = (l: { text: string; note: string }) => ({
  ...l,
  key: crypto.randomUUID(),
});

function check(v: {
  title: string;
  start: When;
  end: When;
  allDay: boolean;
  lists: Record<ListKey, Row[]>;
  /** What the event had when the form opened. */
  shown: EventValues;
  /** Extra credit for chairs, while the chapter gives it. */
  chairCredit: { rows: ChairRow[]; choices: ChairCreditChoices } | null;
  volunteer: boolean;
  volunteerChairs: string;
  attendanceLimit: string;
  typos: Set<string>;
  seeEmpty: boolean;
  signEmpty: boolean;
  /** The first sign-up choice outside who can see it, saying why. */
  outside: string | undefined;
  checkIn: { opens: CheckInOpens; closes: CheckInCloses } | null;
  repeatError: string | null;
  calendarError: string | null;
}): Errors {
  const errors: Errors = {};
  if (v.repeatError) errors.repeat = v.repeatError;
  if (v.calendarError) errors.calendar = v.calendarError;
  if (!v.title.trim()) errors.title = "Add a title.";
  if (v.seeEmpty) errors.whoCanSee = "Choose who can see it.";
  if (v.signEmpty) errors.whoCanSignUp = "Choose who can sign up.";
  else if (v.outside) errors.whoCanSignUp = v.outside;
  if (v.typos.size) errors.times = TIME_TYPO;
  else if (v.end.date < v.start.date) errors.ends = END_DATE_BEFORE;
  else if (!v.allDay && between(v.start, v.end) <= 0) {
    errors.ends = END_BEFORE_START;
  }
  for (const { key } of LISTS) {
    v.lists[key].forEach((row, i) => {
      if (!row.requirementId)
        errors[`${key}.${i}.requirementId`] = NO_REQUIREMENT;
      if (!row.credit.trim()) errors[`${key}.${i}.credit`] = NO_CREDIT;
    });
    const twice = requirementTwice(v.lists[key], v.shown[key]);
    if (twice !== null) {
      errors[`${key}.${twice}.requirementId`] = ALREADY_LISTED;
    }
  }
  if (v.chairCredit) {
    const { requirements, terms } = v.chairCredit.choices;
    const term = termOn(terms, v.start.date);
    v.chairCredit.rows.forEach((row, i) => {
      const field = `chairCredits.${i}`;
      if (!row.memberId) errors[`${field}.memberId`] = "Choose a chair.";
      const requirement = requirements.find((r) => r.id === row.requirementId);
      if (!requirement) {
        errors[`${field}.requirementId`] = NO_REQUIREMENT;
      } else if (chairCreditBlocked(requirement, term)) {
        errors[`${field}.requirementId`] =
          requirement.kind === "percentage"
            ? "A percentage can't be given as credit. Choose another requirement."
            : `${requirement.name} isn't set for ${term?.name ?? "this term"}. Choose another requirement.`;
      }
      if (!chairAmount(requirement?.kind, row.credit)) {
        errors[`${field}.credit`] = "Enter the credit.";
      }
    });
  }
  if (v.volunteer && !/^[1-9]\d?$/.test(v.volunteerChairs.trim())) {
    errors.volunteerChairs = WHOLE_NUMBER;
  }
  if (
    v.attendanceLimit.trim() &&
    !/^[1-9]\d{0,4}$/.test(v.attendanceLimit.trim())
  ) {
    errors.attendanceLimit = WHOLE_NUMBER;
  }
  if (v.checkIn && !errors.times && !errors.ends) {
    const problem = checkInProblem(
      wallTimes(v.start, v.end, v.allDay),
      v.checkIn.opens,
      v.checkIn.closes,
    );
    if (problem) errors[problem.field] = problem.message;
  }
  return errors;
}

/** The time fields, by what `typos` calls each, as they come on the page. */
const TIME_FIELDS: Record<string, string> = {
  start: "event-start-time",
  end: "event-end-time",
  open: "event-signUpsOpen-time",
  lock: "event-signUpsLock-time",
};
/** The field an error is about, by its key and message. */
type FieldFor = (key: string, message: string) => string;

function fieldFor(key: string, message: string, typos: Set<string>) {
  if (key === "times") {
    const typo = Object.keys(TIME_FIELDS).find((t) => typos.has(t));
    return TIME_FIELDS[typo ?? "end"]!;
  }
  if (key === "ends") {
    return message === END_BEFORE_START ? "event-end-time" : "event-end-date";
  }
  return key.includes(".")
    ? `credit-${key.replace(/\./g, "-")}`
    : `event-${key}`;
}

/** "Chairs run check-in, add guests and close the event.", with only what's switched on. */
function whatChairsDo({
  chairsCanEdit,
  checkIn,
  guests,
}: Pick<FormProps, "chairsCanEdit" | "checkIn" | "guests">): string {
  const does = [
    chairsCanEdit && "edit the event",
    checkIn && "run check-in",
    guests && "add guests",
  ].filter((d) => d !== false);
  const close = chairsCanEdit ? "close it" : "close the event";
  return `Chairs ${chairsCanEdit ? "can " : ""}${
    does.length ? `${does.join(", ")} and ` : ""
  }${close}.`;
}

type FormProps = {
  /** The draft being continued, when a new event is opened from one. */
  draft?: { id: string; form: DraftForm; savedAt: string };
  /** The event being edited; none for a new one. */
  saved?: {
    id: string;
    title: string;
    cancelled: boolean;
    cancellable: boolean;
    /** No participants, or it's cancelled. */
    deletable: boolean;
    /** Set while it's only suggested; `mine` when this member suggested it. */
    suggestion: { state: "waiting" | "declined"; mine: boolean } | null;
  };
  /** The event's files and photos, when editing. */
  files?: EventFile[];
  initial: EventValues;
  /**
   * Whether it has a chat, and whether one for all its dates can still be made.
   * Null while Messages is off for this member.
   */
  chat: { made: boolean; canShare: boolean } | null;
  requirements: Requirement[];
  /** The calendars it can go on, by name. */
  calendars: CalendarChoice[];
  /**
   * Null while HQ doesn't keep Google's calendars. `keptOffPublic`: the event is
   * or was on a calendar only some people can see, so it stays off public Google
   * calendars until someone opens it to everyone.
   */
  inGoogle: {
    keptOffPublic: boolean;
    /** The dates of its series people outside the chapter can't see now, and whether each would show once this one does. */
    dates: { at: number; showsWithThis: boolean }[];
  } | null;
  people: PickableMember[];
  /** How many members "Everyone in the chapter" is. */
  covers: number;
  audienceChoices: AudienceChoice[];
  /** Who each choice reaches today, each position's group, and the type each type builds on. */
  reach: {
    members: Record<string, string[]>;
    groupOf: Record<string, string>;
    buildsOn: Record<string, string>;
  };
  /** Everyone signed up now, when editing. */
  signedUp: SignedUp[];
  /** The chapter's today, "yyyy-mm-dd". */
  today: string;
  timeZone: string;
  timeZoneLabel: string;
  uploadSettings: UploadSettings;
  /** Whether the check-in switch is on for this member. */
  checkIn: boolean;
  /** Whether the carpools switch is on for this member. */
  carpools: boolean;
  /** Whether the guests switch is on for this member. */
  guests: boolean;
  /** What the reminder's line is worked out from, in epoch milliseconds: now, and when the event was made. */
  reminderClock: { now: number; madeAt: number };
  /** The chapter lets an event's organiser and chairs edit it. */
  chairsCanEdit: boolean;
  /** Whether the chapter allows the typed check-in code. */
  typedCodeAllowed: boolean;
  /** The date a new series ends on to start with: the last day of the term. */
  defaultEnds: string;
  /** The weeks the Find a time tab can show; none when the tab isn't offered. */
  findTime: { firstWeek: string; lastWeek: string } | null;
  /** For a saved date of a series: how it repeats and whether it was changed on its own. */
  series: { words: string; changedAlone: boolean; startsAt: number } | null;
  /** Null while the chapter doesn't give extra credit for chairs. */
  chairCredit: ChairCreditChoices | null;
  /** The Linked events section, when editing with linked events on. */
  linked: {
    here: Part;
    set: LinkedSet | null;
    choices: LinkChoice[];
  } | null;
};

/** Values as they're sent: the form's own, and what it opened with. */
export function asSent(
  v: EventValues,
  {
    chairCredit,
    checkIn,
    typedCodeAllowed,
  }: Pick<FormProps, "chairCredit" | "checkIn" | "typedCodeAllowed">,
) {
  return {
    title: v.title,
    starts: wall(v.allDay ? { ...v.start, time: 0 } : v.start),
    ends: wall(v.allDay ? { ...v.end, time: 0 } : v.end),
    allDay: v.allDay,
    locations: v.locations.map((l) => ({
      text: l.text,
      note: l.note || undefined,
    })),
    description: v.description,
    attendCredit: v.attendCredit,
    driverCredit: v.driverCredit,
    organiserId: v.organiserId || undefined,
    chairIds: v.chairIds,
    ...(chairCredit && {
      chairCredits: v.chairCredits.map((r) => ({
        memberId: r.memberId,
        requirementId: r.requirementId,
        amount: chairAmount(
          chairCredit.requirements.find((q) => q.id === r.requirementId)?.kind,
          r.credit,
        )!,
      })),
    }),
    volunteerChairs: v.volunteerChairs,
    attendanceLimit: v.attendanceLimit,
    signUpsOpen: v.signUpsOpen && wall(v.signUpsOpen),
    signUpsLock: v.signUpsLock && wall(v.signUpsLock),
    calendarId: v.calendar === "main" ? null : v.calendar,
    whoCanSee: v.whoCanSee,
    whoCanSignUp: v.whoCanSignUp,
    ...(checkIn && {
      checkInOpens: v.checkInOpens,
      checkInCloses: v.checkInCloses ?? undefined,
    }),
    reminder: v.reminder,
    ...(checkIn &&
      typedCodeAllowed && {
        offersTypedCode: v.offersTypedCode ?? undefined,
      }),
  };
}

/**
 * The form, started again after each save: HQ keeps a page's state when the
 * member navigates away and back, and a fresh form gets a fresh id, so the
 * next New event is a new event.
 */
export const EventForm = startsAfresh(OpenEventForm);

function OpenEventForm(props: FormProps) {
  const [round, setRound] = useState(0);
  return (
    <FormBody key={round} {...props} onSaved={() => setRound((r) => r + 1)} />
  );
}

/** What a row says once the other change is used. */
const nowHas = ({ by }: Clash) =>
  `now has ${
    by === "You"
      ? "your other change"
      : by === "Someone else"
        ? "the other change"
        : `${by}'s change`
  }.`;

function FormBody({
  saved,
  files = [],
  draft,
  initial,
  chat,
  requirements,
  calendars,
  inGoogle,
  people,
  covers,
  audienceChoices: openedChoices,
  reach: reachData,
  signedUp,
  today,
  timeZone,
  timeZoneLabel,
  uploadSettings,
  checkIn,
  carpools,
  guests,
  reminderClock,
  chairsCanEdit,
  typedCodeAllowed,
  defaultEnds,
  findTime,
  series,
  chairCredit,
  linked,
  onSaved,
}: FormProps & { onSaved: () => void }) {
  const router = useRouter();
  const offers = { chairCredit, checkIn, typedCodeAllowed };
  // Sent with a new event, so a double submit makes one.
  const [newId] = useState(() => draft?.id ?? crypto.randomUUID());
  const eventId = saved?.id ?? newId;
  const opened = {
    attendCredit: keySaved(initial.attendCredit, creditName),
    driverCredit: keySaved(initial.driverCredit, creditName),
    chairCredits: keySaved(initial.chairCredits, chairCreditName),
  };

  const [title, setTitle] = useState(initial.title);
  const [newFiles, setNewFiles] = useState<NewEventFile[]>(() =>
    (draft?.form.added ?? []).map((f) =>
      f.type === "upload"
        ? { type: "upload", fileId: f.fileId, name: f.name }
        : { type: "link", url: f.url },
    ),
  );
  // The files as the Files field shows them, so a draft opens with them.
  const [addedFiles, setAddedFiles] = useState<AddedFile[]>(
    draft?.form.added ?? [],
  );
  const [linkedParts, setLinkedParts] = useState<Part[]>(
    linked?.set?.parts ?? [],
  );
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [allDay, setAllDay] = useState(initial.allDay);
  const [locations, setLocations] = useState<LocationValue[]>(() =>
    initial.locations.length ? initial.locations.map(newRow) : [newLocation()],
  );
  const [description, setDescription] = useState(initial.description);
  // The editor reads its text once, so taking someone else's starts it again.
  const [descriptionStart, setDescriptionStart] = useState({
    html: initial.description,
    round: 0,
  });
  const [lists, setLists] = useState<Record<ListKey, Row[]>>(() => ({
    attendCredit: opened.attendCredit,
    driverCredit: opened.driverCredit,
  }));
  const [chairRows, setChairRows] = useState<ChairRow[]>(opened.chairCredits);
  // Chairs taken off since the form opened whose chair credit went with them.
  const [goneChairs, setGoneChairs] = useState<string[]>([]);
  const [organiserId, setOrganiserId] = useState<string | null>(
    initial.organiserId,
  );
  const [chairIds, setChairIds] = useState(initial.chairIds);
  const [volunteer, setVolunteer] = useState(initial.volunteerChairs !== null);
  const [volunteerChairs, setVolunteerChairs] = useState(
    String(initial.volunteerChairs ?? 2),
  );
  const [attendanceLimit, setAttendanceLimit] = useState(
    initial.attendanceLimit === null ? "" : String(initial.attendanceLimit),
  );
  const [signUpsOpen, setSignUpsOpen] = useState<When>(
    initial.signUpsOpen ?? { date: "", time: null },
  );
  // The lock a saved event has, or one set or cleared here. A new event has
  // none chosen until then, and its lock follows the start.
  const [chosenLock, setSignUpsLock] = useState<When | null>(
    saved
      ? (initial.signUpsLock ?? { date: "", time: null })
      : (draft?.form.lock ?? null),
  );
  const signUpsLock =
    chosenLock ??
    defaultSignUpsLock(
      { date: start.date, time: allDay ? 0 : (start.time ?? 0) },
      new Date(reminderClock.now),
      timeZone,
    );
  const [calendar, setCalendar] = useState(initial.calendar);
  const [seeSome, setSeeSome] = useState(initial.whoCanSee !== "everyone");
  // They picked "Everyone in the chapter" for the calendar chosen now.
  const [choseEveryone, setChoseEveryone] = useState(false);
  const [seeIds, setSeeIds] = useState(() => idsOf(initial.whoCanSee));
  const [signSome, setSignSome] = useState(
    initial.whoCanSignUp !== "everyone-who-can-see",
  );
  const [signIds, setSignIds] = useState(() => idsOf(initial.whoCanSignUp));
  const [confirming, setConfirming] = useState<SignedUp[] | null>(null);
  const [checkInOpens, setCheckInOpens] = useState(initial.checkInOpens);
  const [chosenCloses, setChosenCloses] = useState(initial.checkInCloses);
  const [reminder, setReminder] = useState(initial.reminder);
  const [makeChat, setMakeChat] = useState(draft?.form.makeChat ?? false);
  const [chatEach, setChatEach] = useState(draft?.form.chatEach ?? false);
  const [chosenTyped, setChosenTyped] = useState(initial.offersTypedCode);
  const [repeatState, setRepeatState] = useState(
    () => draft?.form.repeat ?? noRepeat(defaultEnds),
  );
  // "Change which events?" asks first when a date of a series is saved.
  const [asking, setAsking] = useState(false);
  const [askingOutside, setAskingOutside] = useState(false);
  const [applyTo, setApplyTo] = useState<"this" | "following" | "all">("this");
  const [typos, setTypos] = useState<Set<string>>(new Set());
  const [refused, setRefused] = useState<Errors>({});
  // Brought up to date with the event by a refused save.
  const [audienceChoices, setAudienceChoices] = useState(openedChoices);
  const [loaded, setLoaded] = useState<Loaded>(() => ({
    values: asShown(initial, audienceChoices),
    at: reminderClock.now,
  }));
  // Parts someone else changed too. Each stays until the member keeps their
  // own; one that took the other change has what was typed, to put back.
  const [clash, setClash] = useState<{
    parts: (Clash & { typed?: EventValues })[];
    theirs: Loaded;
  } | null>(null);
  const toChoose = clash?.parts.some((p) => !p.typed) ?? false;
  // The last thing done was to choose, rather than a save that was refused.
  const [chosen, setChosen] = useState(false);
  // What was last chosen, for a screen reader.
  const [heard, setHeard] = useState("");
  // Parts the last refused save brought up to date.
  const [caughtUp, setCaughtUp] = useState<EventPart[]>([]);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [changed, setChanged] = useState(false);
  const [tab, setTab] = useState<"details" | "find">("details");
  const toFocus = useRef<string | null>(null);
  // Where focus goes next. Set along with what shows it, so it's moved only
  // once that's drawn.
  const [focusOn, setFocusOn] = useState<{ id: string } | null>(null);
  const focusWrong = useRefusedField();
  /** Every field with an error is on Event details. */
  const showWrong = (errors: Errors) => {
    setTab("details");
    const wrong = Object.entries(errors).filter(([key]) => key !== "");
    // Refused as a whole, it's the message at the top.
    focusWrong(
      ...(wrong.length ? wrong.map((e) => fieldOf(...e)) : ["event-refused"]),
    );
  };
  // Comes back with what was typed after signing in again: what's typed was
  // changed from this, not from the event as it is by then.
  const loadedRef = useRef<HTMLSpanElement>(null);
  useKeptControl(loadedRef, {
    label: "What the event showed",
    get: () => loaded,
    set: (kept) => setLoaded(kept as Loaded),
  });

  // Any edit counts as a change to ask about before leaving.
  const edit =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setChanged(true);
    };

  // "Times are Pacific time" only when the device is somewhere else.
  const showZone = useSyncExternalStore(
    noChanges,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone !== timeZone,
    () => false,
  );

  useEffect(() => {
    if (!toFocus.current) return;
    document.getElementById(toFocus.current)?.focus();
    toFocus.current = null;
  }, [lists, chairRows]);

  useEffect(() => {
    if (focusOn) document.getElementById(focusOn.id)?.focus();
  }, [focusOn]);

  // Who can see it and who can sign up, as the form has them now.
  const reach: Reach = useMemo(
    () => ({
      members: new Map(
        Object.entries(reachData.members).map(([k, ids]) => [k, new Set(ids)]),
      ),
      groupOf: new Map(Object.entries(reachData.groupOf)),
      buildsOn: new Map(Object.entries(reachData.buildsOn)),
    }),
    [reachData],
  );
  const choiceById = new Map(audienceChoices.map((c) => [c.id, c]));
  const toAudience = (ids: string[]) => audienceOf(audienceChoices, ids);
  const whoCanSee = seeSome ? toAudience(seeIds) : ("everyone" as const);
  const whoCanSignUp = signSome
    ? toAudience(signIds)
    : ("everyone-who-can-see" as const);
  const plural = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;
  const seeCovers =
    whoCanSee === "everyone" ? covers : reached(reach, whoCanSee).size;
  // The sign-up choices outside who can see it, each with why.
  const outside = Object.fromEntries(
    outsideWhoCanSee(reach, whoCanSee, whoCanSignUp).map((key) => {
      const id = key.slice(key.indexOf(":") + 1);
      return [
        id,
        `${choiceById.get(id)?.name ?? "They"} can't see this event. Add them to who can see it first.`,
      ];
    }),
  );

  const [outsideFirst] = Object.keys(outside);
  const fieldOf: FieldFor = (key, message) =>
    key === "whoCanSignUp" && outsideFirst
      ? wrongChoiceId(outsideFirst)
      : key === "repeat" && "at" in built
        ? built.at
        : fieldFor(key, message, typos);

  // Who the Find a time map counts: those who can sign up, or everyone who can
  // see it when that's left open, which is everyone with an account type.
  const names = (ids: string[]) =>
    ids.map((id) => choiceById.get(id)?.name ?? "").join(", ");
  const mapped = signSome
    ? { who: names(signIds), ids: toAudience(signIds), empty: !signIds.length }
    : {
        who: "Everyone who can see it",
        ids: seeSome
          ? toAudience(seeIds)
          : toAudience(
              audienceChoices
                .filter((c) => c.kind === "account-type")
                .map((c) => c.id),
            ),
        empty: seeSome && !seeIds.length,
      };
  const mappedCovers = signSome ? reached(reach, mapped.ids).size : seeCovers;

  const times = wallTimes(start, end, allDay);
  // Until the organiser picks one, closing follows the event's times.
  const checkInCloses = chosenCloses ?? defaultCloses(times, checkInOpens);
  const offersTyped =
    chosenTyped ?? onlineOnly(locations.filter((l) => l.text.trim() !== ""));
  const built = buildRepeat(repeatState, start.date);
  const repeats = saved ? series !== null : repeatState.choice !== "none";
  const goesOut = start.date
    ? reminderLine(
        reminder,
        {
          starts: wallInstant(
            start.date,
            allDay ? 0 : (start.time ?? 0),
            timeZone,
          ),
          madeAt: new Date(reminderClock.madeAt),
        },
        new Date(reminderClock.now),
        timeZone,
        series !== null || "dates" in built,
      )
    : null;

  // The calendar: its main requirement's, or a chapter calendar they can edit.
  const mainRequirement = requirements.find(
    (r) => r.id === lists.attendCredit[0]?.requirementId,
  );
  const mainCalendar = calendars.find(
    (c) => c.requirementId && c.requirementId === mainRequirement?.id,
  );
  const offerMain =
    loaded.values.calendar === "main" || calendars.some((c) => c.requirementId);
  // The requirements whose calendars they can add events to.
  const postable = new Set(calendars.flatMap((c) => c.requirementId ?? []));
  const calendarOptions = [
    ...(offerMain
      ? [
          {
            value: "main",
            label: mainRequirement
              ? `${mainRequirement.name} (main requirement)`
              : "Main requirement's calendar",
          },
        ]
      : []),
    ...calendars
      .filter((c) => !c.requirementId)
      .map((c) => ({ value: c.id, label: c.name, dot: c.color })),
  ];
  const picked = calendars.find((c) => c.id === calendar);
  const calendarLine =
    calendar === "main"
      ? mainRequirement && `Shows on the ${mainRequirement.name} calendar.`
      : picked &&
        `Shows on ${picked.name}.${picked.seenBy ? ` Only ${picked.seenBy} can see it.` : ""}`;
  // A calendar for everyone is public in Google, as every requirement's is.
  const publicInGoogle =
    inGoogle !== null && (calendar === "main" || (picked && !picked.seenBy));
  const keptOff = publicInGoogle && inGoogle.keptOffPublic;
  // Saving puts an event that was kept off the public calendar on it. An event
  // that's only suggested isn't on any yet.
  const showsOutside = keptOff && choseEveryone && !saved?.suggestion;
  const calendarLines = calendarLine && (
    <>
      <span className="block">{calendarLine}</span>
      {keptOff && !showsOutside && (
        <span className="block">
          People outside the chapter can&apos;t see it, because it was on a
          calendar only some people can see.
        </span>
      )}
    </>
  );
  const canHideOutside = calendarOptions.some(
    (o) => calendars.find((c) => c.id === o.value)?.seenBy,
  );
  // What people outside the chapter can see, where "Who can see it" doesn't
  // say it all.
  const outsideLine = showsOutside
    ? "People outside the chapter will see its title, time, place and description on the public Google calendar."
    : publicInGoogle && !keptOff && seeSome
      ? `This only hides it in the app. People outside the chapter can still see its title, time, place and description on the chapter's public Google calendar.${canHideOutside ? " To hide it there too, choose a calendar only some people can see." : ""}`
      : null;
  // Its main requirement's calendar has to be one they can edit, unless a
  // saved event stays where it is.
  const staysPut =
    saved &&
    calendar === loaded.values.calendar &&
    mainRequirement?.id === loaded.values.attendCredit[0]?.requirementId;
  const calendarError =
    calendar === "main" && mainRequirement && !mainCalendar && !staysPut
      ? `You can't add events to the ${mainRequirement.name} calendar. Choose another calendar, or a main requirement whose calendar you can edit.`
      : null;

  // Without edit access to the calendar it goes on, saving a new event, or
  // their own declined one, asks that calendar's editors to approve it.
  const goesOn = calendar === "main" ? mainCalendar : picked;
  // With no calendar yet there are no editors to ask.
  const needsApproval =
    goesOn?.approved ??
    (calendars.length > 0 && calendars.every((c) => c.approved));
  const submits = saved
    ? saved.suggestion?.mine === true && saved.suggestion.state === "declined"
    : needsApproval;

  const shown = asShown(loaded.values, audienceChoices);
  // A new event saves itself as a draft once something has changed.
  const draftForm: DraftForm = {
    values: valuesNow(),
    added: addedFiles.map((f) => ({ ...f, thumbnail: null })),
    repeat: repeatState,
    lock: chosenLock,
    makeChat,
    chatEach,
  };
  const draftSave = useEventDraft(
    newId,
    JSON.stringify(draftForm),
    !saved && changed,
    draft?.savedAt ?? null,
  );
  const [discarding, setDiscarding] = useState<string | null>(null);
  const { go, question } = useAskBeforeLeaving({
    // A new event keeps itself as a draft, so leaving it loses nothing, unless
    // saving it has been failing.
    changed: saved ? changed : draftSave.atRisk,
    saving,
  });
  const noneChosen = (a: Audience | string) =>
    typeof a !== "string" && audienceKeys(a).length === 0;
  const values = {
    checkIn: checkIn ? { opens: checkInOpens, closes: checkInCloses } : null,
    title,
    start,
    end,
    allDay,
    lists,
    shown: loaded.values,
    chairCredit: chairCredit && { rows: chairRows, choices: chairCredit },
    volunteer,
    volunteerChairs,
    attendanceLimit,
    typos,
    // Only deleted choices left counts as none. One the event already had
    // that way stays limited, so nobody has to choose to change the title.
    seeEmpty: noneChosen(whoCanSee) && !noneChosen(shown.whoCanSee),
    signEmpty: noneChosen(whoCanSignUp) && !noneChosen(shown.whoCanSignUp),
    // Nor does one left as it was.
    outside: samePart({ ...shown, whoCanSee, whoCanSignUp }, shown, "audience")
      ? undefined
      : Object.values(outside)[0],
    repeatError: "error" in built ? built.error : null,
    calendarError,
  };
  // Checked on save, then on each change once shown.
  const errors: Errors = checked ? { ...check(values), ...refused } : refused;

  /** Forgets what was typed as the start and end times and can't be read. */
  const dropTimeTypos = () =>
    setTypos((all) => new Set([...all].filter((t) => !t.match(/start|end/))));
  const typo = (field: string) => (bad: boolean) =>
    setTypos((all) => {
      const next = new Set(all);
      if (bad) next.add(field);
      else next.delete(field);
      return next;
    });

  // Moving the start moves the end with it, keeping the event's length.
  const moveStart = (next: When) => {
    // A time field reports its time when it loses focus, changed or not.
    if (next.date === start.date && next.time === start.time) return;
    const length = between(start, end);
    const minutes = (next.time ?? 0) + length;
    const days = Math.floor(minutes / 1440);
    setStart(next);
    setEnd({ date: shiftDate(next.date, days), time: minutes - days * 1440 });
    setChanged(true);
  };

  // A click or a drag on the Find a time map sets the event's date and times.
  const pickTime = (from: When, to: When) => {
    setStart(from);
    setEnd(to);
    setAllDay(false);
    setChanged(true);
  };

  const setRows = (key: ListKey, rows: Row[]) => {
    setLists((all) => ({ ...all, [key]: rows }));
    setChanged(true);
  };

  // A chair taken off the event takes their chair credit with them.
  const changeChairs = (ids: string[]) => {
    const gone = new Set(chairIds.filter((id) => !ids.includes(id)));
    const dropped = chairRows.filter((r) => gone.has(r.memberId));
    if (chairCredit && dropped.length) {
      setChairRows(chairRows.filter((r) => !gone.has(r.memberId)));
      const names = dropped.map(
        (r) => people.find((p) => p.id === r.memberId)?.name ?? "",
      );
      setGoneChairs((all) => [...new Set([...all, ...names])]);
    }
    setChairIds(ids);
    setChanged(true);
  };

  const uploadImage: UploadImage = async (file) => {
    const prepared = await prepareUpload(file, "photo", uploadSettings, {
      imagesOnly: true,
    });
    if (!prepared.ok) return { ok: false, reason: prepared.reason };
    const failed = {
      ok: false,
      reason: "Couldn't add the image. Try again.",
    } as const;
    try {
      const link = await within15s(
        startImageUpload({
          kind: "description-image",
          contentType: prepared.type,
          size: prepared.blob.size,
          belongsToType: "event",
          belongsToId: eventId,
        }),
        { read: true },
      );
      if (!link.ok) {
        return link.error === "invalid-input" && link.fieldErrors.size
          ? { ok: false, reason: link.fieldErrors.size[0]! }
          : failed;
      }
      const put = await fetch(link.data.url, {
        method: "PUT",
        body: prepared.blob,
        headers: { "Content-Type": prepared.type },
        signal: AbortSignal.timeout(15_000),
      });
      if (!put.ok) return failed;
      const done = await within15s(
        finishImageUpload({ fileId: link.data.fileId }),
        { read: true },
      );
      return done.ok ? { ok: true, fileId: link.data.fileId } : failed;
    } catch {
      return failed;
    }
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (toChoose) {
      document.getElementById("event-clash")?.focus();
      return;
    }
    const found = check(values);
    setChecked(true);
    setRefused({});
    setCaughtUp([]);
    if (Object.keys(found).length) {
      showWrong(found);
      return;
    }
    // A date of a series asks which dates the change reaches, and then
    // anything that's about those dates.
    if (saved && series) {
      setAsking(true);
      return;
    }
    await carryOn();
  }

  /** Asks what needs asking about the dates the change reaches, then saves. */
  async function carryOn() {
    if (showsOutside) {
      setAskingOutside(true);
      return;
    }
    await checkLeftOut();
  }

  async function checkLeftOut() {
    // Narrowing who can sign up asks first, naming who's left out; they
    // keep their spot.
    const leftOut = saved ? newlyLeftOut(series ? applyTo : "this") : [];
    if (leftOut.length) {
      setConfirming(leftOut);
      return;
    }
    await send(saved && series ? applyTo : undefined);
  }

  const reachedAt = (scope: "this" | "following" | "all", at: number) =>
    scope === "all" ||
    !series ||
    (scope === "this" ? at === series.startsAt : at >= series.startsAt);

  /** "Thu, Mar 18". */
  const dateName = (at: number) =>
    new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone,
    }).format(at);

  /** The dates of a person's sign-ups the chosen change reaches, as words. */
  function reachedDates(p: SignedUp) {
    return p.dates
      .filter((at) => reachedAt(applyTo, at))
      .sort((a, b) => a - b)
      .map(dateName)
      .join(" · ");
  }

  /**
   * Which dates people outside the chapter see for the first time once this is
   * saved, for the question: how many when there are several, or the one date's
   * name when several were chosen.
   */
  function newlyShown(): { several?: number; named?: string } {
    if (!inGoogle || !saved || !series || applyTo === "this") return {};
    const shown = inGoogle.dates.filter(
      (d) =>
        reachedAt(applyTo, d.at) &&
        (d.at === series.startsAt || d.showsWithThis),
    );
    if (shown.length > 1) return { several: shown.length };
    const [only] = shown;
    return only ? { named: dateName(only.at) } : {};
  }

  /**
   * People on the list of a date the change reaches whom the new audience
   * leaves out and the saved one let in.
   */
  function newlyLeftOut(scope: "this" | "following" | "all"): SignedUp[] {
    const who = (see: typeof whoCanSee, sign: typeof whoCanSignUp) => {
      const audience = sign !== "everyone-who-can-see" ? sign : see;
      if (audience === "everyone") return () => true;
      const keys = new Set(audienceKeys(audience));
      return (p: SignedUp) => p.keys.some((k) => keys.has(k));
    };
    const before = who(loaded.values.whoCanSee, loaded.values.whoCanSignUp);
    const after = who(whoCanSee, whoCanSignUp);
    return signedUp.filter(
      (p) =>
        (!series || p.dates.some((at) => reachedAt(scope, at))) &&
        before(p) &&
        !after(p),
    );
  }

  /** Saves after the list of people the change leaves out was read. */
  async function confirmed() {
    setConfirming(null);
    await send(series ? applyTo : undefined);
  }

  /**
   * Saves the Linked events section once the event itself has saved: parts
   * added first, then those taken out, so the set never falls below two
   * parts on the way. Returns why they didn't change, if they didn't.
   */
  async function saveLinks(): Promise<string | null> {
    if (!linked) return null;
    const failed = "Saved, but the linked events didn't change. Try again.";
    const before = linked.set?.parts.map((p) => p.id) ?? [];
    const after = linkedParts.map((p) => p.id);
    const added = after.filter((id) => !before.includes(id));
    const steps: (() => Promise<ActionResult<unknown>>)[] = [
      ...(added.length
        ? [
            () =>
              link({
                eventIds: linked.set ? added : after,
                name: title.trim(),
                ...(linked.set && { linkId: linked.set.linkId }),
              }),
          ]
        : []),
      ...before
        .filter((id) => !after.includes(id))
        .map((eventId) => () => unlink({ eventId })),
    ];
    try {
      for (const step of steps) {
        const result = await within15s(step());
        if (result.ok) continue;
        return result.error === "invalid-input"
          ? (Object.values(result.fieldErrors).flat()[0] ?? failed)
          : failed;
      }
    } catch {
      return failed;
    }
    return null;
  }

  /** The form as it is now, in the shape it opened with. */
  function valuesNow(): EventValues {
    const credit = (rows: Row[]) =>
      rows.map((r) => ({
        requirementId: r.requirementId,
        credit: r.credit.trim(),
      }));
    return {
      title: title.trim(),
      start,
      end,
      allDay,
      locations: locations
        .filter((l) => l.text.trim())
        .map((l) => ({ text: l.text.trim(), note: l.note.trim() })),
      description,
      attendCredit: credit(lists.attendCredit),
      driverCredit: credit(lists.driverCredit),
      organiserId: organiserId ?? "",
      chairIds,
      chairCredits: chairRows.map((r) => ({
        memberId: r.memberId,
        requirementId: r.requirementId,
        credit: r.credit.trim(),
      })),
      volunteerChairs: volunteer ? Number(volunteerChairs) : null,
      attendanceLimit: attendanceLimit.trim() ? Number(attendanceLimit) : null,
      signUpsOpen: signUpsOpen.date ? signUpsOpen : null,
      signUpsLock: signUpsLock.date ? signUpsLock : null,
      calendar,
      whoCanSee,
      whoCanSignUp,
      checkInOpens,
      checkInCloses,
      reminder,
      offersTypedCode: offersTyped,
    };
  }

  /** Puts a part of the event as someone else left it into the form. */
  function show(v: EventValues, part: EventPart) {
    switch (part) {
      case "title":
        return setTitle(v.title);
      case "times":
        setStart(v.start);
        setEnd(v.end);
        dropTimeTypos();
        return setAllDay(v.allDay);
      case "locations":
        return setLocations(
          v.locations.length ? v.locations.map(newRow) : [newLocation()],
        );
      case "description":
        setDescription(v.description);
        return setDescriptionStart((d) => ({
          html: v.description,
          round: d.round + 1,
        }));
      case "attendCredit":
      case "driverCredit":
        return setLists((all) => ({
          ...all,
          [part]: keySaved(v[part], creditName),
        }));
      case "organiser":
        return setOrganiserId(v.organiserId);
      case "chairs":
        setChairIds(v.chairIds);
        setGoneChairs([]);
        return setChairRows(keySaved(v.chairCredits, chairCreditName));
      case "volunteerChairs":
        setVolunteer(v.volunteerChairs !== null);
        return setVolunteerChairs(String(v.volunteerChairs ?? 2));
      case "attendanceLimit":
        return setAttendanceLimit(String(v.attendanceLimit ?? ""));
      case "signUps":
        setSignUpsOpen(v.signUpsOpen ?? { date: "", time: null });
        return setSignUpsLock(v.signUpsLock ?? { date: "", time: null });
      case "audience":
        setCalendar(v.calendar);
        setChoseEveryone(false);
        setSeeSome(v.whoCanSee !== "everyone");
        setSeeIds(idsOf(v.whoCanSee));
        setSignSome(v.whoCanSignUp !== "everyone-who-can-see");
        return setSignIds(idsOf(v.whoCanSignUp));
      case "checkIn":
        setCheckInOpens(v.checkInOpens);
        return setChosenCloses(v.checkInCloses);
      case "typedCode":
        return setChosenTyped(v.offersTypedCode);
      case "reminder":
        return setReminder(v.reminder);
    }
  }

  /**
   * After a refusal: what this member hasn't touched shows as it now is, and
   * each part both people changed waits for a choice.
   */
  function catchUp(
    parts: Clash[],
    now: Loaded & { choices: AudienceChoice[] },
  ) {
    // By what can be chosen now: a group made or deleted since counts the same
    // on every side.
    setAudienceChoices(now.choices);
    const theirs = asShown(now.values, now.choices);
    const { fill, loaded: values } = catchUpWith(
      asShown(valuesNow(), now.choices),
      asShown(loaded.values, now.choices),
      theirs,
      parts.map((p) => p.part),
    );
    for (const part of fill) show(theirs, part);
    setLoaded({ values, at: loaded.at });
    setCaughtUp(fill);
    setChosen(false);
    // One that already took the other change can still be put back, unless it
    // was changed again since and there's a new choice to make.
    const kept = (clash?.parts ?? []).flatMap((p) =>
      p.typed && !parts.some((n) => n.part === p.part)
        ? [{ ...p, typed: asShown(p.typed, now.choices) }]
        : [],
    );
    const all = [...kept, ...parts];
    setClash(
      all.length
        ? { parts: all, theirs: { values: theirs, at: now.at } }
        : null,
    );
    return fill.length > 0;
  }

  /** Settles a part both changed. Either way the member has now seen theirs. */
  function settle(part: EventPart, keep: "mine" | "theirs") {
    if (!clash) return;
    const { theirs } = clash;
    const typed = keep === "theirs" ? valuesNow() : undefined;
    if (typed) show(theirs.values, part);
    const parts = typed
      ? clash.parts.map((p) => (p.part === part ? { ...p, typed } : p))
      : clash.parts.filter((p) => p.part !== part);
    setLoaded((l) => ({
      values: withPart(l.values, theirs.values, part),
      // Until every part is settled, a save has to say who changed the rest.
      at: parts.some((p) => !p.typed) ? l.at : theirs.at,
    }));
    const row = clash.parts.find((p) => p.part === part)!;
    moveOn(
      part,
      parts,
      typed
        ? `${PARTS[part].name}: ${nowHas(row)}`
        : `${PARTS[part].name} keeps what you typed.`,
    );
  }

  /** What was typed before "Use theirs", even if the field was edited since. */
  function putBack(part: EventPart, typed: EventValues) {
    if (!clash) return;
    show(typed, part);
    moveOn(
      part,
      clash.parts.filter((p) => p.part !== part),
      `${PARTS[part].name} is back to what you typed.`,
    );
  }

  /**
   * On to the next part still to choose, or to what the message now says.
   * Focus moves at once, so what was chosen is said as well.
   */
  function moveOn(
    from: EventPart,
    parts: NonNullable<typeof clash>["parts"],
    said: string,
  ) {
    setHeard(said);
    setChosen(true);
    const at = clash!.parts.findIndex((p) => p.part === from);
    const later = clash!.parts.slice(at + 1).map((p) => p.part);
    const open = parts.filter((p) => !p.typed);
    const next = open.find((p) => later.includes(p.part)) ?? open[0];
    setClash({ ...clash!, parts });
    setFocusOn({ id: next ? `event-clash-${next.part}` : "event-clash" });
  }

  async function send(scope: "this" | "following" | "all" | undefined) {
    if (saving) return;
    setSaving(true);
    const fields = {
      ...asSent(valuesNow(), offers),
      files: newFiles,
      ...(makeChat && {
        chat: chatEach || !chat?.canShare ? ("each" as const) : "one",
      }),
    };
    try {
      const request: Promise<
        ActionResult<{
          id: string;
          suggested?: boolean;
          resubmitted?: boolean;
          keptOwn?: number;
        }> & { now?: (Loaded & { choices: AudienceChoice[] }) | null }
      > = saved
        ? update({
            id: saved.id,
            ...fields,
            loaded: { ...asSent(loaded.values, offers), at: loaded.at },
            ...(scope && { applyTo: scope }),
            // Sent only once they've answered the question about it.
            choseEveryone: showsOutside,
          })
        : create({
            id: newId,
            ...fields,
            repeat: "repeat" in built ? built.repeat : "none",
          });
      const result = await within15s(request);
      if (result.ok) {
        // The event has saved either way, so the page opens with the set as
        // it now is.
        const linksFailed = await saveLinks();
        setChanged(false);
        const keptFirst = saidKeptFirst(result, {
          label: "Edit",
          onClick: () => router.push(`/events/${newId}/edit`),
        });
        if (linksFailed) toast.error(linksFailed);
        else if (!keptFirst) {
          const { suggested, resubmitted, keptOwn = 0 } = result.data;
          toast.success(
            suggested || resubmitted
              ? "Submitted for approval."
              : keptOwn > 0
                ? keptOwn === 1
                  ? "Saved. 1 date still shows to fewer people, as it was set."
                  : `Saved. ${keptOwn} dates still show to fewer people, as they were set.`
                : saved
                  ? "Saved."
                  : "Event created.",
          );
        }
        // Both wait for the page to open, so the form stays until it does
        // instead of going blank while the next page loads.
        startTransition(() => {
          router.push(`/events/${result.data.id}`);
          onSaved();
        });
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      setChecked(false);
      const parts = changedParts(result.fieldErrors);
      if (parts.length && !result.now) {
        // Nothing to choose from without the event as it now is.
        setRefused({ "": RELOAD_TO_SEE });
        showWrong({});
        setSaving(false);
        return;
      }
      const news = result.now ? catchUp(parts, result.now) : false;
      if (!parts.length) {
        const found = Object.fromEntries(
          Object.entries(result.fieldErrors).map(([k, v]) => [k, v[0]!]),
        );
        setRefused(found);
        if (!news) showWrong(found);
      }
      if (parts.length || news) {
        // Every part is on Event details.
        setTab("details");
        setFocusOn({ id: "event-clash" });
      }
    } catch {
      toast.error("Couldn't save the event. Try again.");
    }
    setSaving(false);
  }

  const shownDates = newlyShown();
  const back = saved ? `/events/${saved.id}` : "/events";
  const cancel = () => go(back);
  const problems = Object.entries(errors).filter(([k]) => k !== "");
  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        // The header row's copy sits outside the form.
        form="event-form"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={saving}
        className={cn(bar && "flex-1 md:flex-none", !bar && "order-last")}
      >
        {saving
          ? submits
            ? "Submitting…"
            : saved
              ? "Saving…"
              : "Creating…"
          : submits
            ? "Submit for approval"
            : saved
              ? "Save changes"
              : "Create event"}
      </Button>
      <Button
        variant="invisible"
        size={bar ? "bar" : "control"}
        onClick={cancel}
        disabled={saving}
      >
        Cancel
      </Button>
    </>
  );

  const typoIn = (...fields: string[]) => fields.some((f) => typos.has(f));
  // A sign-up time that can't be read says so under its own field.
  const timeError =
    typoIn("open", "lock") && !typoIn("start", "end")
      ? undefined
      : (errors.times ?? errors.ends);
  const saysTime = (wrong: boolean) =>
    timeError && wrong ? "event-time-error" : undefined;
  const wrongEndTime = typos.has("end") || errors.ends === END_BEFORE_START;
  const wrongEndDate = !!errors.ends && errors.ends !== END_BEFORE_START;
  const years = showsYear(start.date, today) || showsYear(end.date, today);
  const line = allDay
    ? years
      ? YEARS_DAYS_LINE
      : DAYS_LINE
    : years
      ? YEARS_LINE
      : TIMES_LINE;
  const sentence =
    "dates" in built
      ? seriesSentence(built.repeat, built.dates, start.date)
      : null;
  const chosenPeople = people.filter((p) => chairIds.includes(p.id));
  // The save failed over a part this member left alone, with nothing to choose.
  const refusedOverLatest = caughtUp.length > 0 && !toChoose && !chosen;
  const alsoLatest = caughtUp.length > 0 && (
    <span className={cn("mt-3 block text-fg-muted", TYPE.small)}>
      These also show the latest:{" "}
      <PartLinks parts={caughtUp} onOpen={() => setTab("details")} />
    </span>
  );

  // Focus moves to the next row as one is chosen, so a key held a moment too
  // long would choose that one too.
  const rows = !!clash?.parts.length && (
    <ul
      className="mt-3 flex flex-col gap-3"
      onKeyDown={(e) => e.repeat && e.key === "Enter" && e.preventDefault()}
    >
      {clash.parts.map((c) => {
        const { part, typed } = c;
        const [use, keep, back] =
          c.by === "You"
            ? ["Use that", "Keep this", "Put this back"]
            : ["Use theirs", "Keep mine", "Put mine back"];
        const button = (words: string, press: () => void, id?: string) => (
          <Button
            id={id}
            size="small"
            aria-label={`${words} for ${PARTS[part].name}`}
            aria-describedby={`event-clash-said-${part}`}
            onClick={press}
          >
            {words}
          </Button>
        );
        return (
          <li key={part} className="flex flex-wrap items-center gap-2">
            <span
              id={`event-clash-said-${part}`}
              className="min-w-0 flex-[1_1_240px] wrap-anywhere"
            >
              <PartLink part={part} onOpen={() => setTab("details")} />:{" "}
              {typed ? nowHas(c) : c.said}
            </span>
            {typed ? (
              button(back, () => putBack(part, typed))
            ) : (
              <span className="flex gap-2">
                {button(
                  use,
                  () => settle(part, "theirs"),
                  `event-clash-${part}`,
                )}
                {button(keep, () => settle(part, "mine"))}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <Page
      title={saved ? "Edit event" : draft ? "Edit draft" : "New event"}
      width="list"
      sub={
        saved ? (
          series?.changedAlone && (
            <StatusLabel>Changed for this date only</StatusLabel>
          )
        ) : (
          <DraftLine save={draftSave.state} />
        )
      }
      actions={<div className="hidden gap-2 lg:flex">{buttons(false)}</div>}
    >
      <NeedsJavaScript />
      <form
        id="event-form"
        onSubmit={save}
        noValidate
        className="pb-21 lg:pb-0"
      >
        {draft && (
          <Flash variant="info" icon={FilePen} className="mb-4">
            <span className="block font-semibold">
              This is a draft. Only you can see it.
            </span>
            <span className="block">
              It saves itself. Its pictures and files stay with it until you
              create the event or discard it.
            </span>
          </Flash>
        )}
        {problems.length > 1 && !refusedOverLatest && (
          <Flash variant="danger" className="mb-4">
            <span className="block font-semibold">
              Fix {problems.length} problems before saving.
            </span>
            <ProblemList problems={problems} fieldFor={fieldOf} />
          </Flash>
        )}
        {refusedOverLatest && (
          <Flash variant="danger" className="mb-4">
            <span
              id="event-clash"
              tabIndex={-1}
              className="block font-semibold"
            >
              {CHANGED_MEANWHILE}
            </span>
            <span className="block">
              What you typed is still here.{" "}
              {caughtUp.length === 1
                ? "This now shows the latest: "
                : "These now show the latest: "}
              <PartLinks parts={caughtUp} onOpen={() => setTab("details")} />
            </span>
            {rows}
            {problems.length > 0 && (
              <ProblemList problems={problems} fieldFor={fieldOf} />
            )}
          </Flash>
        )}
        {errors[""] && (
          <Flash
            id="event-refused"
            tabIndex={-1}
            variant="danger"
            className="mb-4"
          >
            {errors[""]}
          </Flash>
        )}
        <span ref={loadedRef} hidden />
        {toChoose && (
          <Flash variant="danger" className="mb-4">
            <span
              id="event-clash"
              tabIndex={-1}
              className="block font-semibold"
            >
              {CHANGED_MEANWHILE}
            </span>
            <span className="block">
              What you typed is still here. Choose which to keep.
            </span>
            {rows}
            {alsoLatest}
          </Flash>
        )}
        {clash && !toChoose && !refusedOverLatest && (
          <Flash variant="info" className="mb-4">
            <span id="event-clash" tabIndex={-1} className="block">
              Not saved yet.
            </span>
            {rows}
            {alsoLatest}
          </Flash>
        )}
        <span role="status" className="sr-only">
          {heard}
        </span>

        {!saved && needsApproval && (
          <Flash variant="info" className="mb-4">
            <span className="block">
              An officer approves new events before they go on the calendar.
            </span>
            <span className="block">
              Until then, only you and the officers who approve events can see
              it.
            </span>
          </Flash>
        )}

        {/* The top, full width: the title and the time line. */}
        <div className="flex max-w-[640px] flex-col form-columns:max-w-none">
          <input
            id="event-title"
            aria-label="Title"
            aria-invalid={errors.title ? true : undefined}
            aria-describedby={errors.title ? "event-title-error" : undefined}
            value={title}
            onChange={(e) => edit(setTitle)(e.target.value)}
            placeholder="Add title"
            autoComplete="off"
            maxLength={200}
            className={cn(
              fieldClass(errors.title),
              "h-12 text-xl leading-7 md:h-12 lg:h-12 lg:text-2xl lg:leading-8",
            )}
          />
          {errors.title && (
            <FieldError id="event-title-error">{errors.title}</FieldError>
          )}

          <div id="event-times" className="@container mt-4">
            <div className={cn("flex flex-col gap-2", line.row)}>
              <TimeRow label="Starts" line={line}>
                <DatePicker
                  label="Start"
                  value={start.date}
                  onChange={(d) => d && moveStart({ ...start, date: d })}
                  today={today}
                  className={line.date}
                />
                {!allDay && (
                  <TimePicker
                    id="event-start-time"
                    describedBy={saysTime(typos.has("start"))}
                    label="Start time"
                    value={start.time}
                    onChange={(m) => moveStart({ ...start, time: m })}
                    onTypo={typo("start")}
                    error={typos.has("start")}
                    className={TIME_WIDTH}
                  />
                )}
              </TimeRow>
              <span className={cn("hidden text-fg-muted", line.to)}>to</span>
              <TimeRow label="Ends" line={line} reverse>
                {!allDay && (
                  <div className={TIME_WIDTH}>
                    <TimePicker
                      id="event-end-time"
                      describedBy={saysTime(wrongEndTime)}
                      label="End time"
                      value={end.time}
                      onChange={(m) => {
                        if (m !== end.time) edit(setEnd)({ ...end, time: m });
                      }}
                      onTypo={typo("end")}
                      options={endOptions(start, end)}
                      error={wrongEndTime}
                    />
                  </div>
                )}
                <DatePicker
                  id="event-end-date"
                  describedBy={saysTime(wrongEndDate)}
                  label="End"
                  value={end.date}
                  onChange={(d) => {
                    if (d && d !== end.date) edit(setEnd)({ ...end, date: d });
                  }}
                  today={today}
                  className={cn(line.date, wrongEndDate && "border-danger-fg")}
                />
              </TimeRow>
            </div>
          </div>
          {timeError && (
            <FieldError id="event-time-error">{timeError}</FieldError>
          )}
          {showZone && (
            <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
              Times are {timeZoneLabel}.
            </p>
          )}

          <div className="mt-3 flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:gap-x-6">
            <label className="flex min-h-11 items-center gap-2 md:min-h-0">
              <input
                type="checkbox"
                checked={allDay}
                onChange={(e) => {
                  edit(setAllDay)(e.target.checked);
                  // All day hides the times, and what was wrong with them.
                  dropTimeTypos();
                }}
                className="size-4 accent-[var(--accent-emphasis)]"
              />
              All day
            </label>
            <RepeatFields
              value={repeatState}
              onChange={edit(setRepeatState)}
              start={start.date}
              today={today}
              choices={repeatChoices(start.date)}
              sentence={sentence}
              error={errors.repeat}
              errorAt={"at" in built ? built.at : undefined}
              locked={saved ? (series?.words ?? "Does not repeat") : undefined}
            />
          </div>
        </div>

        <div className="mt-6 grid max-w-[640px] grid-cols-1 gap-8 form-columns:max-w-none form-columns:grid-cols-[minmax(0,1fr)_320px]">
          {/* The main column: Event details, and Find a time beside it. */}
          <div className="flex min-w-0 flex-col gap-4">
            {findTime && (
              <UnderlineTabs
                label="Event form"
                tabs={[
                  { value: "details", label: "Event details" },
                  { value: "find", label: "Find a time" },
                ]}
                value={tab}
                onChange={setTab}
              />
            )}
            {findTime && tab === "find" && (
              <FindATime
                audience={mapped.empty ? null : mapped.ids}
                who={mapped.who}
                covers={mappedCovers}
                start={start}
                end={end}
                allDay={allDay}
                firstWeek={findTime.firstWeek}
                lastWeek={findTime.lastWeek}
                timeZone={timeZone}
                onPick={pickTime}
              />
            )}
            <div
              role={findTime ? "tabpanel" : undefined}
              aria-label={findTime ? "Event details" : undefined}
              hidden={tab !== "details"}
              className="flex flex-col gap-6"
            >
              <Field id="event-location" label="Location" optional>
                {(props) => (
                  <LocationField
                    id={props.id}
                    value={locations}
                    onChange={edit(setLocations)}
                  />
                )}
              </Field>

              <div>
                <p className="font-semibold">
                  Description{" "}
                  <span className="font-normal text-fg-muted">(Optional)</span>
                </p>
                <div className="mt-2">
                  <RichTextEditor
                    key={descriptionStart.round}
                    id="event-description"
                    label="Description"
                    initialHtml={descriptionStart.html}
                    onChange={(html) => {
                      // The editor reports its empty state when it's focused,
                      // which is no change.
                      if (html === description) return;
                      if (noContent(html) && noContent(description)) return;
                      edit(setDescription)(html);
                    }}
                    placeholder="What to bring, where to meet, who to ask."
                    uploadImage={uploadImage}
                    readPreview={linkPreview}
                  />
                </div>
              </div>

              <EventFilesField
                eventId={eventId}
                saved={files}
                uploadSettings={uploadSettings}
                onChange={edit(setNewFiles)}
                startWith={draft?.form.added}
                onAdded={setAddedFiles}
              />

              <section className="flex flex-col gap-6">
                <h2 className={TYPE.sectionTitle}>Credit</h2>
                {/* Without carpools nobody drives. What the event gives its drivers is still sent, so it's kept. */}
                {LISTS.filter(
                  (list) => carpools || list.key !== "driverCredit",
                ).map((list) => (
                  <CreditList
                    key={list.key}
                    list={list}
                    rows={lists[list.key]}
                    saved={saved ? opened[list.key] : []}
                    onChange={(rows) => setRows(list.key, rows)}
                    onAdd={(field) => (toFocus.current = field)}
                    requirements={requirements}
                    postable={offerMain ? postable : undefined}
                    errors={errors}
                  />
                ))}
                {errors.attendCredit && (
                  <FieldError id="attendCredit-error">
                    {errors.attendCredit}
                  </FieldError>
                )}
                {chairCredit && (
                  <ChairCreditList
                    rows={chairRows}
                    saved={saved ? opened.chairCredits : []}
                    onChange={(rows) => {
                      setChairRows(rows);
                      setChanged(true);
                    }}
                    onAdd={(field) => (toFocus.current = field)}
                    chairs={chosenPeople}
                    choices={chairCredit}
                    date={start.date}
                    gone={goneChairs}
                    errors={errors}
                  />
                )}
              </section>

              {checkIn && (
                <CheckInFields
                  times={times}
                  opens={checkInOpens}
                  closes={checkInCloses}
                  onOpens={edit(setCheckInOpens)}
                  onCloses={edit(setChosenCloses)}
                  typed={
                    typedCodeAllowed
                      ? {
                          checked: offersTyped,
                          locations,
                          onChange: edit(setChosenTyped),
                        }
                      : null
                  }
                  errors={errors}
                />
              )}

              {linked && (
                <LinkedEventsField
                  value={{
                    here: linked.here,
                    linkId: linked.set?.linkId ?? null,
                    parts: linkedParts,
                    // A set of one is this event alone, which they're editing.
                    changeable: linked.set?.changeable ?? true,
                  }}
                  saved={linked.set?.parts ?? []}
                  title={title}
                  choices={linked.choices}
                  onChange={edit(setLinkedParts)}
                />
              )}
            </div>
          </div>

          {/* The right column (desktop); after the details elsewhere. */}
          <div className="flex min-w-0 flex-col gap-8">
            <section className="flex flex-col gap-4">
              <h2 className={TYPE.sectionTitle}>
                Visibility and sign-up access
              </h2>
              {saved && calendarOptions.length <= 1 ? (
                <div>
                  <p className="font-semibold">Calendar</p>
                  <p className="mt-1">
                    {calendar === "main"
                      ? (mainRequirement?.name ?? "Main requirement's calendar")
                      : picked?.name}
                  </p>
                  {calendarLines && (
                    <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
                      {calendarLines}
                    </p>
                  )}
                </div>
              ) : (
                <Field
                  id="event-calendar"
                  label="Calendar"
                  below={calendarLines || undefined}
                  error={errors.calendar}
                >
                  {(props) => (
                    <Select
                      {...props}
                      value={calendar}
                      onChange={(v) => {
                        setCalendar(v);
                        setChoseEveryone(false);
                        setChanged(true);
                      }}
                      options={calendarOptions}
                      error={errors.calendar}
                    />
                  )}
                </Field>
              )}
              <Field
                id="event-whoCanSee"
                label="Visibility"
                below={
                  <>
                    {seeSome && (
                      <span className="block">
                        Only the account types, groups and positions you choose.
                      </span>
                    )}
                    {outsideLine && (
                      <span className="mt-2 flex items-start gap-1.5 text-attention-fg">
                        <CircleAlert
                          aria-hidden
                          className="mt-0.5 size-4 shrink-0"
                        />
                        <span>{outsideLine}</span>
                      </span>
                    )}
                  </>
                }
                error={errors.whoCanSee}
              >
                {(props) => (
                  <Select
                    {...props}
                    value={seeSome ? "some" : "everyone"}
                    onChange={(v) => {
                      setSeeSome(v === "some");
                      setChoseEveryone(v === "everyone");
                      setChanged(true);
                    }}
                    options={[
                      { value: "everyone", label: "Everyone in the chapter" },
                      { value: "some", label: "Only some people" },
                    ]}
                    error={errors.whoCanSee}
                  />
                )}
              </Field>
              {seeSome && (
                <div>
                  <MemberPicker
                    members={audienceChoices}
                    chosen={seeIds}
                    onChange={edit(setSeeIds)}
                    label="Visibility: account types, groups and positions"
                    title="Visibility"
                    placeholder="Search account types, groups and positions"
                    chosenDetail
                  />
                  <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                    Covers {plural(seeCovers)}
                  </p>
                </div>
              )}
              <Field
                id="event-whoCanSignUp"
                label="Sign-up access"
                below={
                  signSome
                    ? "Others can see the event but can't sign up."
                    : seeSome
                      ? undefined
                      : `Covers ${plural(seeCovers)}.`
                }
                // Or on the choice that's outside who can see it.
                error={outsideFirst ? undefined : errors.whoCanSignUp}
              >
                {(props) => (
                  <Select
                    {...props}
                    value={signSome ? "some" : "everyone"}
                    onChange={(v) => {
                      setSignSome(v === "some");
                      setChanged(true);
                    }}
                    options={[
                      { value: "everyone", label: "Everyone who can see it" },
                      { value: "some", label: "Only some people" },
                    ]}
                    error={outsideFirst ? undefined : errors.whoCanSignUp}
                  />
                )}
              </Field>
              {signSome && (
                <div>
                  <MemberPicker
                    members={audienceChoices}
                    chosen={signIds}
                    onChange={edit(setSignIds)}
                    label="Sign-up access: account types, groups and positions"
                    title="Sign-up access"
                    placeholder="Search account types, groups and positions"
                    chosenDetail
                    errors={outside}
                  />
                  {signIds.length > 0 && (
                    <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                      Covers {plural(reached(reach, toAudience(signIds)).size)}
                    </p>
                  )}
                </div>
              )}
            </section>

            <section className="flex flex-col gap-4">
              <h2 className={TYPE.sectionTitle}>Organiser and chairs</h2>
              <Field id="event-organiser" label="Organiser">
                {(props) => (
                  <PickOne
                    id={props.id}
                    items={people}
                    value={organiserId}
                    onChange={edit(setOrganiserId)}
                    label="Organiser"
                    title="Organiser"
                    describedBy={props["aria-describedby"]}
                  />
                )}
              </Field>
              <Field
                id="event-chairs"
                label="Event chairs"
                optional
                hint={whatChairsDo({ chairsCanEdit, checkIn, guests })}
              >
                {() => (
                  <div id="event-chairs-field">
                    <MemberPicker
                      members={people}
                      chosen={chosenPeople.map((p) => p.id)}
                      onChange={changeChairs}
                      label="Event chairs"
                      title="Event chairs"
                    />
                  </div>
                )}
              </Field>
              <div>
                <label className="flex min-h-11 items-start gap-2 md:min-h-0">
                  <input
                    id="event-volunteer"
                    type="checkbox"
                    checked={volunteer}
                    onChange={(e) => edit(setVolunteer)(e.target.checked)}
                    aria-describedby="event-volunteer-hint"
                    className="mt-[3px] size-4 shrink-0 accent-[var(--accent-emphasis)]"
                  />
                  <span>
                    <span className="block">
                      Let members volunteer to chair
                    </span>
                    <span
                      id="event-volunteer-hint"
                      className={cn("block text-fg-muted", TYPE.small)}
                    >
                      Members who can sign up see a Volunteer to chair button.
                    </span>
                  </span>
                </label>
                {volunteer && (
                  <div className="mt-2 flex items-center gap-2 pl-6">
                    <span id="event-volunteer-up-to">Up to</span>
                    <label className={cn(fieldTap, "w-16")}>
                      <input
                        id="event-volunteerChairs"
                        aria-labelledby="event-volunteer-up-to event-volunteerChairs event-volunteer-chairs"
                        aria-invalid={errors.volunteerChairs ? true : undefined}
                        aria-describedby={
                          errors.volunteerChairs &&
                          "event-volunteerChairs-error"
                        }
                        value={volunteerChairs}
                        onChange={(e) =>
                          edit(setVolunteerChairs)(e.target.value)
                        }
                        inputMode="numeric"
                        autoComplete="off"
                        className={cn(
                          fieldClass(errors.volunteerChairs),
                          "px-2",
                        )}
                      />
                    </label>
                    <span id="event-volunteer-chairs">chairs.</span>
                  </div>
                )}
                {errors.volunteerChairs && (
                  <div className="pl-6">
                    <FieldError id="event-volunteerChairs-error">
                      {errors.volunteerChairs}
                    </FieldError>
                  </div>
                )}
              </div>
            </section>

            <section className="flex flex-col gap-4">
              <h2 className={TYPE.sectionTitle}>Sign-up limit and lock</h2>
              <Field
                id="event-attendanceLimit"
                label="Attendance limit"
                optional
                hint={`${guests ? "Guests count toward it. " : ""}When it's full, members join the waiting list.`}
                error={errors.attendanceLimit}
              >
                {(props) => (
                  <div className="relative w-[136px]">
                    <input
                      {...props}
                      value={attendanceLimit}
                      onChange={(e) => edit(setAttendanceLimit)(e.target.value)}
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="No limit"
                      className={cn(
                        fieldClass(errors.attendanceLimit),
                        "px-2 pr-16",
                      )}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-fg-muted">
                      people
                    </span>
                  </div>
                )}
              </Field>
              <DateAndTime
                id="event-signUps"
                timeId={TIME_FIELDS.open}
                label="Sign-ups open"
                optional
                hint="Leave empty to open sign-ups when you save."
                value={signUpsOpen}
                onChange={edit(setSignUpsOpen)}
                onTypo={typo("open")}
                bad={typos.has("open")}
                today={today}
              />
              <DateAndTime
                timeId={TIME_FIELDS.lock}
                label="Sign-ups lock"
                hint="After this, members can't sign up or cancel. You can still change the list."
                value={signUpsLock}
                onChange={(next) => {
                  // The time field reports its value on every blur.
                  if (
                    next.date !== signUpsLock.date ||
                    next.time !== signUpsLock.time
                  )
                    edit(setSignUpsLock)(next);
                }}
                onTypo={typo("lock")}
                bad={typos.has("lock")}
                today={today}
              />
            </section>

            {chat && (
              <section className="flex flex-col gap-3">
                <h2 className={TYPE.sectionTitle}>Event chat</h2>
                {chat.made ? (
                  <p>This event has a chat.</p>
                ) : (
                  <>
                    <div>
                      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 lg:min-h-0">
                        Make a chat for this event
                        <Switch
                          aria-describedby="event-chat-hint"
                          checked={makeChat}
                          onCheckedChange={edit(setMakeChat)}
                        />
                      </label>
                      <p
                        id="event-chat-hint"
                        className={cn("mt-1 text-fg-muted", TYPE.small)}
                      >
                        Optional for people who sign up. Cancelling a sign-up
                        removes them.
                      </p>
                    </div>
                    {makeChat && repeats && chat.canShare && (
                      <RadioGroup
                        label="Chats for a repeating event"
                        hideLabel
                        value={chatEach ? "each" : "one"}
                        onChange={(v) => edit(setChatEach)(v === "each")}
                        options={[
                          { value: "one", label: "One chat for all the dates" },
                          { value: "each", label: "A chat for each date" },
                        ]}
                      />
                    )}
                  </>
                )}
              </section>
            )}

            <section className="flex flex-col gap-4">
              <h2 className={TYPE.sectionTitle}>Reminder</h2>
              <Field
                id="event-reminder"
                label="Reminder"
                below={
                  REMINDER_CHOICES.find((c) => c.value === reminder)!
                    .description
                }
                error={errors.reminder}
              >
                {(props) => (
                  <Select
                    {...props}
                    value={reminder}
                    onChange={(v) => edit(setReminder)(v as EventReminder)}
                    options={REMINDER_CHOICES.map((c) => ({
                      value: c.value,
                      label: c.label,
                      description: c.description,
                    }))}
                    error={errors.reminder}
                    className="md:max-w-80"
                  />
                )}
              </Field>
              {goesOut && (
                <div className={cn("flex flex-col gap-1", TYPE.small)}>
                  <p
                    className={cn(
                      "flex items-start gap-1.5",
                      goesOut.passed ? "text-attention-fg" : "text-fg-muted",
                    )}
                  >
                    {goesOut.passed && (
                      <CircleAlert
                        aria-hidden
                        className="mt-0.5 size-4 shrink-0"
                      />
                    )}
                    <span>{goesOut.text}</span>
                  </p>
                  {goesOut.note && (
                    <p className="text-fg-muted">{goesOut.note}</p>
                  )}
                </div>
              )}
            </section>
          </div>

          {!saved && draftSave.state.savedAt && (
            <div className="flex flex-wrap gap-2 border-t border-border-muted pt-6 lg:col-start-1">
              <Button
                variant="danger-outline"
                onClick={() => setDiscarding(newId)}
              >
                <Trash2 aria-hidden />
                Discard draft…
              </Button>
            </div>
          )}
          {saved && (!saved.suggestion || saved.suggestion.mine) && (
            <div className="flex flex-wrap gap-2 border-t border-border-muted pt-6 lg:col-start-1">
              <LifecycleButtons
                event={{
                  id: saved.id,
                  day: format(day(initial.start.date), "EEE, MMM d"),
                  inSeries: series !== null,
                  cancelled: saved.cancelled,
                  cancellable: saved.cancellable,
                  deletable: saved.deletable,
                  suggested: saved.suggestion !== null,
                }}
              />
            </div>
          )}
        </div>
        <div
          data-bottom-bar
          className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
        >
          {buttons(true)}
        </div>

        <DiscardDraftDialog
          id={discarding}
          onClose={() => setDiscarding(null)}
          before={draftSave.stop}
          failed={draftSave.resume}
          onDiscarded={() => {
            setChanged(false);
            setDiscarding(null);
            toast.success("Draft discarded.");
            router.push("/events");
          }}
        />
        <Dialog open={askingOutside} onOpenChange={setAskingOutside}>
          <DialogContent
            title={`Let people outside the chapter see ${shownDates.several ? "these events" : (shownDates.named ?? "this event")}?`}
            description={
              shownDates.several
                ? `The title, time, place and description of ${shownDates.several} dates go on the chapter's public Google calendar. Until now, only some people could see them.`
                : "Its title, time, place and description go on the chapter's public Google calendar. Until now, only some people could see it."
            }
            footer={
              <>
                <DialogClose asChild>
                  <Button>Cancel</Button>
                </DialogClose>
                <Button
                  variant="primary"
                  onClick={() => {
                    setAskingOutside(false);
                    void checkLeftOut();
                  }}
                >
                  Save and show outside the chapter
                </Button>
              </>
            }
          />
        </Dialog>

        <Dialog
          open={confirming !== null}
          onOpenChange={(open) => !open && setConfirming(null)}
        >
          <DialogContent
            title="Save these changes?"
            description={
              confirming &&
              (confirming.length === 1
                ? "1 person on the list isn't in the new audience. They keep their spot unless you take them off the list."
                : `${confirming.length} people on the list aren't in the new audience. They keep their spot unless you take them off the list.`)
            }
            footer={
              <>
                <DialogClose asChild>
                  <Button>Cancel</Button>
                </DialogClose>
                <Button variant="primary" onClick={() => void confirmed()}>
                  Save changes
                </Button>
              </>
            }
          >
            <ul className="overflow-hidden rounded-md border border-border-default">
              {confirming?.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center gap-3 border-border-muted px-4 py-3 not-first:border-t"
                >
                  <MemberAvatar initials={p.initials} size={32} />
                  <span className="min-w-0">
                    <span className={cn(TYPE.itemTitle, "block truncate")}>
                      {p.name}
                    </span>
                    {p.accountType && (
                      <span className={cn("block text-fg-muted", TYPE.small)}>
                        {p.accountType}
                      </span>
                    )}
                    {series && applyTo !== "this" && (
                      <span className={cn("block text-fg-muted", TYPE.small)}>
                        {reachedDates(p)}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </DialogContent>
        </Dialog>

        <Dialog open={asking} onOpenChange={setAsking}>
          <DialogContent
            title="Change which events?"
            footer={
              <>
                <DialogClose asChild>
                  <Button>Cancel</Button>
                </DialogClose>
                <Button
                  variant="primary"
                  onClick={() => {
                    setAsking(false);
                    void carryOn();
                  }}
                >
                  Save changes
                </Button>
              </>
            }
          >
            <RadioGroup
              hideLabel
              label="Change which events?"
              value={applyTo}
              onChange={setApplyTo}
              options={[
                {
                  value: "this",
                  label: "This event",
                  hint: `Only ${format(day(initial.start.date), "EEE, MMM d")} changes.`,
                },
                {
                  value: "following",
                  label: "This and following events",
                  hint: `${format(day(initial.start.date), "EEE, MMM d")} and every date after it.`,
                },
                {
                  value: "all",
                  label: "All events",
                  hint: "Every date in the series.",
                },
              ]}
            />
          </DialogContent>
        </Dialog>

        {question}
      </form>
    </Page>
  );
}

/** The time line's classes. */
type Line = {
  row: string;
  to: string;
  label: string;
  fields: string;
  date: string;
};

/** On one row, on tablets and desktop, while both dates and times fit. */
const TIMES_LINE: Line = {
  row: "md:@min-[34rem]:flex-row md:@min-[34rem]:items-center",
  to: "md:@min-[34rem]:block",
  label: "md:@min-[34rem]:hidden",
  fields: "md:@min-[34rem]:flex-row",
  date: "md:@min-[34rem]:w-34",
};

/** The same, with the year beside a date that isn't this year's. */
const YEARS_LINE: Line = {
  row: "md:@min-[38rem]:flex-row md:@min-[38rem]:items-center",
  to: "md:@min-[38rem]:block",
  label: "md:@min-[38rem]:hidden",
  fields: "md:@min-[38rem]:flex-row",
  date: "md:@min-[38rem]:w-auto md:@min-[38rem]:min-w-34",
};

/** An all-day event's, which has only the dates to fit. */
const DAYS_LINE: Line = {
  row: "md:@min-[19.5rem]:flex-row md:@min-[19.5rem]:items-center",
  to: "md:@min-[19.5rem]:block",
  label: "md:@min-[19.5rem]:hidden",
  fields: "md:@min-[19.5rem]:flex-row",
  date: "md:@min-[19.5rem]:w-34",
};

const YEARS_DAYS_LINE: Line = {
  row: "md:@min-[23rem]:flex-row md:@min-[23rem]:items-center",
  to: "md:@min-[23rem]:block",
  label: "md:@min-[23rem]:hidden",
  fields: "md:@min-[23rem]:flex-row",
  date: "md:@min-[23rem]:w-auto md:@min-[23rem]:min-w-34",
};

const TIME_WIDTH = "w-28 shrink-0 @max-[14.75rem]:w-full";

/**
 * One half of the time line. Until the line fits on one row, it's a row with
 * its "Starts" or "Ends" label; with too little room the label goes above the
 * fields, then the time under the date.
 */
function TimeRow({
  label,
  line,
  reverse = false,
  children,
}: {
  label: string;
  line: Line;
  /**
   * The end's fields are time first ("to 3:00 PM, Thu, Mar 18"); on two rows
   * the date is first, as in the start's.
   */
  reverse?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 @max-[18rem]:flex-col @max-[18rem]:items-stretch @max-[18rem]:gap-1">
      <span
        className={cn("w-11 shrink-0 text-fg-muted", line.label, TYPE.small)}
      >
        {label}
      </span>
      {reverse ? (
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-row-reverse items-center gap-2 @max-[14.75rem]:flex-col-reverse @max-[14.75rem]:items-stretch",
            line.fields,
          )}
        >
          {children}
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2 @max-[14.75rem]:flex-col @max-[14.75rem]:items-stretch">
          {children}
        </div>
      )}
    </div>
  );
}

/** A part's name, as a link to its field on Event details. */
function PartLink({ part, onOpen }: { part: EventPart; onOpen: () => void }) {
  const { name, at } = PARTS[part];
  return (
    <a
      href={`#${at}`}
      onClick={(e) => {
        e.preventDefault();
        // Drawn first, since a field on a tab that's hidden can't take focus.
        flushSync(onOpen);
        focusField(at);
      }}
      className="underline"
    >
      {name}
    </a>
  );
}

/** Several of them, "Date and time, Check-in". */
function PartLinks({
  parts,
  onOpen,
}: {
  parts: EventPart[];
  onOpen: () => void;
}) {
  return parts.map((part, i) => (
    <Fragment key={part}>
      {i > 0 && ", "}
      <PartLink part={part} onOpen={onOpen} />
    </Fragment>
  ));
}

/** Each problem as a link to its field. */
function ProblemList({
  problems,
  fieldFor,
}: {
  problems: [string, string][];
  fieldFor: FieldFor;
}) {
  return (
    <ul className="mt-1 list-disc pl-5">
      {problems.map(([key, message]) => (
        <li key={key}>
          <a
            href={`#${fieldFor(key, message)}`}
            className="inline-block py-3 underline md:py-0.5"
          >
            {message}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** A date field filling the row and a time field, under it when both don't fit, for sign-ups opening and locking. */
function DateAndTime({
  id,
  timeId,
  label,
  optional = false,
  hint,
  value,
  onChange,
  onTypo,
  bad,
  today,
}: {
  id?: string;
  timeId: string;
  label: string;
  optional?: boolean;
  hint: string;
  value: When;
  onChange: (v: When) => void;
  onTypo: (bad: boolean) => void;
  bad: boolean;
  today: string;
}) {
  const hintId = useId();
  return (
    <div
      id={id}
      role="group"
      aria-labelledby={`${hintId}-label`}
      aria-describedby={hintId}
    >
      <p id={`${hintId}-label`} className="font-semibold">
        {label}
        {optional && (
          <span className="font-normal text-fg-muted"> (Optional)</span>
        )}
      </p>
      <p id={hintId} className={cn("mt-1 text-fg-muted", TYPE.small)}>
        {hint}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <DatePicker
          label={label}
          value={value.date}
          onChange={(date) =>
            onChange(
              date
                ? { date, time: value.time ?? 17 * 60 }
                : { date, time: null },
            )
          }
          today={today}
          className="min-w-29 flex-1 grow-9999"
        />
        <TimePicker
          id={timeId}
          describedBy={bad ? `${hintId}-error` : undefined}
          label={`${label} time`}
          value={value.time}
          onChange={(time) => {
            if (time !== value.time) {
              onChange({ date: value.date || today, time });
            }
          }}
          onTypo={onTypo}
          error={bad}
          className="w-28 shrink-0 grow"
        />
      </div>
      {bad && <FieldError id={`${hintId}-error`}>{TIME_TYPO}</FieldError>}
    </div>
  );
}

/** Ties a field in a row to the row's error, while the field has one. */
const saysWhy = (error: string | undefined, id: string) =>
  error ? ({ "aria-invalid": true, "aria-describedby": id } as const) : {};

/** One credit list: its rows (requirement, amount, x) and "Add credit". */
function CreditList({
  list,
  rows,
  saved,
  onChange,
  onAdd,
  requirements,
  postable,
  errors,
}: {
  list: (typeof LISTS)[number];
  rows: Row[];
  /** The event's rows as saved; none for a new event. */
  saved: Row[];
  onChange: (rows: Row[]) => void;
  /** Called with the new row's requirement field, to focus it. */
  onAdd: (fieldId: string) => void;
  requirements: Requirement[];
  /** The requirements whose calendars they can add events to, while the main one decides the calendar. */
  postable?: ReadonlySet<string>;
  errors: Errors;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useKeptRows(box, {
    label: list.label,
    rows,
    saved,
    nameOf: creditName,
    // A requirement kept may no longer be offered.
    onRestore: (kept) =>
      onChange(
        kept.map((r) =>
          requirements.some((q) => q.id === r.requirementId)
            ? r
            : { ...r, requirementId: "" },
        ),
      ),
  });
  const options = requirements.map((r) => ({ value: r.id, label: r.name }));
  // The main requirement's: those whose calendars they can add events to
  // first, then the others, which still give credit on a chapter calendar.
  const mainOptions = postable
    ? [
        ...options.filter((o) => postable.has(o.value)),
        ...options
          .filter((o) => !postable.has(o.value))
          .map((o) => ({
            ...o,
            description: "You can't add events to its calendar",
          })),
      ]
    : options;
  return (
    <div
      ref={box}
      id={`event-${list.key}`}
      role="group"
      aria-labelledby={`${id}-label`}
      aria-describedby={errors[list.key] && `${list.key}-error`}
    >
      <p className="font-semibold">
        <span id={`${id}-label`}>{list.label}</span>
        {"optional" in list && (
          <span className="font-normal text-fg-muted"> (Optional)</span>
        )}
      </p>
      <p className={cn("mt-1 text-fg-muted", TYPE.small)}>{list.hint}</p>
      {rows.length > 0 && (
        <ul className="mt-2 flex flex-col gap-2">
          {rows.map((row, i) => {
            const main = list.key === "attendCredit" && i === 0;
            const requirement = requirements.find(
              (r) => r.id === row.requirementId,
            );
            const unit =
              requirement?.kind === "hours"
                ? "hours"
                : requirement?.kind === "percentage"
                  ? "events"
                  : "";
            const pick = errors[`${list.key}.${i}.requirementId`];
            const amount = errors[`${list.key}.${i}.credit`];
            const set = (patch: Partial<Row>) =>
              onChange(
                rows.map((r) => (r.key === row.key ? { ...r, ...patch } : r)),
              );
            return (
              <li key={row.key}>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-20 flex-1">
                    <Select
                      id={`credit-${list.key}-${i}-requirementId`}
                      aria-label="Requirement"
                      value={row.requirementId}
                      onChange={(v) => set({ requirementId: v })}
                      options={main ? mainOptions : options}
                      placeholder="Choose a requirement"
                      error={pick}
                      {...saysWhy(pick, `credit-${list.key}-${i}-error`)}
                    />
                  </div>
                  <div className="relative w-[136px] shrink-0">
                    <label className={fieldTap}>
                      <input
                        id={`credit-${list.key}-${i}-credit`}
                        aria-label="Credit"
                        {...saysWhy(amount, `credit-${list.key}-${i}-error`)}
                        value={row.credit}
                        onChange={(e) => set({ credit: e.target.value })}
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={20}
                        className={cn(
                          fieldClass(amount),
                          "px-2",
                          unit && "pr-14",
                        )}
                      />
                    </label>
                    {unit && (
                      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-fg-muted">
                        {unit}
                      </span>
                    )}
                  </div>
                  {main ? (
                    <span
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center text-fg-muted md:size-10 lg:size-8",
                        TYPE.small,
                      )}
                    >
                      Main
                    </span>
                  ) : (
                    <Button
                      variant="invisible"
                      size="icon"
                      aria-label={`Remove ${requirement?.name ?? "credit"}`}
                      onClick={() =>
                        onChange(rows.filter((r) => r.key !== row.key))
                      }
                    >
                      <X aria-hidden className="text-fg-muted" />
                    </Button>
                  )}
                </div>
                {(pick || amount) && (
                  <FieldError id={`credit-${list.key}-${i}-error`}>
                    {[pick, amount].filter(Boolean).join(" ")}
                  </FieldError>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Button
        variant="invisible"
        className="mt-2"
        onClick={() => {
          onAdd(`credit-${list.key}-${rows.length}-requirementId`);
          onChange([
            ...rows,
            { key: crypto.randomUUID(), requirementId: "", credit: "" },
          ]);
        }}
      >
        <Plus aria-hidden />
        Add credit
      </Button>
    </div>
  );
}

/** Extra credit for chairs: a chair, a requirement and an amount on each row. */
function ChairCreditList({
  rows,
  saved,
  onChange,
  onAdd,
  chairs,
  choices,
  date,
  gone,
  errors,
}: {
  rows: ChairRow[];
  /** The event's rows as saved; none for a new event. */
  saved: ChairRow[];
  onChange: (rows: ChairRow[]) => void;
  /** Called with the new row's first empty field, to focus it. */
  onAdd: (fieldId: string) => void;
  chairs: PickableMember[];
  choices: ChairCreditChoices;
  /** The event's date, which decides the term its credit counts toward. */
  date: string;
  /** Names of chairs taken off whose chair credit went with them. */
  gone: string[];
  errors: Errors;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useKeptRows(box, {
    label: "Extra credit for chairs",
    rows,
    saved,
    nameOf: chairCreditName,
    // A chair or requirement kept may no longer be offered.
    onRestore: (kept) =>
      onChange(
        kept.map((r) => ({
          ...r,
          memberId: chairs.some((c) => c.id === r.memberId) ? r.memberId : "",
          requirementId: choices.requirements.some(
            (q) => q.id === r.requirementId,
          )
            ? r.requirementId
            : "",
        })),
      ),
  });
  const term = termOn(choices.terms, date);
  const usable = choices.requirements.filter(
    (r) => !chairCreditBlocked(r, term),
  );
  const blocked = choices.requirements.filter((r) =>
    chairCreditBlocked(r, term),
  );
  const requirementOptions = [
    ...usable.map((r) => ({ value: r.id, label: r.name })),
    ...blocked.map((r, i) => ({
      value: r.id,
      label: r.name,
      description: chairCreditBlocked(r, term)!,
      disabled: true,
      dividerBefore: i === 0 && usable.length > 0,
    })),
  ];
  const chairOptions = chairs.map((c) => ({ value: c.id, label: c.name }));
  return (
    <div ref={box} role="group" aria-labelledby={`${id}-label`}>
      <p className="font-semibold">
        <span id={`${id}-label`}>Extra credit for chairs</span>
        <span className="font-normal text-fg-muted"> (Optional)</span>
      </p>
      <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
        Added to the chosen chairs&apos; attendance credit when the event
        closes.
      </p>
      {chairs.length === 0 ? (
        <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
          Add chairs under Organiser and chairs first.
        </p>
      ) : (
        rows.length > 0 && (
          <ul className="mt-2 flex flex-col gap-4 md:gap-2">
            {rows.map((row, i) => {
              const requirement = choices.requirements.find(
                (r) => r.id === row.requirementId,
              );
              const chair = chairs.find((c) => c.id === row.memberId);
              const unit = requirement?.kind === "hours" ? "hours" : "";
              const field = `chairCredits.${i}`;
              const who = errors[`${field}.memberId`];
              const pick = errors[`${field}.requirementId`];
              const amount = errors[`${field}.credit`];
              const set = (patch: Partial<ChairRow>) =>
                onChange(
                  rows.map((r) => (r.key === row.key ? { ...r, ...patch } : r)),
                );
              return (
                <li key={row.key}>
                  <div className="flex flex-col gap-2 md:flex-row md:items-center">
                    <div className="md:w-[160px] md:shrink-0">
                      <Select
                        id={`credit-chairCredits-${i}-memberId`}
                        aria-label="Chair"
                        value={row.memberId}
                        onChange={(v) => set({ memberId: v })}
                        options={chairOptions}
                        placeholder="Choose a chair"
                        error={who}
                        {...saysWhy(who, `credit-chairCredits-${i}-error`)}
                      />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <div className="min-w-20 flex-1">
                        <Select
                          id={`credit-chairCredits-${i}-requirementId`}
                          aria-label="Requirement"
                          value={row.requirementId}
                          onChange={(v) => set({ requirementId: v })}
                          options={requirementOptions}
                          placeholder="Choose a requirement"
                          error={pick}
                          {...saysWhy(pick, `credit-chairCredits-${i}-error`)}
                        />
                      </div>
                      <div className="relative w-[136px] shrink-0">
                        <label className={fieldTap}>
                          <input
                            id={`credit-chairCredits-${i}-credit`}
                            aria-label="Credit"
                            {...saysWhy(
                              amount,
                              `credit-chairCredits-${i}-error`,
                            )}
                            value={row.credit}
                            onChange={(e) => set({ credit: e.target.value })}
                            inputMode="decimal"
                            autoComplete="off"
                            maxLength={20}
                            className={cn(
                              fieldClass(amount),
                              "px-2",
                              unit && "pr-14",
                            )}
                          />
                        </label>
                        {unit && (
                          <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-fg-muted">
                            {unit}
                          </span>
                        )}
                      </div>
                      <Button
                        variant="invisible"
                        size="icon"
                        aria-label={
                          chair && requirement
                            ? `Remove ${chair.name}'s ${requirement.name} credit`
                            : "Remove chair credit"
                        }
                        onClick={() =>
                          onChange(rows.filter((r) => r.key !== row.key))
                        }
                      >
                        <X aria-hidden className="text-fg-muted" />
                      </Button>
                    </div>
                  </div>
                  {(who || pick || amount) && (
                    <FieldError id={`credit-chairCredits-${i}-error`}>
                      {[who, pick, amount].filter(Boolean).join(" ")}
                    </FieldError>
                  )}
                </li>
              );
            })}
          </ul>
        )
      )}
      {gone.map((name) => (
        <p key={name} className={cn("mt-2 text-fg-muted", TYPE.small)}>
          {name}&apos;s chair credit went with them.
        </p>
      ))}
      {chairs.length > 0 && (
        <Button
          variant="invisible"
          className="mt-2"
          onClick={() => {
            const memberId = rows.at(-1)?.memberId ?? "";
            onAdd(
              `credit-chairCredits-${rows.length}-${memberId ? "requirementId" : "memberId"}`,
            );
            onChange([
              ...rows,
              {
                key: crypto.randomUUID(),
                memberId,
                requirementId: "",
                credit: "",
              },
            ]);
          }}
        >
          <Plus aria-hidden />
          Add chair credit
        </Button>
      )}
    </div>
  );
}
