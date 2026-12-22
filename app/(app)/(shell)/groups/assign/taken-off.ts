import type { GroupRow } from "@/server/groups";

type Holders = Record<string, string[]>;

export type TakenOff = {
  memberId: string;
  positionId: string;
  position: string;
  /** Said once for each person, on the first executive board position they leave. */
  stopsBeingOfficer: boolean;
};

/**
 * Who comes off which position when these choices are saved, in the page's
 * order. Someone stops being an officer when they leave the executive board's
 * positions and the choices give them none of them.
 */
export function takenOff(
  groups: GroupRow[],
  saved: Holders,
  chosen: Holders,
): TakenOff[] {
  const officers = new Set(
    groups
      .filter((g) => g.isExecutiveBoard)
      .flatMap((g) => g.positions.flatMap((p) => chosen[p.id] ?? [])),
  );
  const said = new Set<string>();
  return groups.flatMap((g) =>
    g.positions.flatMap((p) =>
      (saved[p.id] ?? [])
        .filter((id) => !chosen[p.id]?.includes(id))
        .map((memberId) => {
          const stopsBeingOfficer =
            g.isExecutiveBoard &&
            !officers.has(memberId) &&
            !said.has(memberId);
          if (stopsBeingOfficer) said.add(memberId);
          return {
            memberId,
            positionId: p.id,
            position: p.name,
            stopsBeingOfficer,
          };
        }),
    ),
  );
}
