import type { GroupRow } from "@/server/groups";

type Holders = Record<string, string[]>;

export type TakenOff = {
  memberId: string;
  positionId: string;
  position: string;
  /** Said once for each person, on the first executive board position they leave. */
  stopsBeingOfficer: boolean;
  /** Its hand-over is finished, so they've already lost what it gives. */
  handedOver: boolean;
};

/**
 * Who comes off which position when these choices are saved, in the page's
 * order. Someone stops being an officer when they leave the executive board's
 * positions and the choices give them none of them. A position whose hand-over
 * is finished makes next term's holders officers in place of this term's.
 */
export function takenOff(
  groups: GroupRow[],
  saved: Holders,
  chosen: Holders,
  /** Next term's holders of each position whose hand-over is finished. */
  handedOver: Holders = {},
): TakenOff[] {
  const officers = new Set(
    groups
      .filter((g) => g.isExecutiveBoard)
      .flatMap((g) =>
        g.positions.flatMap((p) => handedOver[p.id] ?? chosen[p.id] ?? []),
      ),
  );
  const said = new Set<string>();
  return groups.flatMap((g) =>
    g.positions.flatMap((p) =>
      (saved[p.id] ?? [])
        .filter((id) => !chosen[p.id]?.includes(id))
        .map((memberId) => {
          const stopsBeingOfficer =
            g.isExecutiveBoard &&
            !handedOver[p.id] &&
            !officers.has(memberId) &&
            !said.has(memberId);
          if (stopsBeingOfficer) said.add(memberId);
          return {
            memberId,
            positionId: p.id,
            position: p.name,
            stopsBeingOfficer,
            handedOver: p.id in handedOver,
          };
        }),
    ),
  );
}
