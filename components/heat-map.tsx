import { TZDate } from "@date-fns/tz";
import { addDays, format } from "date-fns";
import { WeekRow } from "@/components/heat-map-week-row";
import { formatChapterTime } from "@/server/chapter-time";
import { cn } from "@/lib/utils";
import { heatStep, SLOTS, type Cell, type WeekRange } from "@/server/free-time";

// The free-time heat map (DESIGN.md › Components › Heat map (free time)).
// Every cell prints its count, so the green only ranks the cells; the cells
// aren't interactive on the Free time page. Counts only, never who.

const STEP = [
  "bg-heat-0 text-heat-0-fg",
  "bg-heat-1 text-heat-1-fg",
  "bg-heat-2 text-heat-2-fg",
  "bg-heat-3 text-heat-3-fg",
  "bg-heat-4 text-heat-4-fg",
] as const;
const RING = "shadow-[inset_0_0_0_1px_var(--heat-ring)]";
const SMALL =
  "text-[13px] leading-[18px] md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]";

function hourLabel(slot: number) {
  const hour = 7 + slot / 2;
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${hour < 12 ? "AM" : "PM"}`;
}

/** The week row, the grid and the legend, in the box. `weekHref` builds a week's address. */
export type HeatMapData = WeekRange & { connected: number; cells: Cell[] };

/** The box with only its week row and a message, while there's no grid to show. */
export function HeatMapEmpty({
  range: week,
  weekHref,
  label,
  children,
}: {
  range: WeekRange;
  weekHref: (week: string) => string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <BoxWeekRow range={week} weekHref={weekHref} />
      {children}
    </section>
  );
}

function weekText(weekStart: string, timeZone: string) {
  const base = new TZDate(`${weekStart}T12:00:00`, timeZone);
  const end = addDays(base, 6);
  return `${format(base, "MMM d")} – ${format(end, base.getMonth() === end.getMonth() ? "d" : "MMM d")}`;
}

function BoxWeekRow({
  range: r,
  weekHref,
}: {
  range: WeekRange;
  weekHref: (week: string) => string;
}) {
  const base = new TZDate(`${r.weekStart}T12:00:00`, r.timeZone);
  return (
    <WeekRow
      range={weekText(r.weekStart, r.timeZone)}
      previousHref={weekHref(format(addDays(base, -7), "yyyy-MM-dd"))}
      nextHref={weekHref(format(addDays(base, 7), "yyyy-MM-dd"))}
      thisWeekHref={weekHref(r.firstWeek)}
      onFirstWeek={r.weekStart <= r.firstWeek}
      onLastWeek={r.weekStart >= r.lastWeek}
    />
  );
}

export function HeatMap({
  data,
  weekHref,
  label,
}: {
  data: HeatMapData;
  weekHref: (week: string) => string;
  label: string;
}) {
  const { weekStart, timeZone, cells, connected } = data;
  const base = new TZDate(`${weekStart}T12:00:00`, timeZone);
  const days = Array.from({ length: 7 }, (_, d) => addDays(base, d));
  const range = `${format(days[0]!, "MMM d")} – ${format(
    days[6]!,
    days[0]!.getMonth() === days[6]!.getMonth() ? "d" : "MMM d",
  )}`;
  const prev = format(addDays(base, -7), "yyyy-MM-dd");
  const next = format(addDays(base, 7), "yyyy-MM-dd");
  const onFirst = weekStart <= data.firstWeek;
  const onLast = weekStart >= data.lastWeek;
  const zoneName = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longGeneric",
  })
    .formatToParts(new Date())
    .find((p) => p.type === "timeZoneName")?.value;

  return (
    <section
      aria-label={label}
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <WeekRow
        range={range}
        previousHref={weekHref(prev)}
        nextHref={weekHref(next)}
        thisWeekHref={weekHref(data.firstWeek)}
        onFirstWeek={onFirst}
        onLastWeek={onLast}
      />

      <div className="px-2 pt-2 pb-1">
        <table className="w-full table-fixed border-separate border-spacing-0.5">
          <caption className="sr-only">
            {label}, {range}. Each cell is how many people are free in that half
            hour.
          </caption>
          <colgroup>
            <col className="w-11 lg:w-[52px]" />
          </colgroup>
          <thead>
            <tr>
              <td />
              {days.map((d) => (
                <th
                  key={d.toISOString()}
                  scope="col"
                  className="pb-1.5 text-center text-xs leading-4 font-medium text-fg-muted"
                >
                  <span className="block lg:inline">{format(d, "EEE")}</span>
                  <span className="block text-[15px] leading-5 font-semibold text-fg-default lg:ml-[3px] lg:inline lg:text-xs">
                    {format(d, "d")}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: SLOTS }, (_, slot) => (
              <tr key={slot}>
                <th
                  scope="row"
                  className="pr-1 text-right text-xs leading-[22px] font-medium whitespace-nowrap text-fg-muted lg:pr-2 lg:leading-[18px]"
                >
                  {slot % 2 === 0 ? (
                    hourLabel(slot)
                  ) : (
                    <span className="sr-only">
                      {hourLabel(slot).replace(" ", ":30 ")}
                    </span>
                  )}
                </th>
                {days.map((d, day) => {
                  const cell = cells[day * SLOTS + slot]!;
                  const count = cell.free;
                  if (count === null || count === undefined) {
                    return <td key={day} className="h-[22px] lg:h-[18px]" />;
                  }
                  const start = cell.start;
                  return (
                    <td
                      key={day}
                      className={cn(
                        "h-[22px] rounded-[3px] text-center text-xs leading-[22px] font-medium tabular-nums lg:h-[18px] lg:leading-[18px]",
                        STEP[heatStep(count, connected)],
                        RING,
                      )}
                    >
                      <span className="sr-only">
                        {formatChapterTime(
                          start,
                          timeZone,
                          "EEEE, MMMM d, h:mm a",
                        )}
                        : {count} of {connected} free
                      </span>
                      <span aria-hidden>{count}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div
        className={cn(
          "flex items-center gap-1 border-t border-border-muted px-4 pt-2 pb-2.5 text-fg-muted",
          SMALL,
        )}
      >
        <span>Fewer free</span>
        {STEP.map((s, i) => (
          <i
            key={i}
            aria-hidden
            className={cn("size-3 rounded-[3px]", s.split(" ")[0], RING)}
          />
        ))}
        <span>More free</span>
        <span className="ml-auto">{zoneName}</span>
      </div>
    </section>
  );
}

/** The loading state: the week row's place and skeleton cells in the grid's shape. */
export function HeatMapSkeleton() {
  return (
    <div
      aria-busy
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="h-11 border-b border-border-default" />
      <div className="grid grid-cols-[44px_repeat(7,minmax(0,1fr))] gap-0.5 px-2 pt-2 pb-1 lg:grid-cols-[52px_repeat(7,minmax(0,1fr))]">
        {Array.from({ length: 8 * 12 }, (_, i) => (
          <div
            key={i}
            aria-hidden
            className={cn(
              "h-[22px] animate-pulse rounded-[3px] bg-canvas-subtle motion-reduce:animate-none lg:h-[18px]",
              i % 8 === 0 && "bg-transparent",
            )}
          />
        ))}
      </div>
    </div>
  );
}
