import { and, eq, isNull, sql } from "drizzle-orm";
import { recordAudit } from "../audit-record.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  featureSwitches,
  groups,
  members,
  positions,
} from "../db/schema.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { loadPositionNames } from "../position-names.ts";
import { FEATURES, isFeature } from "./list.ts";
import { deliverSoon } from "../jobs/outbox.ts";
import { queueFollow } from "../messages/queue.ts";
import { loadAudience, storeSwitch, type SwitchState } from "./store.ts";
import { allIn } from "../in-turn.ts";

// The developers' feature switch command (scripts/switch.ts): lists the
// switches and changes one when nobody can sign in to the Feature switches
// page. It has no member behind it, so every change is a developer's.

const STATES = ["off", "some", "everyone"] as const;
type State = SwitchState;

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
type Named = (typeof KINDS)[number];
type Found = { kind: Named; id: string; name: string };

/** Every switch in the code's order, with its state, audience and last change. */
export async function listSwitches(db: Database): Promise<SwitchRow[]> {
  const [rows, audience, changers] = await allIn(db, [
    async () => db.select().from(featureSwitches),
    async () => loadAudience(db),
    async () => db.select(memberNameColumns).from(members),
  ]);
  const byName = new Map(rows.map((r) => [r.name, r]));
  const changerName = new Map(changers.map((m) => [m.id, memberName(m)]));
  return FEATURES.map((f) => {
    const row = byName.get(f.name);
    const who = audience
      .filter((a) => a.switchName === f.name)
      .map((a) => `${a.name} (${a.kind.replace("-", " ")})`);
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
async function resolve(db: Database, text: string): Promise<Found> {
  const colon = text.indexOf(":");
  const prefix = colon > 0 ? text.slice(0, colon).trim().toLowerCase() : "";
  const kind = KINDS.find((k) => k === prefix);
  const wanted = (kind ? text.slice(colon + 1) : text).trim().toLowerCase();
  if (!wanted) {
    throw new SwitchCommandError(`"${text}" doesn't name anyone.`);
  }
  const kinds = kind ? [kind] : KINDS;
  const found: Found[] = [];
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
  kind: Named,
  wanted: string,
): Promise<Found[]> {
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
    case "position": {
      const called = await loadPositionNames(db, { deleted: false });
      const live = await db
        .select({ id: positions.id, name: positions.name })
        .from(positions)
        .where(isNull(positions.deletedAt));
      // By its own name, or as the list prints it, "President (Executive Board)".
      return live
        .map((p) => ({ ...p, called: called.get(p.id)! }))
        .filter((p) =>
          [p.name, p.called].some((n) => n.toLowerCase() === wanted),
        )
        .map((p) => ({ kind, id: p.id, name: p.called }));
    }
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

/** The switches that decide who may use Messages. */
const DECIDE_MESSAGES: readonly string[] = ["messages", "two-step-sign-in"];
/** The one that decides whether a new message is pushed. */
const PUSHES = "push-notifications";

/**
 * Sets one switch to off, some people or everyone, and records it in the audit
 * log as a developer's change. "some" replaces who it's on for; off and
 * everyone leave that list as it was, so going back to some people is easy.
 * Anything it refuses changes nothing. `waits` says that someone who lost
 * Messages stays connected until HQ next does its waiting work, which this
 * computer couldn't ask it to do.
 */
export async function changeSwitch(
  db: Database,
  name: string,
  state: string,
  who: string[],
): Promise<{ waits: boolean }> {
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
  // It asks which terms HQ may carry over, and nobody's there to answer.
  if (name === "start-a-term" && state === "everyone") {
    throw new SwitchCommandError(
      `Turn ${label} on for everyone from its page under Feature switches, which first asks about the terms already added.`,
    );
  }

  const decides = DECIDE_MESSAGES.includes(name);
  const pushes = name === PUSHES;
  await db.transaction(async (tx) => {
    const targets: Found[] = [];
    for (const text of who) targets.push(await resolve(tx, text));
    const at = now();
    // Changing another switch leaves Messages as it was.
    const [before] = await tx
      .select({ state: featureSwitches.state })
      .from(featureSwitches)
      .where(eq(featureSwitches.name, "messages"));
    await storeSwitch(tx, {
      name,
      state: state as State,
      targets: targets.map(({ kind, id }) => ({
        kind: kind === "type" ? "account-type" : kind,
        id,
      })),
      at,
      memberId: null,
    });
    if (decides || pushes) {
      const was = !before ? "unset" : before.state === "off" ? "off" : "on";
      await queueFollow(tx, { was, ...(pushes && { pushes }) });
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
        summary: `Turned ${label} ${result}`,
        recordType: "feature-switch",
        recordId: name,
        recordName: label,
        change: {
          field: "State",
          before:
            !before || before.state === "off"
              ? "Off"
              : before.state === "everyone"
                ? "On for everyone"
                : "On for some people",
          after: result.charAt(0).toUpperCase() + result.slice(1),
        },
      },
      at,
    );
  });
  if (!decides && !pushes) return { waits: false };
  // This ends with the command, so it can't do the app's work in its place.
  const asked = await deliverSoon(undefined, { here: false });
  return { waits: decides && !asked };
}
