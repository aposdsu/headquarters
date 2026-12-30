import type { LostLeaders, StartStop } from "@/server/group-form";
import { plural } from "../../groups/parts";

/** Who making a group the executive board changes. */
export type BoardChange = StartStop & { lost: LostLeaders };

/** The rows of its confirmation's "what changes" box. */
export function boardRows({ stop, start, lost }: BoardChange, group: string) {
  const one = lost.lines.length === 1;
  return [
    {
      label:
        stop.length === 1
          ? "1 person stops being an officer"
          : `${stop.length} people stop being officers`,
      names: stop,
    },
    {
      label:
        start.length === 1
          ? "1 person becomes an officer"
          : `${start.length} people become officers`,
      names: start,
    },
    ...(lost.lines.length
      ? [
          {
            label: `${plural(lost.lines.length, "group")} will have no leader`,
            lines: lost.lines,
            note: one
              ? "The people leading it stop being part of it, unless they hold a position there."
              : "The people leading them stop being part of them, unless they hold a position there.",
          },
        ]
      : []),
    ...(lost.stops.length === 1
      ? [{ label: `${lost.stops[0]} stops being part of ${group}` }]
      : lost.stops.length
        ? [
            {
              label: `${lost.stops.length} people stop being part of ${group}`,
              names: lost.stops,
            },
          ]
        : []),
  ];
}
