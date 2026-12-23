import { and, isNotNull, isNull } from "drizzle-orm";
import type { Actor } from "../actions/define.ts";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import { isOn, whoHas } from "../features/check.ts";
import { loadRoster } from "../members/roster.ts";
import { loadAccess } from "../permissions/check.ts";
import { profileViewer } from "../profile-fields.ts";

export type MessagesPerson = {
  id: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  /** Their positions this term, or their account type when they hold none. */
  detail: string | null;
};

/** Everyone with an account whom Messages is on for, or null when it's off for whoever asks. */
export async function messagesPeople(
  db: Database,
  actor: Actor,
): Promise<MessagesPerson[] | null> {
  const access = await loadAccess(db, actor.memberId);
  if (!(await isOn(db, "messages", access))) return null;
  const has = await whoHas(db, "messages");
  const rows = await db
    .select({ id: members.id })
    .from(members)
    .where(and(isNull(members.removedAt), isNotNull(members.accountId)));
  const theirs = new Set(rows.flatMap((m) => (has?.(m.id) ? m.id : [])));
  const roster = await loadRoster(db, await profileViewer(db, access));
  return roster.members
    .filter((m) => theirs.has(m.id))
    .map(({ id, name, initials, photoUrl, positions, status }) => ({
      id,
      name,
      initials,
      photoUrl,
      detail: positions.join(", ") || (status?.name ?? null),
    }));
}
