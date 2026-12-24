"use client";

import { format } from "date-fns";
import { RadioGroup as RadioPrimitive } from "radix-ui";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { FieldError, fieldClass, fieldTap } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import {
  DAYS,
  dayOf,
  planSeries,
  repeatWords,
  unitWords,
  type Day,
  type Repeat,
} from "@/lib/repeat";
import { samePlain } from "@/lib/plain-text";
import { weekdayOfMonth } from "@/lib/times";
import { cn } from "@/lib/utils";

// The Repeat select under the event form's time line, its "Ends" and the
// Custom repeat dialog. Every series ends, so there is no "Never".

const AT_LEAST_TWO = "A series needs at least 2 events.";
// Placeholder copy, not yet worded by the designer.
const WHOLE_NUMBER = "Enter a whole number, like 2.";

export type EndsState = { kind: "on" | "after"; date: string; count: string };
export type CustomState = {
  every: string;
  unit: Repeat["unit"];
  days: Day[];
  monthly: "day" | "weekday";
};
export type RepeatChoice = "none" | "day" | "week" | "month" | "custom";
export type RepeatState = {
  choice: RepeatChoice;
  custom: CustomState | null;
  ends: EndsState;
};

const DAY_NAMES: Record<Day, string> = {
  SU: "Sunday",
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
};

/** Where the form starts: no repeat, ending on this date. */
export const noRepeat = (endsOn: string): RepeatState => ({
  choice: "none",
  custom: null,
  ends: { kind: "on", date: endsOn, count: "8" },
});

/** What's wrong with a repeat, and the id of the field it's about. */
type Wrong = {
  error: string;
  at: "event-repeat" | "event-ends-date" | "event-ends-count";
};

const endsField = (ends: EndsState): Wrong["at"] =>
  ends.kind === "on" ? "event-ends-date" : "event-ends-count";

const endsFrom = (ends: EndsState): { ends: Repeat["ends"] } | Wrong => {
  const at = endsField(ends);
  if (ends.kind === "on") {
    return ends.date
      ? { ends: { on: ends.date } }
      : { error: "Choose an end date after the event's date.", at };
  }
  const typed = ends.count.trim();
  if (!typed) return { error: AT_LEAST_TWO, at };
  if (!/^\d{1,4}$/.test(typed)) return { error: WHOLE_NUMBER, at };
  return Number(typed) < 2
    ? { error: AT_LEAST_TWO, at }
    : { ends: { after: Number(typed) } };
};

/** What the form's repeat choices make, or what is wrong with them. */
export function buildRepeat(
  state: RepeatState,
  start: string,
): { repeat: "none" } | { repeat: Repeat; dates: string[] } | Wrong {
  if (state.choice === "none") return { repeat: "none" };
  const found = endsFrom(state.ends);
  if ("error" in found) return found;
  const { ends } = found;
  const finish = (repeat: Repeat): ReturnType<typeof buildRepeat> => {
    const plan = planSeries(start, repeat);
    if (plan.ok) return { repeat, dates: plan.dates };
    // Not on one of its days: that's about the repeat, not where it ends. A
    // date past the end is told that first, whatever day it is.
    const pastEnd = "on" in ends && ends.on <= start;
    const wrongDay =
      !pastEnd && repeat.days && !repeat.days.includes(dayOf(start));
    return {
      error: plan.message,
      at: wrongDay ? "event-repeat" : endsField(state.ends),
    };
  };
  if (state.choice === "day") return finish({ every: 1, unit: "day", ends });
  if (state.choice === "week") {
    return finish({ every: 1, unit: "week", days: [dayOf(start)], ends });
  }
  if (state.choice === "month") {
    return finish({ every: 1, unit: "month", monthly: "weekday", ends });
  }
  const custom = state.custom!;
  if (!/^\d{1,2}$/.test(custom.every.trim()) || Number(custom.every) < 1) {
    return { error: WHOLE_NUMBER, at: "event-repeat" };
  }
  return finish({
    every: Number(custom.every),
    unit: custom.unit,
    ...(custom.unit === "week" && {
      days: DAYS.filter((d) => custom.days.includes(d)),
    }),
    ...(custom.unit === "month" && { monthly: custom.monthly }),
    ends,
  });
}

/** The series in words, under "Ends": "Every Thursday, 8 events, until Thu, May 6." */
export function seriesSentence(
  repeat: Repeat,
  dates: string[],
  start: string,
): string {
  const last = dates.at(-1)!;
  const [y, m, d] = last.split("-").map(Number);
  return `${repeatWords(repeat, start)}, ${dates.length} events, until ${format(new Date(y!, m! - 1, d!), "EEE, MMM d")}.`;
}

type Props = {
  value: RepeatState;
  onChange: (value: RepeatState) => void;
  /** The start date, "yyyy-mm-dd". */
  start: string;
  today: string;
  /** What the choices make, or the error to show in its place. */
  sentence: string | null;
  error?: string;
  /** The id of the field the error is about. */
  errorAt?: string;
  /** An event that's already saved shows how it repeats and can't change it here. */
  locked?: string;
  choices: string[];
};

export function RepeatFields({
  value,
  onChange,
  start,
  today,
  sentence,
  error,
  errorAt = "event-repeat",
  locked,
  choices,
}: Props) {
  const [customOpen, setCustomOpen] = useState(false);
  const [none, day, week, month] = choices;
  const customWords =
    value.custom &&
    repeatWords(
      {
        every: Number(value.custom.every) || 1,
        unit: value.custom.unit,
        days: value.custom.days,
        monthly: value.custom.monthly,
        ends: { after: 2 },
      },
      start,
    );
  const options = [
    { value: "none", label: none! },
    { value: "day", label: day! },
    { value: "week", label: week! },
    { value: "month", label: month! },
    ...(customWords ? [{ value: "custom", label: customWords }] : []),
    { value: "custom-new", label: "Custom…" },
  ];

  if (locked) {
    return (
      <Select
        id="event-repeat"
        aria-label="Repeat"
        value="locked"
        onChange={() => {}}
        options={[{ value: "locked", label: locked }]}
        disabled
        className="max-w-full md:w-75"
      />
    );
  }

  return (
    <div className="flex flex-col md:contents">
      <Select
        id="event-repeat"
        aria-label="Repeat"
        value={value.choice}
        onChange={(choice) => {
          if (choice === "custom-new") setCustomOpen(true);
          else onChange({ ...value, choice: choice as RepeatChoice });
        }}
        options={options}
        {...(error &&
          errorAt === "event-repeat" && {
            error,
            "aria-invalid": true,
            "aria-describedby": "event-repeat-error",
          })}
        className="max-w-full md:w-75"
      />
      {value.choice !== "none" && (
        <div className="mt-4 w-full md:basis-full">
          <EndsField
            id="event-ends"
            errorId={
              error && errorAt !== "event-repeat"
                ? "event-repeat-error"
                : undefined
            }
            value={value.ends}
            onChange={(ends) => onChange({ ...value, ends })}
            today={today}
          />
          {error ? (
            <FieldError id="event-repeat-error">{error}</FieldError>
          ) : (
            sentence && (
              <p className={cn("mt-2 pl-6 text-fg-muted", TYPE.small)}>
                {sentence}
              </p>
            )
          )}
        </div>
      )}
      {customOpen && (
        <CustomRepeat
          start={start}
          today={today}
          initial={value.custom}
          ends={value.ends}
          onDone={(custom, ends) => {
            onChange({ choice: "custom", custom, ends });
            setCustomOpen(false);
          }}
          onCancel={() => setCustomOpen(false)}
        />
      )}
    </div>
  );
}

const RADIO =
  "mt-[3px] size-4 shrink-0 rounded-full border border-border-field bg-canvas data-[state=checked]:border-[5px] data-[state=checked]:border-accent-emphasis data-[state=checked]:bg-white lg:mt-0";

/**
 * "Ends": a radio group of "On" with a date and "After" with a number of
 * events. There's no "Never": every series ends.
 */
function EndsField({
  id,
  value,
  onChange,
  today,
  errorId,
}: {
  id: string;
  /** The id of the error about the one that's chosen, when it's wrong. */
  errorId?: string;
  value: EndsState;
  onChange: (value: EndsState) => void;
  today: string;
}) {
  const label = useId();
  return (
    <div>
      <p id={label} className="font-semibold">
        Ends
      </p>
      <RadioPrimitive.Root
        aria-labelledby={label}
        value={value.kind}
        onValueChange={(kind) =>
          onChange({ ...value, kind: kind as EndsState["kind"] })
        }
        className="mt-2 flex flex-col gap-3"
      >
        <div className="flex items-center gap-2">
          <RadioPrimitive.Item
            id={`${id}-on`}
            value="on"
            aria-label="On"
            className={RADIO}
          />
          <label htmlFor={`${id}-on`} className="w-12 shrink-0">
            On
          </label>
          <DatePicker
            id={`${id}-date`}
            describedBy={value.kind === "on" ? errorId : undefined}
            label="Ends on"
            value={value.date}
            onChange={(date) => onChange({ ...value, kind: "on", date })}
            today={today}
            className={cn(
              "w-auto min-w-34",
              value.kind === "on" && errorId && "border-danger-fg",
            )}
          />
        </div>
        <div className="flex items-center gap-2">
          <RadioPrimitive.Item
            id={`${id}-after`}
            value="after"
            aria-label="After"
            className={RADIO}
          />
          <label htmlFor={`${id}-after`} className="w-12 shrink-0">
            After
          </label>
          <label className={cn(fieldTap, "w-18")}>
            <input
              id={`${id}-count`}
              aria-label="Number of events"
              {...(value.kind === "after" &&
                errorId && {
                  "aria-invalid": true,
                  "aria-describedby": errorId,
                })}
              value={value.count}
              onChange={(e) =>
                onChange({ ...value, kind: "after", count: e.target.value })
              }
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              className={cn(
                fieldClass(value.kind === "after" ? errorId : undefined),
                "px-2",
              )}
            />
          </label>
          <span>events</span>
        </div>
      </RadioPrimitive.Root>
    </div>
  );
}

/** The Custom repeat dialog (a sheet on phones). It edits its own copy until Done. */
function CustomRepeat({
  start,
  today,
  initial,
  ends: endsNow,
  onDone,
  onCancel,
}: {
  start: string;
  today: string;
  initial: CustomState | null;
  ends: EndsState;
  onDone: (custom: CustomState, ends: EndsState) => void;
  onCancel: () => void;
}) {
  const [before] = useState<CustomState>(
    initial ?? {
      every: "1",
      unit: "week",
      days: [dayOf(start)],
      monthly: "day",
    },
  );
  const [custom, setCustom] = useState(before);
  const [ends, setEnds] = useState(endsNow);
  const every = Number(custom.every) || 1;
  const { day, nth } = weekdayOfMonth(start);
  const dayOfMonth = Number(start.slice(8, 10));
  const toggle = (d: Day) =>
    setCustom((c) => {
      const on = c.days.includes(d);
      // At least one day stays on.
      if (on && c.days.length === 1) return c;
      return {
        ...c,
        days: on ? c.days.filter((x) => x !== d) : [...c.days, d],
      };
    });
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        title="Custom repeat"
        changed={!samePlain([custom, ends], [before, endsNow])}
        footer={
          <>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button variant="primary" onClick={() => onDone(custom, ends)}>
              Done
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <label htmlFor="custom-every" className="font-semibold">
              Repeat every
            </label>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="custom-every"
                value={custom.every}
                onChange={(e) =>
                  setCustom({ ...custom, every: e.target.value })
                }
                inputMode="numeric"
                autoComplete="off"
                maxLength={2}
                className={cn(fieldClass(), "w-18 px-2")}
              />
              <Select
                aria-label="Repeat unit"
                value={custom.unit}
                onChange={(unit) =>
                  setCustom({ ...custom, unit: unit as Repeat["unit"] })
                }
                options={(["day", "week", "month"] as const).map((unit) => ({
                  value: unit,
                  label: unitWords(unit, every),
                }))}
                className="w-35"
              />
            </div>
          </div>
          {custom.unit === "week" && (
            <div role="group" aria-labelledby="custom-on">
              <p id="custom-on" className="font-semibold">
                On
              </p>
              <div className="mt-2 flex gap-2">
                {DAYS.map((d) => {
                  const on = custom.days.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-label={DAY_NAMES[d]}
                      aria-pressed={on}
                      onClick={() => toggle(d)}
                      className={cn(
                        "flex size-10 items-center justify-center rounded-full lg:size-8",
                        on
                          ? "bg-accent-emphasis font-semibold text-white"
                          : "border border-border-default bg-button-default font-medium text-button-default-fg hover:bg-control-hover",
                      )}
                    >
                      {d[0]}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {custom.unit === "month" && (
            <Select
              aria-label="Repeat on"
              value={custom.monthly}
              onChange={(monthly) =>
                setCustom({ ...custom, monthly: monthly as "day" | "weekday" })
              }
              options={[
                { value: "day", label: `On day ${dayOfMonth}` },
                { value: "weekday", label: `On the ${nth} ${day}` },
              ]}
            />
          )}
          <EndsField
            id="custom-ends"
            value={ends}
            onChange={setEnds}
            today={today}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
