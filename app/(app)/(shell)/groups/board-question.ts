import { plural } from "./parts";

// What's asked before another group becomes the executive board, on Edit group
// and in setup alike.

/** Who stops and starts being an officer, and how many groups lose a leader. */
export type BoardChange = { stop: string[]; start: string[]; unled: number };

const some = (names: string[]) =>
  names.length > 3
    ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
    : names.join(", ");

export function boardRows({ stop, start, unled }: BoardChange) {
  return [
    {
      key: "stop",
      label:
        stop.length === 1
          ? "1 member stops being an officer"
          : `${stop.length} members no longer officers`,
      note: some(stop),
    },
    {
      key: "start",
      label: plural(
        start.length,
        "member becomes an officer",
        "members become officers",
      ),
      note: some(start),
    },
    ...(unled
      ? [
          {
            key: "unled",
            label: plural(
              unled,
              "group no longer led by anyone",
              "groups no longer led by anyone",
            ),
          },
        ]
      : []),
  ];
}
