"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { QUARTER_HOURS, TimePicker } from "@/components/ui/time-picker";
import { TYPE } from "@/components/ui/type";
import { firstDayToPost, type When } from "@/lib/announcement-windows";
import { chapterWhen } from "@/lib/chapter-when";
import { cn } from "@/lib/utils";

/** "Schedule the announcement": a date and a quarter hour that hasn't passed. */
export function ScheduleDialog({
  title,
  start,
  nowIso,
  timeZone,
  busy = false,
  onDone,
}: {
  title: string;
  start: When | null;
  /** When the form loaded; the server refuses a time that has passed since. */
  nowIso: string;
  timeZone: string;
  /** The schedule is being saved. */
  busy?: boolean;
  /** Null when it's closed without scheduling. */
  onDone: (when: When | null) => void;
}) {
  const now = chapterWhen(nowIso, timeZone);
  const [date, setDate] = useState(start?.date ?? firstDayToPost(now));
  const [time, setTime] = useState<number | null>(start?.time ?? null);
  const options =
    date === now.date
      ? QUARTER_HOURS.filter((o) => o.minutes > now.time)
      : QUARTER_HOURS;
  const ok =
    time !== null &&
    time % 15 === 0 &&
    (date > now.date || (date === now.date && time > now.time));
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onDone(null)}>
      <DialogContent
        title={title}
        // Escape in an open time list closes the list, not the dialog.
        onEscapeKeyDown={(e) => {
          const el = e.target as HTMLElement;
          if (el.getAttribute("aria-expanded") === "true") e.preventDefault();
        }}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              disabled={!ok}
              busy={busy}
              onClick={() => ok && onDone({ date, time: time! })}
            >
              Schedule
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <DatePicker
              label="Date"
              value={date}
              onChange={setDate}
              today={now.date}
              className="flex-1"
            />
            <TimePicker
              label="Time"
              value={time}
              onChange={setTime}
              options={options}
              className="w-[112px] shrink-0"
            />
          </div>
          <p className={cn("text-fg-muted", TYPE.small)}>
            Posts at the time you pick.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
