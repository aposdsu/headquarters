import type { Database } from "./db/index.ts";
import { allIn } from "./in-turn.ts";
import { PERMISSIONS } from "./permissions/list.ts";
import {
  audiences,
  holderKey,
  listGrants,
  listRoles,
  type HolderKind,
} from "./roles.ts";

const LABEL = new Map<string, string>(
  PERMISSIONS.map((p) => [p.name, p.label]),
);

export type HeldRole = {
  /** The grant's id. */
  id: string;
  roleName: string;
  /** "Edit all calendars, Close events". */
  allows: string;
  termName: string;
  /** How many people removing it reaches. */
  covers: number;
};

/** The roles given to one group, position, account type or member in a term, as a Roles box lists them. */
export async function rolesGivenTo(
  db: Database,
  termId: string,
  holder: { kind: HolderKind; id: string },
): Promise<HeldRole[]> {
  const [grants, roles, reach] = await allIn(db, [
    async () => listGrants(db, termId),
    async () => listRoles(db),
    async () => audiences(db, termId),
  ]);
  const covers =
    holder.kind === "member" ? 1 : (reach.get(holderKey(holder))?.length ?? 0);
  return grants
    .filter((g) => g.holder.kind === holder.kind && g.holder.id === holder.id)
    .map((g) => ({
      id: g.id,
      roleName: g.roleName,
      allows: (roles.find((r) => r.id === g.roleId)?.permissions ?? [])
        .map((p) => LABEL.get(p) ?? p)
        .join(", "),
      termName: g.termName,
      covers,
    }));
}
