import { and, eq, inArray, isNull } from "drizzle-orm";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  groups,
  members,
  officerTableViews,
  positionHolders,
  positions,
  profileAnswers,
  terms,
} from "../db/schema.ts";
import { isOn } from "../features/check.ts";
import { loadPositionNames } from "../position-names.ts";
import { can, type Access } from "../permissions/check.ts";
import {
  canSee,
  listProfileFields,
  ON_MEMBER,
  type ProfileViewer,
  type Visibility,
} from "../profile-fields.ts";
import {
  getGraduationOrder,
  loadHolderIds,
  loadOpenStatuses,
} from "../graduation.ts";
import { loadBounces } from "./email-bounces.ts";
import { loadMissingFields, seesProfilesToFix } from "../missing-fields.ts";
import { memberNameColumns, shownFirstName } from "./name.ts";
import { classStart } from "./pnm-class.ts";
import { loadRoster, type Roster } from "./roster.ts";
import { listSavedFilters } from "./saved-filters.ts";
import { permissionGivers } from "./sign-in-guard.ts";
import {
  STARTING_COLUMNS,
  type Column,
  type Graduation,
  type OfficerTable,
  type TableMember,
} from "./table-view.ts";
import { allIn } from "../in-turn.ts";

// What the officer table shows. Like the roster, what the viewer may not see
// is left out here, so it never reaches their browser.

/** Whether the officer holds a permission that opens the officer table. */
export function canOpenOfficerTable(access: Access) {
  return (
    [
      "invite-and-import-members",
      "manage-the-roster",
      "remove-members",
      "delete-an-account",
      "change-a-members-status",
    ] as const
  ).some((p) => can(access, p));
}

/** Built-in fields the table draws as columns of its own. */
const OWN_COLUMNS = new Set(ON_MEMBER);

export async function loadOfficerTable(
  db: Database,
  access: Access,
  viewer: ProfileViewer,
): Promise<OfficerTable> {
  const [roster, fields, { timeZone }] = await allIn(db, [
    async () => loadRoster(db, viewer),
    async () => listProfileFields(db),
    async () => getChapterSettings(db),
  ]);
  const ids = roster.members.map((m) => m.id);
  const [
    extra,
    answers,
    held,
    positionRows,
    called,
    termRows,
    [view],
    positionsOn,
    resetOn,
    graduationOn,
    order,
    filtersOn,
    saved,
    reportsOn,
  ] = await allIn(db, [
    async () =>
      db
        .select({
          ...memberNameColumns,
          accountId: members.accountId,
          birthdayMonth: members.birthdayMonth,
          birthdayDay: members.birthdayDay,
          bouncedAt: members.emailBouncedAt,
          twoStep: accounts.twoFactorEnabled,
          lastSignedInAt: accounts.lastSignedInAt,
        })
        .from(members)
        .leftJoin(accounts, eq(accounts.id, members.accountId)),
    async () => db.select().from(profileAnswers),
    async () =>
      roster.term && ids.length
        ? db
            .select({
              memberId: positionHolders.memberId,
              positionId: positionHolders.positionId,
            })
            .from(positionHolders)
            .innerJoin(positions, eq(positions.id, positionHolders.positionId))
            .where(
              and(
                eq(positionHolders.termId, roster.term.id),
                isNull(positions.deletedAt),
                inArray(positionHolders.memberId, ids),
              ),
            )
        : [],
    async () =>
      db
        .select({ id: positions.id, name: positions.name })
        .from(positions)
        .innerJoin(groups, eq(groups.id, positions.groupId))
        .where(and(isNull(positions.deletedAt), isNull(groups.deletedAt)))
        .orderBy(positions.name),
    async () => loadPositionNames(db, { deleted: false }),
    async () => db.select().from(terms),
    async () =>
      db
        .select()
        .from(officerTableViews)
        .where(eq(officerTableViews.memberId, access.memberId)),
    async () => isOn(db, "groups-and-positions", access),
    async () => isOn(db, "force-password-reset", access),
    async () => isOn(db, "graduation-order", access),
    async () => getGraduationOrder(db),
    async () => isOn(db, "member-filters", access),
    async () => listSavedFilters(db, access),
    async () => isOn(db, "reports", access),
  ]);
  const missing =
    reportsOn && seesProfilesToFix(access) ? await loadMissingFields(db) : null;

  const manages = can(access, "manage-the-roster");
  const seesAll = viewer.managesRoster;
  const bounces = seesAll ? await loadBounces(db) : null;
  // Someone who signs in gets a confirmation link, which needs "force a
  // password reset"; anyone else's address is simply corrected.
  const sendsLinks =
    manages && resetOn && can(access, "force-a-password-reset");
  const corrects = manages && can(access, "edit-member-details");
  // Whose email isn't any officer's to change.
  const givers =
    sendsLinks || corrects
      ? await permissionGivers(db, ids)
      : new Set<string>();
  const givesThem = can(access, "change-permissions");
  const extraBy = new Map(extra.map((e) => [e.id, e]));
  const answerBy = new Map(
    answers.map((a) => [`${a.fieldId}/${a.memberId}`, a]),
  );
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const builtIn = (key: string) => byKey.get(key)!;
  /** Whether any member could show the viewer anything for this field. */
  const offered = (key: string) => {
    const f = builtIn(key);
    return seesAll || f.whoDecides === "member" || canSee(f, null, "", viewer);
  };
  const editableField = (key: string) =>
    manages && builtIn(key).whoEdits !== "nobody";
  const others = fields.filter(
    (f) =>
      !(f.key && OWN_COLUMNS.has(f.key)) &&
      (seesAll || f.whoDecides === "member" || canSee(f, null, "", viewer)),
  );

  const changesStatus = can(access, "change-a-members-status");
  const statusOptions = roster.statuses.map((s) => ({
    value: s.id,
    label: s.name,
  }));
  // A select lists the graduation order first; sorting keeps Account types'.
  const place = (id: string) => {
    const at = order.accountTypeIds.indexOf(id);
    return at < 0 ? order.accountTypeIds.length : at;
  };

  const today = chapterToday(timeZone);
  // Every term, and any imported class that names none of them.
  const starts = new Map(termRows.map((t) => [t.name, t.startsOn]));
  const classes = [
    ...new Set([
      ...starts.keys(),
      ...roster.members.flatMap((m) => m.pnmClass ?? []),
    ]),
  ]
    .map((name) => ({ name, start: classStart(name, starts) ?? "" }))
    // Newest first is how PNM classes are read.
    .sort((a, b) => b.start.localeCompare(a.start));

  const columns: Column[] = [
    {
      id: "status",
      label: "Status",
      type: "choice",
      options: statusOptions,
      editOptions: graduationOn
        ? [...statusOptions].sort((a, b) => place(a.value) - place(b.value))
        : undefined,
      editable: changesStatus,
    },
    {
      id: "pnm-class",
      label: "PNM class",
      type: "choice",
      options: classes.map((c) => ({ value: c.name, label: c.name })),
      editable: false,
    },
    {
      id: "position",
      label: "Position",
      type: "positions",
      options: positionRows.map((p) => ({
        value: p.id,
        label: called.get(p.id) ?? p.name,
        cell: p.name,
      })),
      editable:
        manages && positionsOn && can(access, "manage-groups-and-positions"),
      keepsDates: termRows.some(
        (t) =>
          t.id === roster.term?.id && t.startsOn <= today && today <= t.endsOn,
      ),
    },
    offered("pronouns") && {
      id: "pronouns",
      label: "Pronouns",
      type: "text",
      editable: editableField("pronouns"),
      fieldId: builtIn("pronouns").id,
    },
    seesAll && {
      id: "full-first-name",
      label: "Full first name",
      type: "text",
      editable: false,
    },
    offered("email") && {
      id: "email",
      label: "Email",
      type: "email",
      editable: sendsLinks || corrects,
    },
    offered("phone") && {
      id: "phone",
      label: "Phone",
      type: "text",
      editable: editableField("phone"),
      fieldId: builtIn("phone").id,
    },
    offered("birthday") && {
      id: "birthday",
      label: "Birthday",
      type: "birthday",
      editable: editableField("birthday"),
      fieldId: builtIn("birthday").id,
    },
    ...others.map((f): Column => ({
      id: f.id,
      label: f.name,
      type:
        f.kind === "choice" ? "choice" : f.kind === "date" ? "date" : "text",
      options: f.options.map((o) => ({ value: o, label: o })),
      editable: manages && f.whoEdits !== "nobody",
      fieldId: f.id,
    })),
    {
      id: "last-signed-in",
      label: "Last signed in",
      type: "instant",
      editable: false,
    },
    // How someone's account stands is for those who run the roster.
    seesAll && {
      id: "two-step",
      label: "Two-step sign-in",
      type: "choice",
      options: [
        { value: "on", label: "On" },
        { value: "off", label: "Off" },
      ],
      editable: false,
    },
    seesAll && {
      id: "email-bounces",
      label: "Email bounces",
      type: "choice",
      options: [
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
      ],
      editable: false,
    },
  ].filter((c): c is Column => !!c);

  const heldBy = Map.groupBy(held, (h) => h.memberId);
  const list: TableMember[] = roster.members.map((m) => {
    const e = extraBy.get(m.id)!;
    const values: Record<string, string | null> = {
      status: m.status?.id ?? null,
      "pnm-class": m.pnmClass,
      pronouns: m.pronouns,
      "full-first-name": seesAll ? e.firstName : null,
      email: m.email,
      phone: m.phone,
      birthday: null,
      "last-signed-in": e.lastSignedInAt?.toISOString() ?? null,
      "two-step": seesAll ? (e.twoStep ? "on" : "off") : null,
      "email-bounces": seesAll ? (e.bouncedAt ? "yes" : "no") : null,
    };
    const sees = (key: string) => {
      const f = builtIn(key);
      const choice = answerBy.get(`${f.id}/${m.id}`)?.visibility;
      return canSee(f, (choice ?? null) as Visibility | null, m.id, viewer);
    };
    if (e.birthdayMonth && e.birthdayDay && sees("birthday")) {
      values.birthday = `${String(e.birthdayMonth).padStart(2, "0")}-${String(e.birthdayDay).padStart(2, "0")}`;
    }
    for (const f of others) {
      const a = answerBy.get(`${f.id}/${m.id}`);
      values[f.id] = canSee(
        f,
        (a?.visibility ?? null) as Visibility | null,
        m.id,
        viewer,
      )
        ? (a?.value ?? null)
        : null;
    }
    const mine = heldBy.get(m.id) ?? [];
    return {
      id: m.id,
      name: m.name,
      firstName: shownFirstName(e),
      initials: m.initials,
      pronouns: m.pronouns,
      photoUrl: m.photoUrl,
      values,
      positionIds: mine.map((h) => h.positionId),
      // Your own sign-in email is changed under Settings.
      emailEditable: e.accountId
        ? sendsLinks && m.id !== access.memberId && !givers.has(m.id)
        : corrects && (givesThem || !givers.has(m.id)),
      bounced: seesAll && !!e.bouncedAt,
      bouncedOn: bounces?.get(m.id)?.on ?? null,
      missing: missing?.byMember.get(m.id),
      lastSignedIn: e.lastSignedInAt
        ? formatChapterTime(e.lastSignedInAt, timeZone, "MMM d")
        : null,
    };
  });

  // Saved ids of columns that are gone, or no longer the officer's to see.
  const known = new Set(columns.map((c) => c.id));
  const chosen = (view?.columns ?? STARTING_COLUMNS).filter((id) =>
    known.has(id),
  );
  return {
    columns,
    members: list,
    chosen,
    rowsPerPage: view?.rowsPerPage ?? "50",
    canSaveFilters: filtersOn && manages,
    filters: filtersOn ? saved : [],
    missingFields: missing && {
      asked: missing.asked,
      leftOutStatusId: missing.leftOutStatusId,
    },
    termName: roster.term?.name ?? null,
    graduation:
      graduationOn && changesStatus && roster.term
        ? await loadGraduation(db, roster, {
            termId: roster.term.id,
            order: order.accountTypeIds,
            positionsOn,
            canSetOrder: can(access, "change-chapter-settings"),
          })
        : null,
  };
}

/** What the Graduate dialog shows for the current term and the later ones. */
async function loadGraduation(
  db: Database,
  roster: Roster,
  options: {
    termId: string;
    order: string[];
    positionsOn: boolean;
    canSetOrder: boolean;
  },
): Promise<Graduation> {
  const open = await loadOpenStatuses(db, options.termId);
  const names = new Map(roster.members.map((m) => [m.id, m.firstName]));
  const holders: Graduation["holders"] = {};
  if (options.positionsOn) {
    for (const { termId, memberId } of await loadHolderIds(
      db,
      open.terms.map((t) => t.id),
    )) {
      const name = names.get(memberId);
      if (name) (holders[termId] ??= {})[memberId] = name;
    }
  }
  return {
    ...open,
    order: options.order,
    types: roster.statuses,
    holders,
    canSetOrder: options.canSetOrder,
  };
}
