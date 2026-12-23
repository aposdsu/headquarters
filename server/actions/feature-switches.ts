import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { admins, featureSwitches, systemGrants } from "../db/schema.ts";
import { clearSwitchCache } from "../features/check.ts";
import { FEATURES, type Feature } from "../features/list.ts";
import { loadAudience, storeSwitch, type Target } from "../features/store.ts";
import { loadMemberNames } from "../members/name.ts";
import { recordTermsAtSwitchOn, type SwitchOnTerms } from "../term-start.ts";
import {
  CHANGE_FEATURE_SWITCHES,
  memberChangesSwitches,
} from "../system-access.ts";
import {
  defineAction,
  defineSystemAction,
  Forbidden,
  NotFound,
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
    /** For "Start a new term": the terms they were shown, and said yes to. */
    terms: z.object({ carry: ids, leave: ids }).optional(),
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

type Saved = { name: Feature; summary: string | null; terms?: SwitchOnTerms };

const labelOf = (name: Feature) => FEATURES.find((f) => f.name === name)!.label;

const key = (targets: Target[]) =>
  [...new Set(targets.map((t) => `${t.kind}:${t.id}`))].sort().join();

async function save(
  tx: Database,
  { name, state, terms: agreed, ...chosen }: z.output<typeof input>,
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
  // Turning this one on decides what HQ does with the terms there already.
  const terms =
    name === "start-a-term" && state === "everyone"
      ? await recordTermsAtSwitchOn(tx, agreed)
      : undefined;
  await storeSwitch(tx, { name, state, targets, at: now(), memberId });
  let on = state === "off" ? "off" : "on for everyone";
  if (state === "some") {
    const names = (await loadAudience(tx, name)).map((a) => a.name).sort();
    on = `on for some people (${names.join(", ")})`;
  }
  return { name, summary: `Turned ${labelOf(name)} ${on}`, terms };
}

function audit(_input: unknown, saved: Saved): AuditEntry[] {
  const { name, summary, terms } = saved;
  if (!summary) return [];
  const names = (list: { name: string }[]) =>
    list.map((t) => t.name).join(", ");
  return [
    summary,
    // Placeholder copy for both, not yet worded by the designer.
    ...(terms?.carry.length
      ? [`Agreed to HQ carrying last term over to ${names(terms.carry)}`]
      : []),
    ...(terms?.leave.length
      ? [`Agreed to HQ leaving ${names(terms.leave)} as set up by hand`]
      : []),
  ].map((text) => ({
    summary: text,
    recordType: "feature-switch",
    recordId: name,
    recordName: labelOf(name),
  }));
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
    run: ({ tx, input }) => save(tx, input, null),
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
