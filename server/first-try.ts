import { createHmac } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./db/index.ts";
import { auditLog } from "./db/schema.ts";

// A form that makes something new sends an id with it, so sending it twice
// makes one. When the first try's answer is lost and something is changed
// before the second, the first is what's kept, and the member has to be told.
// The audit entry of the first remembers what was sent, as a keyed hash.

/** What a form sent to make something new. */
export type Request = { id: string; hash: string };

const ids = z.array(z.uuid());

/**
 * Lists of ids are people, groups or types that were ticked, so the order they
 * were ticked in isn't a change. Any other list keeps its order.
 */
const anyOrder = (_key: string, value: unknown) =>
  ids.safeParse(value).success ? (value as string[]).toSorted() : value;

/** `sent` is the input with its id, without anything a plain retry changes. */
export function requestOf(
  action: string,
  sent: { id?: string },
): Request | null {
  if (!sent.id) return null;
  // The id is part of what's hashed, so the same words sent twice never match.
  const hash = createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "")
    .update(`request:${action}:${JSON.stringify(sent, anyOrder)}`)
    .digest("hex");
  return { id: sent.id, hash };
}

/** Makes a second send of the same request wait until the first is done. */
export async function takeRequestTurn(
  tx: Database,
  action: string,
  request: Request,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`request:${action}:${request.id}`}, 0))`,
  );
}

/** The hash of what this member's first try with this id sent, when it's kept. */
async function firstHash(
  tx: Database,
  action: string,
  memberId: string,
  id: string,
): Promise<string | null> {
  const [first] = await tx
    .select({ hash: auditLog.requestHash })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, action),
        eq(auditLog.requestId, id),
        eq(auditLog.actorMemberId, memberId),
      ),
    );
  return first?.hash ?? null;
}

/** Whether this member already sent this id, for work that has to tell a retry from someone else's id. */
export const sentBefore = async (
  tx: Database,
  action: string,
  memberId: string,
  id: string,
): Promise<boolean> => (await firstHash(tx, action, memberId, id)) !== null;

/**
 * Whether this member's first try with the same id sent something else. Not
 * for one from before the hash was kept: there's nothing to compare.
 */
export async function sentSomethingElse(
  tx: Database,
  action: string,
  memberId: string,
  request: Request,
): Promise<boolean> {
  const first = await firstHash(tx, action, memberId, request.id);
  return first !== null && first !== request.hash;
}
