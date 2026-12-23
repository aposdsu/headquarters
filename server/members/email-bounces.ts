import { and, eq, isNotNull, isNull, notExists } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { invitations, members } from "../db/schema.ts";

/** Whether they have an invitation they haven't accepted. */
export async function isStillInvited(
  db: Database,
  memberId: string,
): Promise<boolean> {
  const [invitation] = await db
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(eq(invitations.memberId, memberId), isNull(invitations.acceptedAt)),
    );
  return invitation !== undefined;
}

/** A bouncing address, and the day it first bounced ("Mar 13"). */
export type Bounce = { email: string; on: string };

/**
 * The members whose email bounces and can be marked as working, by id: all of
 * them, or one. Someone still invited needs their invitation sent again
 * instead, and a removed member gets no email.
 */
export async function loadBounces(
  db: Database,
  memberId?: string,
): Promise<Map<string, Bounce>> {
  const { timeZone } = await getChapterSettings(db);
  const rows = await db
    .select({
      id: members.id,
      email: members.email,
      bouncedAt: members.emailBouncedAt,
    })
    .from(members)
    .where(
      and(
        memberId ? eq(members.id, memberId) : undefined,
        isNotNull(members.emailBouncedAt),
        isNull(members.removedAt),
        isNull(members.deletedAt),
        notExists(
          db
            .select({ id: invitations.id })
            .from(invitations)
            .where(
              and(
                eq(invitations.memberId, members.id),
                isNull(invitations.acceptedAt),
              ),
            ),
        ),
      ),
    );
  return new Map(
    rows.flatMap((r) =>
      r.email && r.bouncedAt
        ? [
            [
              r.id,
              {
                email: r.email,
                on: formatChapterTime(r.bouncedAt, timeZone, "MMM d"),
              },
            ] as const,
          ]
        : [],
    ),
  );
}
