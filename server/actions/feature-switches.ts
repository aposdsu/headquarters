import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { admins, featureSwitches, systemGrants } from "../db/schema.ts";
import { clearSwitchCache, defaultState } from "../features/check.ts";
import { FEATURES, type Feature } from "../features/list.ts";
import { loadAudience, storeSwitch, type Target } from "../features/store.ts";
import { loadMemberNames } from "../members/name.ts";
import { keepingAccessInStep } from "../messages/access.ts";
import {
  settleTermsAtSwitchOn,
  termsAtSwitchOn,
  type SwitchOnTerm,
} from "../term-start.ts";
import {
  CHANGE_FEATURE_SWITCHES,
  memberChangesSwitches,
} from "../system-access.ts";
import {
  defineAction,
  defineSystemAction,
  Forbidden,
  InvalidInput,
  NotFound,
  parse,
  type Action,
  type ActionOptions,
  type ActionResult,
  type Actor,
  type AuditEntry,
} from "./define.ts";

// The Feature switches page's changes. The system admin always may; an admin
// only with the grant the system admin gives, which isn't a permission, so
// that admins can't give it to themselves on the Permissions page.

const ids = z.array(z.uuid()).max(500).default([]);

const change = z
  .object({
    name: z.enum(FEATURES.map((f) => f.name) as [Feature, ...Feature[]]),
    state: z.enum(["off", "some", "everyone"]),
    groupIds: ids,
    positionIds: ids,
    accountTypeIds: ids,
    memberIds: ids,
    /** For "Start a new term": which terms they chose HQ carries over. */
    terms: z
      .object({
        carry: ids,
        leave: ids,
        /** The first day the question showed for each term, by its id. */
        firstDays: z.record(z.uuid(), z.iso.date()).optional(),
      })
      .optional(),
  })
  .strict();

type Change = z.output<typeof change>;

const nobodyChosen = (c: Change) =>
  c.state === "some" &&
  c.groupIds.length +
    c.positionIds.length +
    c.accountTypeIds.length +
    c.memberIds.length ===
    0;

const NOBODY = "Choose at least one person, group, position or account type.";

/** One change sent alone, checked for nobody chosen with the field's words. */
const alone = change.refine((c) => !nobodyChosen(c), NOBODY);

/** Several switches, saved together or not at all. */
const changes = z
  .object({ changes: z.array(change).min(1).max(FEATURES.length) })
  .strict()
  .refine(
    ({ changes }) =>
      new Set(changes.map((c) => c.name)).size === changes.length,
    "Each feature can be changed only once in a save.",
  );

type Saved = {
  name: Feature;
  summary: string | null;
  before?: string;
  after?: string;
};

const entryOf = (name: Feature) => FEATURES.find((f) => f.name === name)!;
const labelOf = (name: Feature) => entryOf(name).label;

const key = (targets: Target[]) =>
  [...new Set(targets.map((t) => `${t.kind}:${t.id}`))].sort().join();

/** "A, B and C", with none left out of the record. */
const listed = (names: string[]) =>
  [names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ");

/** What someone chose for the terms there were, after "on for everyone". */
function choiceMade({ carry, leave }: { carry: string[]; leave: string[] }) {
  if (!carry.length) return leave.length ? ", carrying over no terms" : "";
  const rest = leave.length
    ? ` and leaving ${listed(leave)} as ${leave.length > 1 ? "they are" : "it is"}`
    : "";
  return `, carrying over ${listed(carry)}${rest}`;
}

async function save(
  tx: Database,
  { name, state, terms: aboutTerms, ...chosen }: Change,
  memberId: string | null,
): Promise<Saved> {
  const of = (kind: Target["kind"], list: string[]) =>
    list.map((id) => ({ kind, id }));
  const targets = [
    ...of("group", chosen.groupIds),
    ...of("position", chosen.positionIds),
    ...of("account-type", chosen.accountTypeIds),
    ...of("member", chosen.memberIds),
  ];
  const [row] = await tx
    .select()
    .from(featureSwitches)
    .where(eq(featureSwitches.name, name));
  // Saving what's already there records nothing, and keeps the date a switch
  // has been on for everyone since. One never saved is at its default.
  if (
    (row?.state ?? defaultState()) === state &&
    (state !== "some" || key(await loadAudience(tx, name)) === key(targets))
  ) {
    return { name, summary: null };
  }
  const before = await stateWords(tx, name, row?.state ?? "off");
  await storeSwitch(tx, { name, state, targets, at: now(), memberId });
  // In the same transaction, so no term can start before this is settled.
  const settled =
    name === "start-a-term" && state === "everyone"
      ? await settleTermsAtSwitchOn(tx, aboutTerms)
      : null;
  const after = await stateWords(tx, name, state);
  let on = after.charAt(0).toLowerCase() + after.slice(1);
  if (settled) on += choiceMade(settled);
  return { name, summary: `Turned ${labelOf(name)} ${on}`, before, after };
}

/** A switch's state in words: "Off", "On for everyone" or who it's on for. */
async function stateWords(tx: Database, name: Feature, state: string) {
  if (state === "everyone") return "On for everyone";
  if (state !== "some") return "Off";
  const names = (await loadAudience(tx, name)).map((a) => a.name).sort();
  return `On for some people (${names.join(", ")})`;
}

/**
 * Saves each change in turn, in the one transaction. One that can't be saved
 * undoes them all, and its message names it, keyed by the switch's name.
 */
async function saveAll(
  tx: Database,
  list: Change[],
  memberId: string | null,
): Promise<Saved[]> {
  const saved: Saved[] = [];
  for (const c of list) {
    const { label, notReady } = entryOf(c.name);
    if (notReady && c.state !== "off") {
      throw new InvalidInput(c.name, `${label} stays off. ${notReady}`);
    }
    if (nobodyChosen(c)) {
      throw new InvalidInput(
        c.name,
        `${label} can't be saved yet: choose at least one person for it, or pick Off or Everyone.`,
      );
    }
    saved.push(await save(tx, c, memberId));
  }
  return saved;
}

function entry({ name, summary, before, after }: Saved): AuditEntry | null {
  if (!summary) return null;
  return {
    summary,
    recordType: "feature-switch",
    recordId: name,
    recordName: labelOf(name),
    change: { field: "State", before, after },
  };
}

const auditAll = (_input: unknown, saved: Saved[]) =>
  saved.flatMap((s) => entry(s) ?? []);

/** The server that saved reads the switch again at once; others within a minute. */
const forgetting =
  <A extends unknown[], R>(action: (...args: A) => Promise<R>) =>
  async (...args: A) => {
    const result = await action(...args);
    clearSwitchCache();
    return result;
  };

export const saveSwitches = forgetting(
  defineAction({
    name: "feature-switches.change",
    input: changes,
    permission: "any-member",
    // Turning on "Start a new term" can start one, which carries over what last
    // term's holders had. That's the app's own work, allowed by whoever turns
    // it on. Anything else added here that writes them has to be checked.
    permissionGiversCheck: false,
    run: async ({ tx, actor, input }) => {
      if (!(await memberChangesSwitches(tx, actor.memberId))) {
        throw new Forbidden();
      }
      return saveAll(tx, input.changes, actor.memberId);
    },
    audit: auditAll,
  }),
);

export const saveSwitchesAsSystemAdmin = forgetting(
  defineSystemAction({
    name: "feature-switches.change",
    input: changes,
    run: ({ tx, input }) =>
      keepingAccessInStep(tx, () => saveAll(tx, input.changes, null)),
    audit: auditAll,
  }),
);

/**
 * One change's answer: what it saved, or, when what was sent is wrong, the
 * errors by field, as a save of one switch has always answered.
 */
function answerFor(
  result: ActionResult<Saved[]>,
  input: unknown,
): ActionResult<Saved> {
  if (result.ok) return { ...result, data: result.data[0] };
  if (result.error === "invalid-input" && !result.fieldErrors.terms) {
    const own = parse(alone, input);
    if (!own.ok) return own;
  }
  return result;
}

/** One switch, saved the way several are. */
export async function saveSwitch(
  db: Database,
  actor: Actor | null,
  input: unknown,
  options?: ActionOptions,
): Promise<ActionResult<Saved>> {
  return answerFor(
    await saveSwitches(db, actor, { changes: [input] }, options),
    input,
  );
}

/** One switch, saved the way several are, as the system admin. */
export async function saveSwitchAsSystemAdmin(
  db: Database,
  input: unknown,
  options?: ActionOptions,
): Promise<ActionResult<Saved>> {
  return answerFor(
    await saveSwitchesAsSystemAdmin(db, { changes: [input] }, options),
    input,
  );
}

const person = z.object({ memberId: z.uuid() }).strict();
type Granted = { id: string; name: string; changed: boolean };

const nameOf = async (tx: Database, memberId: string) =>
  (await loadMemberNames(tx, [memberId])).get(memberId)?.name ?? "";

const granted =
  (summary: string) =>
  (_input: unknown, g: Granted): AuditEntry | null =>
    g.changed
      ? { summary, recordType: "member", recordId: g.id, recordName: g.name }
      : null;

export const allowSwitchChangesAsSystemAdmin = defineSystemAction({
  name: "feature-switches.allow",
  input: person,
  run: async ({ tx, input: { memberId } }) => {
    const [admin] = await tx
      .select({ memberId: admins.memberId })
      .from(admins)
      .where(eq(admins.memberId, memberId));
    if (!admin) throw new NotFound("That admin");
    const made = await tx
      .insert(systemGrants)
      .values({ memberId, permission: CHANGE_FEATURE_SWITCHES })
      .onConflictDoNothing()
      .returning({ memberId: systemGrants.memberId });
    return {
      id: memberId,
      name: await nameOf(tx, memberId),
      changed: made.length > 0,
    };
  },
  audit: granted("Let them change feature switches"),
});

export const removeSwitchChangesAsSystemAdmin = defineSystemAction({
  name: "feature-switches.disallow",
  input: person,
  run: async ({ tx, input: { memberId } }) => {
    const gone = await tx
      .delete(systemGrants)
      .where(
        and(
          eq(systemGrants.memberId, memberId),
          eq(systemGrants.permission, CHANGE_FEATURE_SWITCHES),
        ),
      )
      .returning({ memberId: systemGrants.memberId });
    return {
      id: memberId,
      name: await nameOf(tx, memberId),
      changed: gone.length > 0,
    };
  },
  audit: granted("Stopped them changing feature switches"),
});

type SystemAction<T> = (
  db: Database,
  input: unknown,
  options?: ActionOptions,
) => Promise<ActionResult<T>>;

/**
 * Saves for whoever is asking: the system admin, or a member with the grant.
 * When the terms it asks about have changed since they were shown, it answers
 * with them as they are now. Anyone else is refused before anything they sent
 * is read.
 */
const forWhoever =
  <T>(asMember: Action<T>, asSystemAdmin: SystemAction<T>) =>
  async (
    db: Database,
    who: Actor | "system-admin" | null,
    input: unknown,
    /** Which system admin, by the name the audit log records. */
    by?: string,
  ): Promise<ActionResult<T> & { terms?: SwitchOnTerm[] }> => {
    if (!who) return { ok: false, error: "not-signed-in" };
    if (
      who !== "system-admin" &&
      !(await memberChangesSwitches(db, who.memberId))
    ) {
      return { ok: false, error: "forbidden" };
    }
    const result =
      who === "system-admin"
        ? await asSystemAdmin(db, input, { by })
        : await asMember(db, who, input);
    return !result.ok &&
      result.error === "invalid-input" &&
      result.fieldErrors.terms
      ? { ...result, terms: await termsAtSwitchOn(db) }
      : result;
  };

/** One switch. */
export const saveSwitchFor = forWhoever(saveSwitch, saveSwitchAsSystemAdmin);

/** Several switches, all of them or none. */
export const saveSwitchesFor = forWhoever(
  saveSwitches,
  saveSwitchesAsSystemAdmin,
);
