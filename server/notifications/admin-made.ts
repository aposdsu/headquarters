import { eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { admins, members } from "../db/schema.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import type { TextPart } from "./model.ts";
import { sendNotificationToMembers } from "./send.ts";
import { withNotificationsOn } from "./switch.ts";

/** Who gave the admin role: a member, or a system admin by the name they signed in with. */
export type MadeBy = { memberId: string } | { systemAdmin: string | null };

/** "Hannah Park was made an admin by Diego Flores." */
export function adminMadeText(
  name: string,
  by: string | null,
  system: boolean,
) {
  const parts: TextPart[] = [
    { text: name, bold: true },
    { text: " was made an admin by " },
  ];
  if (by === null) return [...parts, { text: "a system admin." }];
  return [
    ...parts,
    { text: by, bold: true },
    { text: system ? ", a system admin." : "." },
  ];
}

/**
 * Tells every current admin who was made an admin and by whom, except the new
 * admin and whoever made them. It's always on: admins can't turn it off.
 */
export async function tellAdminMade(
  tx: Database,
  newAdminId: string,
  by: MadeBy,
): Promise<void> {
  const byId = "memberId" in by ? by.memberId : null;
  const people = await tx
    .select({ id: members.id, ...memberNameColumns })
    .from(members)
    .where(inArray(members.id, byId ? [newAdminId, byId] : [newAdminId]));
  const nameOf = (id: string) => {
    const m = people.find((p) => p.id === id);
    return m ? memberName(m) : "Someone";
  };
  const name = nameOf(newAdminId);
  const text = adminMadeText(
    name,
    byId ? nameOf(byId) : (by as { systemAdmin: string | null }).systemAdmin,
    byId === null,
  );

  const current = await tx
    .select({ id: admins.memberId })
    .from(admins)
    .innerJoin(members, eq(members.id, admins.memberId))
    .where(isNull(members.removedAt));
  const told = await withNotificationsOn(
    tx,
    current.map((a) => a.id).filter((id) => id !== newAdminId && id !== byId),
  );
  await sendNotificationToMembers(tx, told, {
    key: `admin-made:${newAdminId}:${crypto.randomUUID()}`,
    category: "members",
    kind: "admin-made",
    icon: "shield",
    text,
    href: "/permissions?tab=admins",
    email: { subject: `${name} was made an admin` },
  });
}
