import type { GroupRow } from "@/server/groups";

type Holders = Record<string, string[]>;

export type TakenOff = {
  memberId: string;
  positionId: string;
  position: string;
  /** Said once for each person, on the first executive board position they leave. */
  stopsBeingOfficer: boolean;
  /** They have its permissions today, and lose them when this is saved. */
  losesNow: boolean;
};

/**
 * Who comes off which position when these choices are saved, in the page's
 * order. Someone stops being an officer when they leave the executive board's
 * positions and nothing else makes them one today.
 */
export function takenOff(
  groups: GroupRow[],
  saved: Holders,
  chosen: Holders,
  /**
   * Who has each position today, for those this term's choices don't decide:
   * after a finished hand-over, in a break, or when the term isn't this one.
   */
  elsewhere: Holders = {},
): TakenOff[] {
  const officers = new Set(
    groups
      .filter((g) => g.isExecutiveBoard)
      .flatMap((g) =>
        g.positions.flatMap((p) => elsewhere[p.id] ?? chosen[p.id] ?? []),
      ),
  );
  const said = new Set<string>();
  return groups.flatMap((g) =>
    g.positions.flatMap((p) =>
      (saved[p.id] ?? [])
        .filter((id) => !chosen[p.id]?.includes(id))
        .map((memberId) => {
          const losesNow = !(p.id in elsewhere);
          const stopsBeingOfficer =
            g.isExecutiveBoard &&
            losesNow &&
            !officers.has(memberId) &&
            !said.has(memberId);
          if (stopsBeingOfficer) said.add(memberId);
          return {
            memberId,
            positionId: p.id,
            position: p.called,
            stopsBeingOfficer,
            losesNow,
          };
        }),
    ),
  );
}
