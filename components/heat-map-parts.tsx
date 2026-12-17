import { cn } from "@/lib/utils";

// What the free-time heat map's two versions share: the greens, the time
// labels and the legend. Nothing here reaches the server.

export const STEP = [
  "bg-heat-0 text-heat-0-fg",
  "bg-heat-1 text-heat-1-fg",
  "bg-heat-2 text-heat-2-fg",
  "bg-heat-3 text-heat-3-fg",
  "bg-heat-4 text-heat-4-fg",
] as const;
export const RING = "shadow-[inset_0_0_0_1px_var(--heat-ring)]";
export const SMALL =
  "text-[13px] leading-[18px] md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]";

/** A row's time on the hour, "7 AM". */
export function hourLabel(slot: number) {
  const hour = 7 + slot / 2;
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${hour < 12 ? "AM" : "PM"}`;
}

/** The chapter's time zone as a name, "Pacific Time". */
export function zoneNameOf(timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longGeneric",
  })
    .formatToParts(new Date())
    .find((p) => p.type === "timeZoneName")?.value;
}

/** Under the grid: the five greens, and the time zone at the right end. */
export function HeatLegend({ zoneName }: { zoneName: string | undefined }) {
  return (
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
  );
}
