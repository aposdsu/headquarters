import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { admins, featureSwitches, systemGrants } from "../db/schema.ts";
import { clearSwitchCache } from "../features/check.ts";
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
  NotFound,
  type ActionResult,
  type Actor,
  type AuditEntry,
} from "./define.ts";

// The Feature switches page's changes. The system admin always may; an admin
// only with the grant the system admin gives, which isn't a permission, so
// that admins can't give it to themselves on the Permissions page.

const ids = z.array(z.uuid()).max(500).default([]);

const input = z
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
  .strict()
  .refine(
    (s) =>
      s.state !== "some" ||
      s.groupIds.length +
        s.positionIds.length +
        s.accountTypeIds.length +
        s.memberIds.length >
        0,
    "Choose at least one person, group, position or account type.",
  );

type Saved = {
  name: Feature;
  summary: string | null;
  before?: string;
  after?: string;
};

const labelOf = (name: Feature) => FEATURES.find((f) => f.name === name)!.label;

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
  { name, state, terms: aboutTerms, ...chosen }: z.output<typeof input>,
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
  // has been on for everyone since.
  if (
    row?.state === state &&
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

function audit(
  _input: unknown,
  { name, summary, before, after }: Saved,
): AuditEntry | null {
  if (!summary) return null;
  return {
    summary,
    recordType: "feature-switch",
    recordId: name,
    recordName: labelOf(name),
    change: { field: "State", before, after },
  };
}

/** The server that saved reads the switch again at once; others within a minute. */
const forgetting =
  <A extends unknown[], R>(action: (...args: A) => Promise<R>) =>
  async (...args: A) => {
    const result = await action(...args);
    clearSwitchCache();
    return result;
  };

export const saveSwitch = forgetting(
  defineAction({
    name: "feature-switches.change",
    input,
    permission: "any-member",
    // Turning on "Start a new term" can start one, which carries over what last
    // term's holders had. That's HQ's own work, allowed by whoever turns it on.
    // Anything else added here that writes them has to be checked.
    permissionGiversCheck: false,
    run: async ({ tx, actor, input }) => {
      if (!(await memberChangesSwitches(tx, actor.memberId))) {
        throw new Forbidden();
      }
      return save(tx, input, actor.memberId);
    },
    audit,
  }),
);

export const saveSwitchAsSystemAdmin = forgetting(
  defineSystemAction({
    name: "feature-switches.change",
    input,
    run: ({ tx, input }) =>
      keepingAccessInStep(tx, () => save(tx, input, null)),
    audit,
  }),
);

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

/**
 * Saves a switch for whoever is asking: the system admin, or a member with the
 * grant. When the terms it asks about have changed since they were shown, it
 * answers with them as they are now. Anyone else is refused before anything
 * they sent is read.
 */
export async function saveSwitchFor(
  db: Database,
  who: Actor | "system-admin" | null,
  input: unknown,
  /** Which system admin, by the name the audit log records. */
  by?: string,
): Promise<ActionResult<Saved> & { terms?: SwitchOnTerm[] }> {
  if (!who) return { ok: false, error: "not-signed-in" };
  if (
    who !== "system-admin" &&
    !(await memberChangesSwitches(db, who.memberId))
  ) {
    return { ok: false, error: "forbidden" };
  }
  const result =
    who === "system-admin"
      ? await saveSwitchAsSystemAdmin(db, input, { by })
      : await saveSwitch(db, who, input);
  return !result.ok &&
    result.error === "invalid-input" &&
    result.fieldErrors.terms
    ? { ...result, terms: await termsAtSwitchOn(db) }
    : result;
}
