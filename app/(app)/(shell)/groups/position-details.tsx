import { format, parseISO } from "date-fns";
import { inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { heldDates } from "@/lib/held-dates";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb, type Database } from "@/server/db";
import { positions, rolePermissions } from "@/server/db/schema";
import { isOn } from "@/server/features/check";
import { formerStatus } from "@/server/former-status";
import { loadLeaders } from "@/server/group-members";
import {
  listGroups,
  listPositionOverrides,
  pickerMembers,
  type GroupRow,
} from "@/server/groups";
import { can, type Access } from "@/server/permissions/check";
import { PERMISSIONS } from "@/server/permissions/list";
import { hiddenPermissions } from "@/server/permissions/offered";
import { positionHistory, type PositionTerm } from "@/server/position-history";
import { profileViewer } from "@/server/profile-fields";
import { listGrants } from "@/server/roles";
import { whoCarriesOn } from "@/server/term-start";
import { listTerms } from "@/server/terms";
import { loadTransition, type Transition } from "@/server/transitions";
import { PositionAccount } from "./account";
import type { Candidate, Next } from "./add-member";
import { byFirstName, type PageTerms } from "./data";
import { Holders, type HoldersData, type PastTerm } from "./holders";
import { Permissions } from "./permissions";
import { Enable, PositionButtons } from "./position-buttons";
import { DetailTitle } from "./title";

// A chosen position's details. Its holders see them read only, on their own.

const day = (date: string) => format(parseISO(date), "MMM d");

export async function PositionDetails({
  positionId,
  access,
  pageTerms,
  holder = false,
  assigning = false,
  explicit,
  nextEmpty = null,
}: {
  positionId: string;
  access: Access;
  pageTerms: PageTerms;
  /** A holder's own view: they can't change anything. */
  holder?: boolean;
  assigning?: boolean;
  /** Chosen, not only shown because nothing is. */
  explicit: boolean;
  nextEmpty?: Next | null;
}) {
  const db = getDb();
  const history = await positionHistory(db, positionId);
  if (!history) notFound();
  const { term, next, running } = pageTerms;
  const manage = !holder;
  // Someone who holds it this term or next reads it.
  const holds = history.terms.some(
    (t) =>
      [term?.id, next?.id].includes(t.termId) &&
      t.holders.some((h) => h.id === access.memberId),
  );
  if (holder && !holds) notFound();
  const disabled = history.disabledAt !== null;

  const [rolesOn, transitionsOn, settings, groups, leaders] = await Promise.all(
    [
      isOn(db, "roles-and-grants", access),
      isOn(db, "transitions", access),
      getChapterSettings(db),
      listGroups(db, term?.id ?? null),
      loadLeaders(db),
    ],
  );
  const group = groups.find((g) => g.id === history.groupId);
  const leads = groups.filter((g) => leaders.get(g.id) === positionId);
  const [allTerms, account, grants, overrides, hidden, transition] =
    await Promise.all([
      listTerms(db),
      db
        .select({ email: positions.accountEmail })
        .from(positions)
        .where(inArray(positions.id, [positionId]))
        .then(([row]) => row?.email ?? null),
      rolesOn && term ? listGrants(db, term.id) : [],
      rolesOn ? listPositionOverrides(db, positionId) : [],
      hiddenPermissions(db),
      transitionsOn && next && !disabled
        ? loadTransition(db, { positionId, toTermId: next.id })
        : null,
    ]);

  const reaching = disabled
    ? []
    : grants.flatMap((g) => {
        const from =
          g.holder.kind === "position" && g.holder.id === positionId
            ? "Position"
            : g.holder.kind !== "group"
              ? null
              : g.holder.id === history.groupId
                ? "Group"
                : leads.some((l) => l.id === g.holder.id)
                  ? `Leads ${g.holder.name}`
                  : null;
        return from ? [{ ...g, from }] : [];
      });
  const allows = await permissionsOf(
    db,
    reaching.map((g) => g.roleId),
  );

  const carries =
    manage && next && !disabled
      ? (await whoCarriesOn(db, next.id))[positionId]
      : undefined;
  const data = holdersData({
    history,
    allTerms,
    pageTerms,
    carries,
    transition,
  });
  const members = manage ? await candidates(db, access, groups) : [];
  const termShown = assigning ? next?.id : running?.id;
  const shownPart = data.open.find((t) => t.termId === termShown);
  const canAddTerms =
    manage &&
    can(access, "change-chapter-settings") &&
    (await isOn(db, "chapter-setup", access));
  const boardHolders = new Set(
    groups
      .filter((g) => g.isExecutiveBoard)
      .flatMap((g) => g.positions)
      .filter((p) => p.id !== positionId)
      .flatMap((p) => p.holderIds),
  );
  const elsewhere = groups.filter((g) => g.id !== history.groupId);

  return (
    <section
      aria-label={history.name}
      className="flex min-w-0 flex-col gap-4 pb-6"
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <DetailTitle key={positionId} opened={explicit}>
            {history.name}
          </DetailTitle>
          {disabled && <StatusLabel>Disabled</StatusLabel>}
        </div>
        <p
          className={cn(
            "text-fg-muted",
            TYPE.small,
            // Beside the list, the chosen row already sits under its group.
            manage && group && !leads.length && "lg:hidden",
          )}
        >
          <span className={cn(manage && group && "lg:hidden")}>
            {history.groupName}
            {!group && " (deleted)"}
            {leads.length > 0 && " · "}
          </span>
          {leads.length > 0 && (
            <>
              Leads{" "}
              {leads.map((g, i) => (
                <span key={g.id}>
                  {i > 0 && ", "}
                  {manage ? (
                    <Link
                      href={`/groups?group=${g.id}`}
                      scroll={false}
                      className="text-link underline"
                    >
                      {g.name}
                    </Link>
                  ) : (
                    g.name
                  )}
                </span>
              ))}
            </>
          )}
        </p>
        {manage && disabled && (
          <Enable
            key={positionId}
            position={{ id: positionId, name: history.name }}
            groups={groups.map(({ id, name }) => ({ id, name }))}
            deletedGroup={group ? null : history.groupName}
          />
        )}
      </div>

      <Holders
        key={positionId}
        positionId={positionId}
        data={data}
        disabled={disabled}
        editable={manage}
        members={members}
        removal={{
          board: history.officers,
          handedOver: Boolean(transition?.completedAt),
          showEnded: settings.showEndedPositions,
          loses: [...new Set(reaching.map((g) => g.roleName))],
          stillOfficers: [...boardHolders],
        }}
        canAddTerms={canAddTerms}
        assigning={assigning}
        focusTerm={
          manage &&
          (explicit || assigning) &&
          shownPart &&
          !shownPart.holders.length
            ? shownPart.termId
            : null
        }
        nextEmpty={nextEmpty}
      />

      {(!disabled || account) && (
        <PositionAccount
          key={positionId}
          positionId={positionId}
          email={account}
          domain={settings.workspaceDomain}
          canSetDomain={
            can(access, "change-chapter-settings") &&
            (await isOn(db, "chapter-setup", access))
          }
          editable={manage && access.isAdmin && !disabled}
        />
      )}

      {rolesOn && !disabled && (
        <Permissions
          key={positionId}
          positionId={positionId}
          positionName={history.name}
          canAssign={can(access, "assign-roles")}
          roles={reaching.map((g) => ({
            id: g.id,
            roleId: g.roleId,
            roleName: g.roleName,
            allows: allows(g.roleId),
            from: g.from,
          }))}
          overrides={overrides
            .filter((o) => !hidden.has(o.permission))
            .map(({ id, permission, effect }) => ({ id, permission, effect }))}
          hidden={[...hidden]}
          editable={manage && can(access, "change-permissions")}
          linkRoles={manage && can(access, "change-permissions")}
        />
      )}

      {manage && !disabled && (
        <PositionButtons
          key={positionId}
          position={{ id: positionId, name: history.name }}
          groupName={history.groupName}
          groups={elsewhere.map(({ id, name }) => ({ id, name }))}
          everHeld={history.everHeld}
        />
      )}
    </section>
  );
}

/** What each role allows, in words. */
async function permissionsOf(db: Database, roleIds: string[]) {
  const rows = roleIds.length
    ? await db
        .select()
        .from(rolePermissions)
        .where(inArray(rolePermissions.roleId, roleIds))
    : [];
  return (roleId: string) => {
    const has = new Set(
      rows.filter((r) => r.roleId === roleId).map((r) => r.permission),
    );
    return PERMISSIONS.filter((p) => has.has(p.name))
      .map((p) => p.label)
      .join(", ");
  };
}

/** Who "Add member" offers, saying what each holds now. */
async function candidates(
  db: Database,
  access: Access,
  groups: GroupRow[],
): Promise<Candidate[]> {
  const viewer = await profileViewer(db, access);
  const [everyone, withAccount] = await Promise.all([
    pickerMembers(db, viewer, { withoutAccount: true }),
    pickerMembers(db, viewer),
  ]);
  const account = new Set(withAccount.map((m) => m.id));
  const former = await formerStatus(db);
  const holds = new Map<string, string[]>();
  for (const p of groups.flatMap((g) => g.positions)) {
    for (const id of p.holderIds) {
      holds.set(id, [...(holds.get(id) ?? []), p.name]);
    }
  }
  return everyone.map((m) => ({
    id: m.id,
    name: m.name,
    initials: m.initials,
    detail: holds.get(m.id)?.join(", ") ?? m.detail,
    account: account.has(m.id),
    alumni: former !== null && m.statusId === former,
  }));
}

const HAND_OVER = {
  "not-started": { state: "default", label: "Not started" },
  "in-progress": { state: "default", label: "In progress" },
  "due-soon": { state: "attention", label: "Due soon" },
  done: { state: "done", label: "Done" },
  closed: { state: "done", label: "Closed" },
} as const;

function handOverRow(h: Transition) {
  const or = (names: { name: string }[]) =>
    names.map((m) => m.name).join(" or ");
  const left =
    !h.steps.outgoing && h.people.outgoing.length
      ? h.people.outgoing
      : h.steps.incoming
        ? []
        : h.people.incoming;
  return {
    taskId: h.taskId,
    waiting:
      !h.completedAt && h.state !== "closed" && left.length
        ? `Waiting for ${or(left)}`
        : "",
    ...HAND_OVER[h.state],
  };
}

function continues(names: string[]) {
  if (!names.length) return "Nobody continues.";
  const who =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `If not assigned, ${who} ${names.length === 1 ? "continues" : "continue"}.`;
}

/** Holders by term: those still open, then the past as one history. */
function holdersData({
  history,
  allTerms,
  pageTerms,
  carries,
  transition,
}: {
  history: NonNullable<Awaited<ReturnType<typeof positionHistory>>>;
  allTerms: Awaited<ReturnType<typeof listTerms>>;
  pageTerms: PageTerms;
  carries: string[] | undefined;
  transition: Transition | null;
}): HoldersData {
  const { next, running, today } = pageTerms;
  const disabled = history.disabledAt !== null;
  const part = (t: PositionTerm) => ({
    termId: t.termId,
    name: t.termName,
    holders: [...t.holders]
      .sort(byFirstName)
      .map(({ id, name, initials }) => ({ id, name, initials })),
    ended: t.ended.map(({ id, name, initials, from, until }) => ({
      id,
      name,
      initials,
      until,
      dates: heldDates({ from, until }),
    })),
    dates: `${day(t.startsOn)} to ${day(t.endsOn)}`,
  });
  const open = history.terms
    .filter((t) => !disabled && !t.over)
    .map((t) => {
      const isNext = t.termId === next?.id;
      const later = t.startsOn > today;
      return {
        ...part(t),
        ...(later && { dates: `From ${day(t.startsOn)}` }),
        running: t.termId === running?.id,
        next: isNext,
        carries:
          isNext && !t.holders.length && carries ? continues(carries) : null,
        handOver: isNext && transition ? handOverRow(transition) : null,
      };
    });

  const older = history.terms.filter((t) => disabled || t.over);
  const same = (a: PositionTerm, b: PositionTerm) =>
    a.name === b.name && a.groupName === b.groupName;
  const past: PastTerm[] = older.map((t, i) => {
    let from = i;
    let to = i;
    while (from > 0 && same(older[from - 1]!, t)) from--;
    while (to < older.length - 1 && same(older[to + 1]!, t)) to++;
    const run = older.slice(from, to + 1).filter((o) => o.over);
    const officers = t.officers && !history.officers ? ", officers" : "";
    const differs =
      t.name !== history.name ||
      t.groupName !== history.groupName ||
      t.officers !== history.officers;
    const before = older[i - 1];
    return {
      ...part(t),
      startsOn: t.startsOn,
      was: { name: t.name, groupName: t.groupName, officers: t.officers },
      says: `${t.name} · ${t.groupName}${officers}`,
      heading:
        differs &&
        (!before || !same(before, t) || before.officers !== t.officers),
      run: {
        termIds: run.map((o) => o.termId),
        first: run.at(-1)?.termName ?? "",
        last: run[0]?.termName ?? "",
      },
    };
  });

  // A run of terms with nobody between two that have someone is one line.
  const recorded = new Set(
    history.terms
      .filter((t) => t.holders.length || t.ended.length)
      .map((t) => t.termId),
  );
  const gaps: { gap: string; startsOn: string }[] = [];
  let empty: typeof allTerms = [];
  let seen = false;
  for (const t of allTerms) {
    if (recorded.has(t.id)) {
      if (seen && empty.length) {
        const [first, last] = [empty.at(-1)!.name, empty[0]!.name];
        gaps.push({
          gap: `${first === last ? first : `${first} to ${last}`} · No record`,
          startsOn: empty[0]!.startsOn,
        });
      }
      seen = true;
      empty = [];
    } else if (t.endsOn < today) empty.push(t);
  }
  const listed = new Set(history.terms.map((t) => t.termId));

  return {
    positionName: history.name,
    open,
    hasNext: next !== null,
    past: [...past, ...gaps].sort((a, b) =>
      b.startsOn.localeCompare(a.startsOn),
    ),
    addable: allTerms
      .filter((t) => t.endsOn < today && !listed.has(t.id))
      .map((t) => ({
        termId: t.id,
        name: t.name,
        startsOn: t.startsOn,
        dates: `${day(t.startsOn)} to ${day(t.endsOn)}`,
      })),
  };
}
