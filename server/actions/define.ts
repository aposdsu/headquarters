import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { auditLog } from "../db/schema.ts";
import { can, loadAccess } from "../permissions/check.ts";
import type { Permission } from "../permissions/list.ts";
import { isOn } from "../features/check.ts";
import type { Feature } from "../features/list.ts";
import { deliverSoon, queuedWorkIn } from "../jobs/outbox.ts";

// Every change in HQ is an action: it checks who is asking,
// their input and their permission, then does its work and writes one audit
// log entry in one transaction. Pages, Server Actions and route handlers only
// call actions, so a phone app's API can call the same ones later. How to add
// one: .claude/skills/actions/SKILL.md.

/** The signed-in member an action runs for. */
export type Actor = { memberId: string };

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: "not-signed-in" }
  | {
      ok: false;
      error: "invalid-input";
      fieldErrors: Record<string, string[]>;
    }
  | { ok: false; error: "forbidden" }
  | { ok: false; error: "not-found" };

/** What the audit log keeps: words and the record's id and name, never the input. */
export type AuditEntry = {
  summary: string;
  recordType: string;
  recordId: string;
  recordName: string;
};

/**
 * Thrown by an action's work when something its input points at doesn't
 * exist (another officer just deleted it, say). The transaction is undone
 * and the action returns `{ ok: false, error: "not-found" }`.
 */
export class NotFound extends Error {
  constructor(what: string) {
    super(`${what} doesn't exist.`);
    this.name = "NotFound";
  }
}

/**
 * Thrown by an action's work when the input is fine on its own but can't be
 * done with what's stored now (moving the last page further down, say). The
 * transaction is undone and the action returns invalid-input for the field.
 */
export class InvalidInput extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = "InvalidInput";
    this.field = field;
  }
}

export type ActionSpec<S extends z.ZodType, T> = {
  /** Area and verb, such as "groups.rename". Stored in the audit log. */
  name: string;
  input: S;
  /**
   * The permission it needs, or "any-member" for something every signed-in
   * member may do, such as uploading a file a later action attaches.
   */
  permission: Permission | "any-member";
  /**
   * For an action a member may also do to their own record without the
   * permission (editing their own profile): the member the input is about.
   * When it's the actor, the permission isn't needed.
   */
  orOwnRecord?: (input: z.output<S>) => string;
  /**
   * The feature switch this action is behind, while the feature is being
   * built. When it's off for the member, the action answers not found.
   */
  feature?: Feature;
  /**
   * The work. Runs inside the transaction; throw to undo everything. Throw
   * `NotFound` for a record that doesn't exist, or `InvalidInput` for input
   * that can't be done now, to refuse instead of failing.
   */
  run: (ctx: { tx: Database; actor: Actor; input: z.output<S> }) => Promise<T>;
  /**
   * The audit log entry, or null when the work changed nothing, such as a
   * retried create that found its record already made.
   */
  audit: (input: z.output<S>, result: T) => AuditEntry | null;
};

export type Action<T> = (
  db: Database,
  actor: Actor | null,
  input: unknown,
) => Promise<ActionResult<T>>;

type Refusal = Exclude<ActionResult<never>, { ok: true }>;
type Checked<S extends z.ZodType> =
  { ok: true; actor: Actor; input: z.output<S> } | Refusal;

/** Steps 1 to 3: who is asking, the feature switch, the input and the permission. */
async function check<S extends z.ZodType>(
  spec: Pick<
    ActionSpec<S, unknown>,
    "input" | "permission" | "feature" | "orOwnRecord"
  >,
  db: Database,
  actor: Actor | null,
  raw: unknown,
): Promise<Checked<S>> {
  if (!actor) return { ok: false, error: "not-signed-in" };

  // A switched-off feature looks like it doesn't exist, so unfinished work stays
  // out of sight of members it isn't switched on for.
  // Access is read here only for actions behind a switch; the rest check
  // their input first, which costs no database read.
  let access = spec.feature ? await loadAccess(db, actor.memberId) : null;
  if (spec.feature && !(await isOn(db, spec.feature, access))) {
    return { ok: false, error: "not-found" };
  }

  const parsed = spec.input.safeParse(raw);
  if (!parsed.success) {
    const { fieldErrors, formErrors } = z.flattenError(parsed.error);
    return {
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        ...(formErrors.length ? { "": formErrors } : {}),
        ...(fieldErrors as Record<string, string[]>),
      },
    };
  }
  const input = parsed.data;

  // Refusals happen before the transaction, so they never hold a connection
  // open or change anything.
  const ownRecord = spec.orOwnRecord?.(input) === actor.memberId;
  if (spec.permission !== "any-member" && !ownRecord) {
    access ??= await loadAccess(db, actor.memberId);
    if (!can(access, spec.permission)) {
      return { ok: false, error: "forbidden" };
    }
  }
  return { ok: true, actor, input };
}

export function defineAction<S extends z.ZodType, T>(
  spec: ActionSpec<S, T>,
): Action<T> {
  return async (db, actor, raw) => {
    const checked = await check(spec, db, actor, raw);
    if (!checked.ok) return checked;
    const { actor: caller, input } = checked;

    try {
      let queued = false;
      const data = await db.transaction(async (tx) => {
        const result = await spec.run({ tx, actor: caller, input });
        const entry = spec.audit(input, result);
        if (entry) {
          await tx.insert(auditLog).values({
            at: now(),
            actorMemberId: caller.memberId,
            action: spec.name,
            ...entry,
          });
        }
        queued = queuedWorkIn(tx);
        return result;
      });
      // Work queued in the outbox goes out once the change has committed.
      if (queued) await deliverSoon();
      return { ok: true, data };
    } catch (error) {
      if (error instanceof NotFound) return { ok: false, error: "not-found" };
      if (error instanceof InvalidInput) {
        return {
          ok: false,
          error: "invalid-input",
          fieldErrors: { [error.field]: [error.message] },
        };
      }
      throw error;
    }
  };
}

export type ReadSpec<S extends z.ZodType, T> = Pick<
  ActionSpec<S, T>,
  "input" | "permission" | "feature"
> & {
  /** The read. Throw `NotFound` for a record that doesn't exist. */
  run: (ctx: { db: Database; actor: Actor; input: z.output<S> }) => Promise<T>;
};

/**
 * A read that needs an action's checks but changes nothing, such as what
 * deleting something would change: the same refusals as defineAction, with
 * no transaction and no audit log entry.
 */
export function defineRead<S extends z.ZodType, T>(
  spec: ReadSpec<S, T>,
): Action<T> {
  return async (db, actor, raw) => {
    const checked = await check(spec, db, actor, raw);
    if (!checked.ok) return checked;
    try {
      const data = await spec.run({
        db,
        actor: checked.actor,
        input: checked.input,
      });
      return { ok: true, data };
    } catch (error) {
      if (error instanceof NotFound) return { ok: false, error: "not-found" };
      throw error;
    }
  };
}
