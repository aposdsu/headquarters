"use client";

import { CalendarX } from "lucide-react";
import { useEffect, useState } from "react";
import {
  HeatMapPicker,
  PickerBox,
  PickerSkeleton,
  type PickerData,
} from "@/components/heat-map-picker";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import type { Audience } from "@/lib/audience";
import { clampWeek, sundayOf, type When } from "@/lib/find-a-time";
import { cn } from "@/lib/utils";
import { freeTime } from "./actions";

// The event form's Find a time tab: the free-time heat map for the people who
// can sign up, with the event's time outlined on it. Counts only.

const TITLE = "When they're free";

type Loaded = {
  /** What was asked: who, which week, and which try. */
  key: string;
  data: PickerData;
  members: number;
};

export function FindATime({
  audience,
  who,
  covers,
  start,
  end,
  allDay,
  firstWeek,
  lastWeek,
  timeZone,
  onPick,
}: {
  /** Who can sign up, or null while nobody is chosen yet. */
  audience: Audience | null;
  /** Names who is meant: "Everyone who can see it", or the choices. */
  who: string;
  /** How many members that is. */
  covers: number;
  start: When;
  end: When;
  allDay: boolean;
  firstWeek: string;
  lastWeek: string;
  timeZone: string;
  onPick: (start: When, end: When) => void;
}) {
  // The map opens on the event's week, and follows it when the date changes.
  // The week row moves the map without moving the event.
  const [moved, setMoved] = useState<{ week: string; date: string } | null>(
    null,
  );
  const week =
    moved && moved.date === start.date
      ? moved.week
      : clampWeek(sundayOf(start.date), firstWeek, lastWeek);

  const [tries, setTries] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const audienceKey = audience ? JSON.stringify(audience) : "";
  const key = `${audienceKey}|${week}|${tries}`;

  useEffect(() => {
    if (!audience) return;
    let current = true;
    freeTime({ ...audience, weekStart: week })
      .then((result) => {
        if (!current) return;
        if (!result.ok) return setFailed(key);
        setFailed(null);
        setLoaded({
          key,
          members: result.data.members,
          data: {
            weekStart: week,
            connected: result.data.connected,
            cells: result.data.cells,
          },
        });
      })
      .catch(() => current && setFailed(key));
    return () => {
      current = false;
    };
    // `key` stands for the audience, the week and the try.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const loading = !!audience && loaded?.key !== key && failed !== key;
  const box = (aside: React.ReactNode, children: React.ReactNode) => (
    <PickerBox
      title={TITLE}
      aside={aside}
      weekStart={week}
      firstWeek={firstWeek}
      lastWeek={lastWeek}
      onWeek={(w) => setMoved({ week: w, date: start.date })}
    >
      {children}
    </PickerBox>
  );

  const members = `${covers} ${covers === 1 ? "member" : "members"}`;
  const line = (
    <p className={cn("text-fg-muted", TYPE.small)}>
      Who can sign up: <b className="font-semibold text-fg-default">{who}</b> ·{" "}
      {members}
    </p>
  );

  let body: React.ReactNode;
  if (!audience) {
    body = box(
      null,
      <p className="p-4 text-center text-fg-muted">
        Choose who can sign up to see when they&apos;re free.
      </p>,
    );
  } else if (failed === key) {
    body = box(
      null,
      <div className="p-4">
        <Flash
          variant="danger"
          action={
            <Button size="small" onClick={() => setTries((n) => n + 1)}>
              Try again
            </Button>
          }
        >
          Couldn&apos;t load free time.
        </Flash>
      </div>,
    );
  } else if (!loaded) {
    body = box(null, <PickerSkeleton />);
  } else if (loaded.data.connected === 0) {
    body = box(
      null,
      <div className="flex flex-col items-center gap-2 p-8 text-center">
        <CalendarX aria-hidden className="size-6 text-fg-muted" />
        <p className="text-base leading-6 font-semibold">
          No calendars connected
        </p>
        <p className="text-fg-muted">
          {loaded.members === 1
            ? "That member hasn’t connected Google Calendar. The map shows as soon as they do."
            : `None of these ${loaded.members} members have connected Google Calendar. The map shows as soon as one does.`}
        </p>
      </div>,
    );
  } else {
    body = box(
      <>
        {loaded.data.connected} of {loaded.members} connected
        <span className="hidden lg:inline"> · counts only</span>
      </>,
      <HeatMapPicker
        data={loaded.data}
        timeZone={timeZone}
        busy={loading}
        start={start}
        end={end}
        allDay={allDay}
        onPick={onPick}
      />,
    );
  }

  return (
    <div
      role="tabpanel"
      aria-label="Find a time"
      className="flex flex-col gap-2"
    >
      {line}
      {body}
      {audience && loaded && loaded.data.connected > 0 && (
        <p className={cn("text-fg-muted", TYPE.small)}>
          Click or drag across the map to pick the time. Drag the outlined time
          to move it, or its top or bottom edge to change how long it is. The
          date and time above change with it.
        </p>
      )}
    </div>
  );
}
