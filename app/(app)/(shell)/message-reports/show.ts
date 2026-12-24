import { REASONS } from "@/lib/messages/report-reasons";
import { now } from "@/server/clock";
import type {
  ReportPerson,
  ReportRow,
  ReportView,
  SendingOffRow,
} from "@/server/message-reports";
import { detailOf } from "../messages/files/choose";
import { clockTime, dayName, people, some } from "../messages/words";

// Reports in the words and times the pages show.

export type Person = Pick<
  ReportPerson,
  "id" | "name" | "initials" | "photoUrl"
>;

const personOf = ({ id, name, initials, photoUrl }: ReportPerson): Person => ({
  id,
  name,
  initials,
  photoUrl,
});

/** "Today, 1:10 PM", "Mon, Mar 15, 1:10 PM". */
const moment = (at: Date, timeZone: string) =>
  `${dayName(at.getTime(), now().getTime(), timeZone)}, ${clockTime(at.getTime(), timeZone)}`;

/** "Mar 15, 2027". */
const dateWithYear = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(at);

/** In a sentence: "today", "yesterday", "Mon, Mar 15". */
function dayInWords(at: Date, timeZone: string): string {
  const day = dayName(at.getTime(), now().getTime(), timeZone);
  return day === "Today" || day === "Yesterday" ? day.toLowerCase() : day;
}

export type ShownRow = {
  id: string;
  title: string;
  /** Null for a report about a group. */
  person: Person | null;
  line: string;
  /** Who closed it, and what was done. */
  closed: string | null;
};

export const showRow = (row: ReportRow, timeZone: string): ShownRow => ({
  id: row.id,
  title: row.reported?.name ?? `Group: ${row.groupName ?? "no name"}`,
  person: row.reported && personOf(row.reported),
  line: [
    REASONS[row.reason],
    `Reported by ${row.reporter.name}`,
    moment(row.createdAt, timeZone),
  ].join(" · "),
  closed:
    row.closedBy &&
    `Closed by ${row.closedBy.name}${row.closingNote ? `: ${row.closingNote}` : ""}`,
});

export type ShownOff = Person & {
  id: string;
  firstName: string;
  /** Who and since when, so one turned off again is another row. */
  key: string;
  line: string;
};

/** With the year always: it can be longer than one. */
export const showOff = (
  { member, since, by }: SendingOffRow,
  timeZone: string,
): ShownOff => ({
  ...personOf(member),
  id: member.id,
  firstName: member.firstName,
  key: `${member.id} ${since.toISOString()}`,
  line: `Off since ${dateWithYear(since, timeZone)} · Turned off by ${by.name}`,
});

export type ShownFile = {
  id: string;
  name: string;
  /** "PDF · 240 KB". */
  detail: string;
};

export type ShownMessage = {
  id: string;
  from: Person;
  /** "12:58 PM", "12:58 PM · Edited". */
  time: string;
  text: string;
  /** What it said before each edit, oldest first. */
  earlier: string[];
  /** A poll's options; its question is the text. */
  options: string[];
  event: boolean;
  /** The ids of its photos, which stay hidden until they're chosen. */
  photos: string[];
  files: ShownFile[];
  reported: boolean;
};

export type ShownReport = {
  id: string;
  title: string;
  group: boolean;
  reason: string;
  reporter: { id: string | null; name: string; firstName: string };
  when: string;
  where: { text: string; label: string } | null;
  note: string | null;
  days: { day: string; messages: ShownMessage[] }[];
  details: {
    label: string;
    value: string | null;
    /** The photo's id, when it had one. */
    photo: string | null;
    set: string | null;
  }[];
  deletesOn: string;
  closed: { by: string; note: string | null } | null;
  removed: string | null;
  canRemove: boolean;
  /** Whose sending can be turned off, and since when it is. */
  about: { id: string; name: string; firstName: string; off: string | null }[];
};

const DETAILS = {
  name: "Name",
  photo: "Photo",
  description: "Description",
} as const;

function whereOf({ kind, chat }: ReportView): ShownReport["where"] {
  if (!chat) return null;
  if (kind === "group")
    return { text: people(chat.people.length), label: "In the group" };
  const label = "Where it was said";
  if (chat.kind === "direct") return { text: "Chat with one person", label };
  const names = chat.people.map((p) => p.firstName);
  return { text: `Group: ${chat.name ?? some(names)}`, label };
}

const isPhoto = ({ type }: { type: string }) => type.startsWith("image/");

function daysOf(
  { kind, messages }: ReportView,
  timeZone: string,
): ShownReport["days"] {
  const days: ShownReport["days"] = [];
  const today = now().getTime();
  for (const m of messages) {
    const day = dayName(m.at, today, timeZone);
    if (days.at(-1)?.day !== day) days.push({ day, messages: [] });
    days.at(-1)!.messages.push({
      id: m.id,
      from: personOf(m.from),
      time: [
        clockTime(m.at, timeZone),
        m.earlier.length > 0 && "Edited",
        // Placeholder copy, not yet worded by the designer.
        m.gone === "deleted" && "Deleted",
        m.gone === "removed" && "Removed",
      ]
        .filter(Boolean)
        .join(" · "),
      text: m.text,
      earlier: m.earlier.map((e) => e.text),
      options: m.poll?.options ?? [],
      event: m.eventId !== null,
      photos: m.files.filter(isPhoto).map((file) => file.id),
      files: m.files
        .filter((file) => !isPhoto(file))
        .map((file) => ({
          id: file.id,
          name: file.name,
          detail: detailOf(file),
        })),
      reported: kind === "message" && m === messages.at(-1),
    });
  }
  return days;
}

export function showReport(view: ReportView, timeZone: string): ShownReport {
  const { closed, removed, reporter } = view;
  const groupName = view.details.find((d) => d.what === "name")?.value;
  return {
    id: view.id,
    title: view.reported
      ? `Report about ${view.reported.name}`
      : groupName
        ? `Report about the group ${groupName}`
        : "Report about a group",
    group: view.kind === "group",
    reason: REASONS[view.reason],
    reporter: {
      id: reporter.id,
      name: reporter.name,
      firstName: reporter.firstName,
    },
    when: moment(view.createdAt, timeZone),
    where: whereOf(view),
    note: view.note,
    days: daysOf(view, timeZone),
    details: view.details.map(({ what, value, setBy, at }) => ({
      label: DETAILS[what],
      value: what === "photo" ? null : value,
      photo: what === "photo" && value ? value : null,
      set: setBy
        ? [`Set by ${setBy.name}`, at && moment(at, timeZone)]
            .filter(Boolean)
            .join(" · ")
        : null,
    })),
    deletesOn: dateWithYear(view.deletesAt, timeZone),
    closed: closed && {
      by: closed.byYou ? "you" : closed.by.name,
      note: closed.note,
    },
    removed:
      removed &&
      `${removed.byYou ? "You" : removed.by.name} removed this message from the chat ${dayInWords(removed.at, timeZone)}.`,
    canRemove: view.canRemove,
    about: view.about.map(({ id, name, firstName, offSince }) => ({
      id,
      name,
      firstName,
      off: offSince && dayInWords(offSince, timeZone),
    })),
  };
}
