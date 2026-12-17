"use client";

import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import {
  checkInClosesAt,
  checkInOpensAt,
  closesChoices,
  CLOSES_LABELS,
  opensChoices,
  OPENS_LABELS,
  type CheckInCloses,
  type CheckInOpens,
} from "@/lib/check-in-times";
import { formatTime } from "@/lib/times";
import { cn } from "@/lib/utils";

// The event form's check-in section: when members can check themselves in,
// each choice with its clock time from the event's times. Choices that
// would leave check-in open under 30 minutes, or fall outside the event,
// aren't listed; a saved choice the new times rule out stays, with its error.

/** The event's start and end as wall-clock instants: only their minutes of the day are shown. */
export type WallTimes = { starts: Date; ends: Date };

const clock = (at: Date) =>
  formatTime(Math.round(at.getTime() / 60_000) % 1440);

export function CheckInFields({
  times,
  opens,
  closes,
  onOpens,
  onCloses,
  errors,
}: {
  times: WallTimes;
  opens: CheckInOpens;
  closes: CheckInCloses;
  onOpens: (value: CheckInOpens) => void;
  onCloses: (value: CheckInCloses) => void;
  errors: Record<string, string>;
}) {
  const opensList = opensChoices(times);
  if (!opensList.includes(opens)) opensList.push(opens);
  const closesList = closesChoices(times, opens);
  if (!closesList.includes(closes)) closesList.push(closes);
  closesList.sort(
    (a, b) =>
      checkInClosesAt(times, a).getTime() - checkInClosesAt(times, b).getTime(),
  );
  const from = clock(checkInOpensAt(times, opens));
  const to = clock(checkInClosesAt(times, closes));
  return (
    <section className="flex flex-col gap-4">
      <h2 className={TYPE.sectionTitle}>Check-in</h2>
      <div className="flex flex-col gap-4 md:flex-row">
        <div className="min-w-0 flex-1">
          <Field
            id="event-checkInOpens"
            label="Check-in opens"
            error={errors.checkInOpens}
          >
            {(props) => (
              <Select
                {...props}
                value={opens}
                onChange={(v) => onOpens(v as CheckInOpens)}
                options={opensList.map((o) => ({
                  value: o,
                  label: `${OPENS_LABELS[o]} (${clock(checkInOpensAt(times, o))})`,
                }))}
                error={errors.checkInOpens}
              />
            )}
          </Field>
        </div>
        <div className="min-w-0 flex-1">
          <Field
            id="event-checkInCloses"
            label="Check-in closes"
            error={errors.checkInCloses}
          >
            {(props) => (
              <Select
                {...props}
                value={closes}
                onChange={(v) => onCloses(v as CheckInCloses)}
                options={closesList.map((c) => ({
                  value: c,
                  label: `${CLOSES_LABELS[c]} (${clock(checkInClosesAt(times, c))})`,
                }))}
                error={errors.checkInCloses}
              />
            )}
          </Field>
        </div>
      </div>
      <p className={cn("text-fg-muted", TYPE.small)}>
        Members can check in from {from} to {to}. You can check people in by
        hand at any time, even after it closes.
      </p>
    </section>
  );
}
