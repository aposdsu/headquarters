import { and, eq, isNull, sql } from "drizzle-orm";
import { recordAudit } from "../audit-record.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  featureSwitchAudience,
  featureSwitches,
  groups,
  members,
  positions,
} from "../db/schema.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { FEATURES, isFeature } from "./list.ts";

// The developers' feature switch command (scripts/switch.ts): lists the
// switches and changes one when nobody can sign in to the Feature switches
// page. It has no member behind it, so every change is a developer's.

const STATES = ["off", "some", "everyone"] as const;
type State = (typeof STATES)[number];

const NOTHING_CHANGED = "Nothing was changed.";

/** A refusal for the person running the command. Nothing was changed. */
export class SwitchCommandError extends Error {
  constructor(message: string) {
    super(`${message} ${NOTHING_CHANGED}`);
    this.name = "SwitchCommandError";
  }
}

export type SwitchRow = {
  name: string;
  label: string;
  /** "unset" until the switch has been changed once. */
  state: State | "unset";
  /** Who a switch on for some people is on for, such as "Testers (group)". */
  audience: string[];
  changedAt: Date | null;
  changedBy: string | null;
};

const KINDS = ["group", "position", "type", "member"] as const;
type Kind = (typeof KINDS)[number];
type Target = { kind: Kind; id: string; name: string };

/** Every switch in the code's order, with its state, audience and last change. */
export async function listSwitches(db: Database): Promise<SwitchRow[]> {
  const [rows, audience, changers] = await Promise.all([
    db.select().from(featureSwitches),
    db
      .select({
        switchName: featureSwitchAudience.switchName,
        group: groups.name,
        position: positions.name,
        type: accountTypes.name,
        member: memberNameColumns,
      })
      .from(featureSwitchAudience)
      .leftJoin(groups, eq(groups.id, featureSwitchAudience.groupId))
      .leftJoin(positions, eq(positions.id, featureSwitchAudience.positionId))
      .leftJoin(
        accountTypes,
        eq(accountTypes.id, featureSwitchAudience.accountTypeId),
      )
      .leftJoin(members, eq(members.id, featureSwitchAudience.memberId)),
    db.select(memberNameColumns).from(members),
  ]);
  const byName = new Map(rows.map((r) => [r.name, r]));
  const changerName = new Map(changers.map((m) => [m.id, memberName(m)]));
  return FEATURES.map((f) => {
    const row = byName.get(f.name);
    const who = audience
      .filter((a) => a.switchName === f.name)
      .map((a) =>
        a.group !== null
          ? `${a.group} (group)`
          : a.position !== null
            ? `${a.position} (position)`
            : a.type !== null
              ? `${a.type} (account type)`
              : `${a.member ? memberName(a.member) : "?"} (member)`,
      );
    return {
      name: f.name,
      label: f.label,
      state: row?.state ?? "unset",
      // Kept when a switch goes off or to everyone, but only "some" uses it.
      audience: who,
      changedAt: row?.changedAt ?? null,
      changedBy: !row?.changedAt
        ? null
        : row.changedByMemberId
          ? (changerName.get(row.changedByMemberId) ?? "a member")
          : "a developer",
    };
  });
}

/** The text `pnpm switch list` prints: one line per switch. */
export function formatList(rows: SwitchRow[]): string {
  const width = Math.max(...rows.map((r) => r.name.length));
  return rows
    .map((r) => {
      const on =
        r.state === "some"
          ? `some: ${r.audience.join(", ")}`
          : r.state === "unset"
            ? "unset (off in production, on elsewhere)"
            : r.state;
      const changed = r.changedAt
        ? `changed ${r.changedAt.toISOString().slice(0, 16).replace("T", " ")} UTC by ${r.changedBy}`
        : "never changed";
      return `${r.name.padEnd(width)}  ${on}  (${changed})`;
    })
    .join("\n");
}

/** Finds the one group, position, account type or member a name means. */
async function resolve(db: Database, text: string): Promise<Target> {
  const colon = text.indexOf(":");
  const prefix = colon > 0 ? text.slice(0, colon).trim().toLowerCase() : "";
  const kind = KINDS.find((k) => k === prefix);
  const wanted = (kind ? text.slice(colon + 1) : text).trim().toLowerCase();
  if (!wanted) {
    throw new SwitchCommandError(`"${text}" doesn't name anyone.`);
  }
  const kinds = kind ? [kind] : KINDS;
  const found: Target[] = [];
  for (const k of kinds) found.push(...(await candidates(db, k, wanted)));
  if (found.length === 0) {
    throw new SwitchCommandError(
      `"${text}" doesn't match any group, position, account type or member.`,
    );
  }
  if (found.length > 1) {
    const options = found.map((f) => `${f.kind}:${f.name}`).join(", ");
    throw new SwitchCommandError(
      `"${text}" matches more than one (${options}). Name one as kind:name, and use a member's email when two share a name.`,
    );
  }
  return found[0]!;
}

async function candidates(
  db: Database,
  kind: Kind,
  wanted: string,
): Promise<Target[]> {
  switch (kind) {
    case "group":
      return (
        await db
          .select({ id: groups.id, name: groups.name })
          .from(groups)
          .where(
            and(
              sql`lower(${groups.name}) = ${wanted}`,
              isNull(groups.deletedAt),
            ),
          )
      ).map((r) => ({ kind, ...r }));
    case "position":
      return (
        await db
          .select({ id: positions.id, name: positions.name })
          .from(positions)
          .where(
            and(
              sql`lower(${positions.name}) = ${wanted}`,
              isNull(positions.deletedAt),
            ),
          )
      ).map((r) => ({ kind, ...r }));
    case "type":
      return (
        await db
          .select({ id: accountTypes.id, name: accountTypes.name })
          .from(accountTypes)
          .where(
            and(
              sql`lower(${accountTypes.name}) = ${wanted}`,
              isNull(accountTypes.deletedAt),
            ),
          )
      ).map((r) => ({ kind, ...r }));
    case "member": {
      const everyone = await db
        .select({ email: members.email, ...memberNameColumns })
        .from(members);
      return everyone
        .filter(
          (m) =>
            memberName(m).toLowerCase() === wanted ||
            m.email?.toLowerCase() === wanted,
        )
        .map((m) => ({ kind, id: m.id, name: memberName(m) }));
    }
  }
}

const COLUMN: Record<
  Kind,
  "groupId" | "positionId" | "accountTypeId" | "memberId"
> = {
  group: "groupId",
  position: "positionId",
  type: "accountTypeId",
  member: "memberId",
};

/**
 * Sets one switch to off, some people or everyone, and records it in the audit
 * log as a developer's change. "some" replaces who it's on for; off and
 * everyone leave that list as it was, so going back to some people is easy.
 * Anything it refuses changes nothing.
 */
export async function changeSwitch(
  db: Database,
  name: string,
  state: string,
  who: string[],
): Promise<void> {
  if (!isFeature(name)) {
    throw new SwitchCommandError(
      `"${name}" isn't a feature switch. Run "pnpm switch list" to see the names.`,
    );
  }
  if (!STATES.includes(state as State)) {
    throw new SwitchCommandError(
      `"${state}" isn't a state. Use off, some or everyone.`,
    );
  }
  if (state === "some" && who.length === 0) {
    throw new SwitchCommandError(
      "Name who it's on for after some, such as: some testers.",
    );
  }
  if (state !== "some" && who.length > 0) {
    throw new SwitchCommandError(`Names only go with some, not with ${state}.`);
  }
  const label = FEATURES.find((f) => f.name === name)!.label;

  await db.transaction(async (tx) => {
    const targets: Target[] = [];
    for (const text of who) targets.push(await resolve(tx, text));
    const at = now();
    await tx
      .insert(featureSwitches)
      .values({
        name,
        state: state as State,
        changedAt: at,
        changedByMemberId: null,
      })
      .onConflictDoUpdate({
        target: featureSwitches.name,
        set: { state: state as State, changedAt: at, changedByMemberId: null },
      });
    if (state === "some") {
      await tx
        .delete(featureSwitchAudience)
        .where(eq(featureSwitchAudience.switchName, name));
      // The same name twice is one person, group or position.
      const unique = new Map(targets.map((t) => [`${t.kind}:${t.id}`, t]));
      await tx.insert(featureSwitchAudience).values(
        [...unique.values()].map((t) => ({
          switchName: name,
          [COLUMN[t.kind]]: t.id,
        })),
      );
    }
    const result =
      state === "everyone"
        ? "on for everyone"
        : state === "off"
          ? "off"
          : `on for some people (${targets.map((t) => t.name).join(", ")})`;
    await recordAudit(
      tx,
      "developer",
      {
        action: "feature-switches.change",
        summary: `A developer turned ${label} ${result}`,
        recordType: "feature-switch",
        recordId: name,
        recordName: label,
      },
      at,
    );
  });
}
