import { formatDuration } from "@/lib/duration";
import { addDays, repeatWords } from "@/lib/repeat";
import { timeZoneSummary } from "@/lib/time-zones";
import { DEFAULT_CHECK_IN_OPENS } from "@/lib/check-in-times";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday, formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import type { Database } from "@/server/db";
import {
  descriptionForReading,
  requirementsById,
  type EventDetail,
} from "@/server/events";
import { isOn } from "@/server/features/check";
import { pickerMembers } from "@/server/groups";
import type { Access } from "@/server/permissions/check";
import { profileViewer } from "@/server/profile-fields";
import { listRequirements } from "@/server/requirements";
import { getUploadSettings } from "@/server/storage/files";
import { getTerm, termForToday } from "@/server/terms";
import type { EventValues, When } from "./event-form";

// What the event form needs from the server: the choices it offers, and its
// starting values, a new event's defaults or a saved event's fields.

const DAY = 24 * 60 * 60 * 1000;

export async function loadFormData(
  db: Database,
  access: Access,
  event: EventDetail | null,
) {
  const [{ timeZone }, current, people, uploadSettings, term, checkIn] =
    await Promise.all([
      getChapterSettings(db),
      listRequirements(db),
      profileViewer(db, access).then((viewer) => pickerMembers(db, viewer)),
      getUploadSettings(db),
      termForToday(db).then((t) => (t ? getTerm(db, t.id) : undefined)),
      isOn(db, "check-in", access),
    ]);
  const when = (at: Date): When => {
    const [date, h, m] = formatChapterTime(
      at,
      timeZone,
      "yyyy-MM-dd H m",
    ).split(" ");
    return { date: date!, time: Number(h) * 60 + Number(m) };
  };
  const today = chapterToday(timeZone);

  // A saved event's requirements stay choosable even when they're no longer
  // set for the current term.
  const requirements = current.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
  }));
  const known = new Set(requirements.map((r) => r.id));
  const usedIds = event
    ? [...event.attendCredit, ...event.runCredit, ...event.driverCredit].map(
        (c) => c.requirementId,
      )
    : [];
  const used = await requirementsById(
    db,
    usedIds.filter((id) => !known.has(id)),
  );
  requirements.push(
    ...[...used.values()].map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
    })),
  );
  const kinds = new Map(requirements.map((r) => [r.id, r.kind]));

  let initial: EventValues;
  if (event) {
    const credit = (rows: EventDetail["attendCredit"]) =>
      rows.map((c) => ({
        requirementId: c.requirementId,
        credit:
          kinds.get(c.requirementId) === "hours"
            ? formatDuration(c.amount)
            : String(c.amount),
      }));
    // An all-day event ends at midnight after its last date.
    const end = when(new Date(event.ends.getTime() - (event.allDay ? DAY : 0)));
    initial = {
      title: event.title,
      start: when(event.starts),
      end,
      allDay: event.allDay,
      locations: event.locations.map((l) => ({
        text: l.text,
        note: l.note ?? "",
      })),
      description: await descriptionForReading(db, event),
      attendCredit: credit(event.attendCredit),
      runCredit: credit(event.runCredit),
      driverCredit: credit(event.driverCredit),
      organiserId: event.organiserId ?? access.memberId,
      chairIds: event.chairIds,
      volunteerChairs: event.volunteerChairs,
      attendanceLimit: event.attendanceLimit,
      signUpsOpen: event.signUpsOpenAt && when(event.signUpsOpenAt),
      signUpsLock: event.signUpsLockAt && when(event.signUpsLockAt),
      checkInOpens: event.checkInOpens,
      checkInCloses: event.checkInCloses,
    };
  } else {
    // Today, from the next whole hour, for an hour; sign-ups lock the day
    // before at 5:00 PM, or at the start when that has already passed.
    const at = now();
    const hour = new Date(
      Math.floor(at.getTime() / 3_600_000) * 3_600_000 + 3_600_000,
    );
    const start = when(hour);
    const end = when(new Date(hour.getTime() + 3_600_000));
    const dayBefore = new Date(
      new Date(`${start.date}T12:00:00Z`).getTime() - DAY,
    )
      .toISOString()
      .slice(0, 10);
    const lockAtFive = { date: dayBefore, time: 17 * 60 };
    const lockPassed =
      `${dayBefore}T17:00` <=
      formatChapterTime(at, timeZone, "yyyy-MM-dd'T'HH:mm");
    initial = {
      title: "",
      start,
      end,
      allDay: false,
      locations: [],
      description: "",
      attendCredit: [{ requirementId: "", credit: "" }],
      runCredit: [],
      driverCredit: [],
      organiserId: access.memberId,
      chairIds: [],
      volunteerChairs: null,
      attendanceLimit: null,
      signUpsOpen: null,
      signUpsLock: lockPassed ? start : lockAtFive,
      checkInOpens: DEFAULT_CHECK_IN_OPENS,
      checkInCloses: null,
    };
  }

  // A new series starts out ending on the last day of the term.
  const defaultEnds = term?.endsOn ?? addDays(today, 56);
  const series =
    event && event.repeat !== "none"
      ? {
          words: repeatWords(
            event.repeat,
            formatChapterTime(event.starts, timeZone, "yyyy-MM-dd"),
          ),
          changedAlone: event.changedAlone,
        }
      : null;

  return {
    initial,
    defaultEnds,
    series,
    requirements,
    people,
    covers: people.length,
    today,
    timeZone,
    timeZoneLabel: timeZoneSummary(timeZone),
    uploadSettings,
    checkIn,
  };
}
