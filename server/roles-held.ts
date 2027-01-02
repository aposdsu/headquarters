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
  /** Who it reaches the box's subject through, when that isn't obvious: "Group" or "Whoever leads it". */
  from?: string;
  /** How many people removing it reaches. */
  covers: number;
};

type Holder = { kind: HolderKind; id: string; from?: string };

/**
 * The roles given in a term to these holders (a group, a position, an account
 * type or a member), as a Roles box lists them. A holder's `from` is what
 * the row says it came through.
 */
export async function rolesGivenTo(
  db: Database,
  termId: string,
  holders: Holder | Holder[],
): Promise<HeldRole[]> {
  const list = Array.isArray(holders) ? holders : [holders];
  const [grants, roles, reach] = await allIn(db, [
    async () => listGrants(db, termId),
    async () => listRoles(db),
    async () => audiences(db, termId),
  ]);
  return list.flatMap((holder) => {
    const covers =
      holder.kind === "member"
        ? 1
        : (reach.get(holderKey(holder))?.length ?? 0);
    return grants
      .filter((g) => g.holder.kind === holder.kind && g.holder.id === holder.id)
      .map((g) => ({
        id: g.id,
        roleName: g.roleName,
        allows: (roles.find((r) => r.id === g.roleId)?.permissions ?? [])
          .map((p) => LABEL.get(p) ?? p)
          .join(", "),
        termName: g.termName,
        from: holder.from,
        covers,
      }));
  });
}
