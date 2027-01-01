import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { CHECK_THIS } from "../../lib/refusals.ts";
import {
  recordAudit,
  type AuditActor,
  type AuditRecord,
} from "../audit-record.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import {
  requestOf,
  sentSomethingElse,
  takeRequestTurn,
  type Request,
} from "../first-try.ts";
import { loadMemberNames } from "../members/name.ts";
import {
  lastAdminMessage,
  whoCanChangePermissions,
} from "../permissions/last-admin.ts";
import { can, loadAccess, type Access } from "../permissions/check.ts";
import { countReopened } from "../position-holdings.ts";
import { rememberTerm } from "../term-source.ts";
import {
  addressesToCheck,
  type AddressToCheck,
  type CheckedAddress,
} from "../members/address-check.ts";
import {
  giversOnly,
  givingCauses,
  newlyGiving,
  type RefusalPlace,
  permissionGivings,
  termGivings,
  termGivingsDiffer,
} from "../permissions/givers.ts";
import type { Permission } from "../permissions/list.ts";
import { isOn } from "../features/check.ts";
import type { Feature } from "../features/list.ts";
import { deliverQueued } from "../jobs/outbox.ts";
import { keepingAccessInStep } from "../messages/access.ts";

// Every change in HQ is an action: it checks who is asking,
// their input and their permission, then does its work and writes one audit
// log entry in one transaction. Pages, Server Actions and route handlers only
// call actions, so a phone app's API can call the same ones later. How to add
// one: .claude/skills/actions/SKILL.md.

/** The signed-in member an action runs for. */
export type Actor = { memberId: string };

export type ActionResult<T> =
  | {
      ok: true;
      data: T;
      /**
       * It's a second try and the first one went through, with something else
       * in it: `data` is what the first made, and what changed wasn't saved.
       */
      keptFirst?: true;
    }
  | { ok: false; error: "not-signed-in" }
  | {
      ok: false;
      error: "invalid-input";
      fieldErrors: Record<string, string[]>;
      /** Nothing was saved: ask whether these addresses are right first. */
      check?: AddressToCheck[];
    }
  | { ok: false; error: "forbidden" }
  | { ok: false; error: "not-found" }
  | { ok: false; error: "closed" };

/**
 * What the audit log keeps: words, the record's id and name, and the field
 * that changed with its values where they're safe to keep; never the input.
 */
export type AuditEntry = Omit<AuditRecord, "action">;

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
  /** Every field's messages; just this one's unless the work found several. */
  readonly fieldErrors: Record<string, string[]>;
  constructor(
    field: string,
    message: string,
    fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "InvalidInput";
    this.field = field;
    this.fieldErrors = fieldErrors ?? { [field]: [message] };
  }
}

/** Undoes work that changes who can change permissions, by someone who can't. */
class GiversOnly extends InvalidInput {
  readonly say: (db: Database) => Promise<string>;
  constructor(say: (db: Database) => Promise<string>) {
    super("", "Only someone who can change permissions can do this.");
    this.say = say;
  }
}

/** Undoes work that needs a question answered first (`askFirst`). */
class CheckAddresses extends InvalidInput {
  readonly people: AddressToCheck[];
  constructor(people: AddressToCheck[]) {
    super("", "Check their email addresses first, then try again.");
    this.people = people;
  }
}

/**
 * Thrown by an action's work when the permission it needs depends on the
 * record (a member with an account or without one, say). The transaction is
 * undone and the action returns `{ ok: false, error: "forbidden" }`.
 */
export class Forbidden extends Error {
  constructor() {
    super("Not allowed.");
    this.name = "Forbidden";
  }
}

/**
 * Thrown by an action's work when the record has closed and can't change any
 * more (a task past its closing day). The transaction is undone and the
 * action returns `{ ok: false, error: "closed" }`.
 */
export class Closed extends Error {
  constructor(what: string) {
    super(`${what} has closed.`);
    this.name = "Closed";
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
   * The work could take "Change permissions" away from someone (removing an
   * admin, a grant or a position holder, locking someone out). It's undone
   * with the one last-admin refusal when it leaves nobody who can change
   * permissions.
   */
  lastAdminCheck?: true;
  /**
   * The work writes what decides who can change permissions (positions and
   * who holds them, statuses, roles, grants, overrides, the admin role, or
   * whether a member is removed). It's undone when it changes that and the
   * actor can't change permissions themself. It can say where the
   * refusal is read, for its words. False when all it writes there is HQ's
   * own work and not the actor's, with the reason beside it.
   */
  permissionGiversCheck?: boolean | RefusalPlace;
  /**
   * The work assigns roles, which "Assign roles" allows, so the refusal for
   * someone who can't change permissions doesn't apply. The address check
   * before permissions go to someone with no account, and keeping access in
   * step, still do.
   */
  assignsRoles?: true;
  /**
   * How it takes the lock that either check above needs, in place of
   * `lockLastAdminCheck`, when it can't wait for it without end. With `once`,
   * it also has to make a second send of the same wait until the first is done.
   */
  takeTurn?: (tx: Database) => Promise<void>;
  /**
   * The work. Runs inside the transaction; throw to undo everything. Throw
   * `NotFound` for a record that doesn't exist, `Closed` for one that can't
   * change any more, or `InvalidInput` for input that can't be done now, to
   * refuse instead of failing.
   */
  run: (ctx: { tx: Database; actor: Actor; input: z.output<S> }) => Promise<T>;
  /**
   * The audit log entry, one for each record when a single change covers
   * several, or null when the work changed nothing, such as a retried create
   * that found its record already made.
   */
  audit: (input: z.output<S>, result: T) => AuditEntry | AuditEntry[] | null;
  /**
   * For one that makes something new with an id its form sent: what was sent,
   * under that `id`. Its work answers a repeat with what the first try made
   * and no audit entry, and the result then says when this one differed. Leave
   * out anything a plain retry can change, such as a token.
   */
  once?: (input: z.output<S>) => { id?: string };
};

export type Action<T> = (
  db: Database,
  actor: Actor | null,
  input: unknown,
  options?: ActionOptions,
) => Promise<ActionResult<T>>;

export type ActionOptions = {
  /**
   * Save nothing, and answer with `check`, when this would let someone change
   * permissions whose address is worth checking first. A screen that can ask
   * sets it.
   */
  askFirst?: boolean;
  /** The addresses it asked about that are right: one corrected since is asked about again. */
  checked?: readonly CheckedAddress[];
  /** For a system action, the signed-in system admin's name (systemAdminVisit), so its audit entry names them. */
  by?: string;
};

type Refusal = Exclude<ActionResult<never>, { ok: true }>;
type Checked<S extends z.ZodType> =
  | {
      ok: true;
      actor: Actor;
      input: z.output<S>;
    }
  | Refusal;

export function parse<S extends z.ZodType>(
  schema: S,
  raw: unknown,
): { ok: true; input: z.output<S> } | Refusal {
  // A rule's own message wins; without one, plain words instead of the
  // library's.
  const parsed = schema.safeParse(raw, { error: () => CHECK_THIS });
  if (parsed.success) return { ok: true, input: parsed.data };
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

  const parsed = parse(spec.input, raw);
  if (!parsed.ok) return parsed;
  const { input } = parsed;

  // Refusals happen before the transaction, so they never hold a connection
  // open or change anything.
  if (needsPermission(spec, actor, input)) {
    access ??= await loadAccess(db, actor.memberId);
    if (!can(access, spec.permission)) {
      return { ok: false, error: "forbidden" };
    }
  }
  return { ok: true, actor, input };
}

/** Whether the action's own permission decides, or anyone may do it to their own record. */
function needsPermission<S extends z.ZodType>(
  spec: Pick<ActionSpec<S, unknown>, "permission" | "orOwnRecord">,
  actor: Actor,
  input: z.output<S>,
): spec is typeof spec & { permission: Permission } {
  return (
    spec.permission !== "any-member" &&
    spec.orOwnRecord?.(input) !== actor.memberId
  );
}

export function defineAction<S extends z.ZodType, T>(
  spec: ActionSpec<S, T>,
): Action<T> {
  return async (db, actor, raw, options) => {
    const checked = await check(spec, db, actor, raw);
    if (!checked.ok) return checked;
    const { actor: caller, input } = checked;
    return perform(
      db,
      spec,
      { memberId: caller.memberId },
      input,
      (tx) => spec.run({ tx, actor: caller, input }),
      (spec.permissionGiversCheck || spec.lastAdminCheck) &&
        (async (tx, work) => {
          await (spec.takeTurn ?? lockLastAdminCheck)(tx);
          const access = await accessNow(
            tx,
            caller,
            needsPermission(spec, caller, input) ? spec.permission : undefined,
          );
          if (!spec.permissionGiversCheck) return work();
          return keepingWhoGivesPermissions(tx, access, work, {
            ...options,
            assigns: spec.assignsRoles === true,
            place:
              spec.permissionGiversCheck === true
                ? "save"
                : spec.permissionGiversCheck,
          });
        }),
      spec.once && requestOf(spec.name, spec.once(input)),
      spec.takeTurn !== undefined,
    );
  };
}

export type SystemActionSpec<S extends z.ZodType, T> = Pick<
  ActionSpec<S, T>,
  "name" | "input" | "audit" | "lastAdminCheck" | "permissionGiversCheck"
> & {
  /** `by`: the system admin's name, as its audit entry records it. */
  run: (ctx: {
    tx: Database;
    input: z.output<S>;
    by: string | null;
  }) => Promise<T>;
};

/**
 * An action for a system admin, who is no member, so it has no permissions to
 * check and its audit entries record the system admin (`options.by`) as who
 * made the change. Its caller must have checked the visit is a system
 * admin's (systemAdminVisit) first.
 */
export function defineSystemAction<S extends z.ZodType, T>(
  spec: SystemActionSpec<S, T>,
): (
  db: Database,
  input: unknown,
  options?: ActionOptions,
) => Promise<ActionResult<T>> {
  return async (db, raw, options) => {
    const parsed = parse(spec.input, raw);
    if (!parsed.ok) return parsed;
    const { input } = parsed;
    return perform(
      db,
      spec,
      options?.by ? { systemAdmin: options.by } : "system-admin",
      input,
      (tx) => spec.run({ tx, input, by: options?.by ?? null }),
      spec.permissionGiversCheck && options?.askFirst
        ? async (tx, work) => {
            await lockLastAdminCheck(tx);
            return askingFirst(tx, work, options.checked);
          }
        : undefined,
    );
  };
}

/** Step 4 on: the work and its audit entry in one transaction, and its refusals. */
async function perform<S extends z.ZodType, T>(
  db: Database,
  spec: Pick<
    ActionSpec<S, T>,
    "name" | "audit" | "lastAdminCheck" | "permissionGiversCheck"
  >,
  actor: AuditActor,
  input: z.output<S>,
  runs: (tx: Database) => Promise<T>,
  guard?: false | ((tx: Database, work: () => Promise<T>) => Promise<T>),
  request?: Request | null,
  /** Its own turn makes a second send wait, for no longer than it chose. */
  hasOwnTurn = false,
): Promise<ActionResult<T>> {
  // Those two checks mark the work that decides who holds what, and so who has
  // a feature through a position, a group or a status, or can sign in at all.
  // Inside the lock they take, so nobody else's change is missed.
  const run =
    spec.lastAdminCheck || spec.permissionGiversCheck !== undefined
      ? (tx: Database) => keepingAccessInStep(tx, () => runs(tx))
      : runs;
  try {
    let committed: object | undefined;
    const { data, keptFirst } = await db.transaction(async (tx) => {
      committed = tx;
      // Before any other lock, so two sends at once make one and both hear so.
      if (request && !hasOwnTurn) await takeRequestTurn(tx, spec.name, request);
      const work = () =>
        spec.lastAdminCheck
          ? keepingSomeoneWhoCanChangePermissions(tx, () => run(tx))
          : run(tx);
      const result = await (guard ? guard(tx, work) : work());
      const entries = [spec.audit(input, result) ?? []].flat();
      const at = now();
      for (const [i, entry] of entries.entries()) {
        await recordAudit(
          tx,
          actor,
          { action: spec.name, ...entry },
          at,
          i === 0 ? request : null,
        );
      }
      const keptFirst =
        request &&
        !entries.length &&
        typeof actor === "object" &&
        "memberId" in actor &&
        (await sentSomethingElse(tx, spec.name, actor.memberId, request));
      return { data: result, keptFirst };
    });
    // Work queued in the outbox goes out once the change has committed.
    if (committed) await deliverQueued(db, committed);
    return { ok: true, data, ...(keptFirst && { keptFirst: true as const }) };
  } catch (error) {
    if (error instanceof NotFound) return { ok: false, error: "not-found" };
    if (error instanceof Forbidden) return { ok: false, error: "forbidden" };
    if (error instanceof Closed) return { ok: false, error: "closed" };
    if (error instanceof GiversOnly) {
      // Read once the work is undone: deleting someone clears their name.
      return {
        ok: false,
        error: "invalid-input",
        fieldErrors: { "": [await error.say(db)] },
      };
    }
    if (error instanceof InvalidInput) {
      return {
        ok: false,
        error: "invalid-input",
        fieldErrors: error.fieldErrors,
        ...(error instanceof CheckAddresses && { check: error.people }),
      };
    }
    throw error;
  }
}

/**
 * One change at a time to who can change permissions: otherwise two admins
 * removing each other at once would each still see the other and both go
 * through. Every `lastAdminCheck` and `permissionGiversCheck` action takes it
 * before it locks any row, so a transaction that locks rows and then runs one
 * takes it first too, or they can deadlock. So does correcting the address of
 * someone with no account, which letting them change permissions asks about.
 */
export async function lockLastAdminCheck(tx: Database): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('last-admin'))`);
}

/**
 * What someone may do once it's their turn, for work that takes the lock
 * above: call it straight after. Refuses with `Forbidden` when they're no
 * longer in the chapter, or no longer have `permission`.
 */
export async function accessNow(
  tx: Database,
  actor: Actor,
  permission?: Permission,
): Promise<Access> {
  const access = await loadAccess(tx, actor.memberId);
  const [here] = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, actor.memberId), isNull(members.removedAt)));
  if (!here || (permission && !can(access, permission))) throw new Forbidden();
  return access;
}

async function keepingSomeoneWhoCanChangePermissions<T>(
  tx: Database,
  run: () => Promise<T>,
): Promise<T> {
  await lockLastAdminCheck(tx);
  const before = await whoCanChangePermissions(tx);
  const result = await run();
  if (before.size > 0 && (await whoCanChangePermissions(tx)).size === 0) {
    // ponytail: names one person even when a change took it from several at
    // once; the refusal's words only have the one-person form.
    const [first] = before;
    const name = (await loadMemberNames(tx, [first])).get(first)?.name ?? "";
    throw new InvalidInput("", lastAdminMessage(name));
  }
  return result;
}

/**
 * Undoes work that changes who can change permissions, when the actor can't
 * do that themself. The caller holds the lock, and read `access` under it, so
 * neither can change meanwhile. The rule is about what the work did, so it holds however
 * an action gets there, and work that leaves it as it was goes through.
 */
async function keepingWhoGivesPermissions<T>(
  tx: Database,
  access: Access,
  work: () => Promise<T>,
  options: ActionOptions & { place: RefusalPlace; assigns?: boolean },
): Promise<T> {
  if (options.assigns || can(access, "change-permissions")) {
    return options.askFirst ? askingFirst(tx, work, options.checked) : work();
  }
  const before = await permissionGivings(tx);
  const result = await work();
  const causes = await givingCauses(tx, before, await permissionGivings(tx));
  if (causes) {
    throw new GiversOnly((db) => giversOnly(db, access, causes, options.place));
  }
  return result;
}

/**
 * Someone's own change to a term's dates, which decide when its positions and
 * roles count, or to the time zone, which decides what day it is. Refused with
 * `refusal`, and undone, when it changes who can change permissions and they
 * can't. Call it with the lock held, and before what HQ does by itself once the
 * term has changed, which isn't theirs.
 */
export async function changingTerm<T>(
  tx: Database,
  actor: Actor,
  permission: Permission,
  refusal: string,
  change: () => Promise<T>,
): Promise<T> {
  const access = await accessNow(tx, actor, permission);
  // Before it changes which term today is in.
  await rememberTerm(tx);
  const changed = async () => {
    const result = await change();
    await countReopened(tx);
    return result;
  };
  if (can(access, "change-permissions")) return changed();
  const before = await termGivings(tx);
  const result = await changed();
  if (termGivingsDiffer(before, await termGivings(tx))) {
    throw new InvalidInput("", refusal);
  }
  return result;
}

/** Thrown to undo what was only tried. */
class Undo extends Error {}

/**
 * Tries a change and undoes it, whatever happens: why it would be refused as a
 * whole, or null. For a form that asks something first. A field that's wrong
 * in itself is the save's to refuse.
 */
export async function wouldBeRefused(
  db: Database,
  change: (tx: Database) => Promise<unknown>,
): Promise<string | null> {
  try {
    return await db.transaction(async (tx) => {
      await change(tx);
      throw new Undo();
    });
  } catch (error) {
    if (error instanceof Undo) return null;
    if (!(error instanceof InvalidInput)) throw error;
    return error.field === "" ? error.message : null;
  }
}

/**
 * Undoes work that lets someone change permissions whose address is worth
 * checking, so the screen can ask.
 */
async function askingFirst<T>(
  tx: Database,
  work: () => Promise<T>,
  checked?: readonly CheckedAddress[],
): Promise<T> {
  const before = await permissionGivings(tx);
  const result = await work();
  const people = await addressesToCheck(
    tx,
    newlyGiving(before, await permissionGivings(tx)),
    checked,
  );
  if (people.length > 0) throw new CheckAddresses(people);
  return result;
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
 * no transaction and no audit log entry. Throw `Forbidden` when the
 * permission it needs depends on the record.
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
      if (error instanceof Forbidden) return { ok: false, error: "forbidden" };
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
