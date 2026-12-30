import { and, eq, gt, inArray, isNull, like } from "drizzle-orm";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  families,
  familyLinks,
  groups,
  members,
  officerTableViews,
  positionHolders,
  positions,
  profileAnswers,
  terms,
  verifications,
} from "../db/schema.ts";
import { familySight, pnmTypes } from "../family-sight.ts";
import { loadMemberFamilies } from "../family-tree.ts";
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
import { calledAlumni } from "../former-status.ts";
import { loadBounces } from "./email-bounces.ts";
import { loadMissingFields, seesProfilesToFix } from "../missing-fields.ts";
import {
  loadNamesOrFormer,
  memberNameColumns,
  shownFirstName,
} from "./name.ts";
import { classStart } from "./pnm-class.ts";
import { loadRoster, type Roster } from "./roster.ts";
import { listSavedFilters } from "./saved-filters.ts";
import { permissionGivers } from "./sign-in-guard.ts";
import {
  STARTING_COLUMNS,
  writeNames,
  type Column,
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

const NO_PERMISSION = "No permission to edit.";

/** How wide a profile field's column starts, padding included. */
function fieldWidth(key: string | null, kind: string) {
  if (key === "graduation-class") return 140;
  if (key === "national-id") return 120;
  if (kind === "paragraph") return 240;
  return kind === "date" ? 126 : 160;
}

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
    filtersOn,
    saved,
    reportsOn,
    treeOn,
    sight,
    links,
    familyRows,
    pnmStatuses,
    pending,
  ] = await allIn(db, [
    async () =>
      db
        .select({
          ...memberNameColumns,
          accountId: members.accountId,
          recordEmail: members.email,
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
        // A disabled one can't be given, and nobody holds it now.
        .where(
          and(
            isNull(positions.deletedAt),
            isNull(positions.disabledAt),
            isNull(groups.deletedAt),
          ),
        )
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
    async () => isOn(db, "member-filters", access),
    async () => listSavedFilters(db, access),
    async () => isOn(db, "reports", access),
    async () => isOn(db, "family-tree", access),
    async () => familySight(db, access.memberId),
    async () =>
      db
        .select({
          bigId: familyLinks.bigId,
          littleId: familyLinks.littleId,
          official: familyLinks.official,
        })
        .from(familyLinks),
    async () =>
      db
        .select({ id: families.id, name: families.name })
        .from(families)
        .orderBy(families.name),
    async () => pnmTypes(db),
    // The sign-in email changes still waiting on their link.
    async () =>
      db
        .select({ identifier: verifications.identifier })
        .from(verifications)
        .where(
          and(
            like(verifications.identifier, "email-change:%"),
            gt(verifications.expiresAt, now()),
          ),
        ),
  ]);
  const showsFamilies = treeOn && sight.families;
  const showsLines = treeOn && sight.lines;
  const memberFamilies = showsFamilies
    ? await loadMemberFamilies(db, ids, access.memberId)
    : null;
  const linked = showsLines
    ? await loadNamesOrFormer(db, [
        ...new Set(links.flatMap((l) => [l.bigId, l.littleId])),
      ])
    : new Map<string, { name: string }>();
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
  const canAddEmails = manages || can(access, "invite-and-import-members");
  const editsTree =
    manages && showsLines && can(access, "edit-the-family-tree");
  const emailWaiting = new Set(
    pending.map((p) => p.identifier.slice("email-change:".length)),
  );
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const builtIn = (key: string) => byKey.get(key)!;
  /** Whether any member could show the viewer anything for this field. */
  const offered = (key: string) => {
    const f = builtIn(key);
    return seesAll || f.whoDecides === "member" || canSee(f, null, "", viewer);
  };
  /** Whether a field's column is editable, and why not when it isn't. */
  const editing = (whoEdits: string) =>
    whoEdits === "nobody"
      ? { editable: false }
      : manages
        ? { editable: true }
        : { editable: false, lock: NO_PERMISSION };
  const others = fields.filter(
    (f) =>
      !(f.key && OWN_COLUMNS.has(f.key)) &&
      (seesAll || f.whoDecides === "member" || canSee(f, null, "", viewer)),
  );

  const changesStatus = can(access, "change-a-members-status");
  // Account types' own order, with Alumni last.
  const statusOptions = [...roster.statuses]
    .sort((a, b) => Number(calledAlumni(a)) - Number(calledAlumni(b)))
    .map((s) => ({ value: s.id, label: s.name }));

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

  const assigns = manages && can(access, "manage-groups-and-positions");
  const fieldColumn = (f: (typeof fields)[number]): Column => ({
    id: f.id,
    label: f.name,
    type:
      f.kind === "choice" || f.kind === "date" || f.kind === "paragraph"
        ? f.kind
        : "text",
    options: f.options.map((o) => ({ value: o, label: o })),
    ...editing(f.whoEdits),
    width: fieldWidth(f.key, f.kind),
    fieldId: f.id,
  });
  const pnmStatusIds = new Set(pnmStatuses.map((t) => t.id));
  const onRoster = new Map(roster.members.map((m) => [m.id, m]));
  const linkable = [...new Set([...ids, ...linked.keys()])].map((value) => ({
    value,
    label: linked.get(value)?.name ?? onRoster.get(value)!.name,
    pnm: pnmStatusIds.has(onRoster.get(value)?.status?.id ?? ""),
  }));
  const linkColumn = (id: "bigs" | "littles", label: string): Column => ({
    id,
    label,
    type: "names",
    options: linkable,
    editable: editsTree,
    ...(!editsTree && { lock: NO_PERMISSION }),
    width: 212,
  });

  const columns: Column[] = [
    {
      id: "status",
      label: "Status",
      type: "choice",
      options: statusOptions,
      editable: changesStatus,
      ...(!changesStatus && { lock: NO_PERMISSION }),
      width: 188,
    },
    {
      id: "pnm-class",
      label: "PNM class",
      type: "choice",
      options: classes.map((c) => ({ value: c.name, label: c.name })),
      editable: false,
      lock: "Set automatically.",
      width: 110,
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
      editable: assigns && positionsOn,
      ...(!assigns && { lock: NO_PERMISSION }),
      keepsDates: termRows.some(
        (t) =>
          t.id === roster.term?.id && t.startsOn <= today && today <= t.endsOn,
      ),
      width: 212,
    },
    offered("pronouns") && {
      id: "pronouns",
      label: "Pronouns",
      type: "text",
      ...editing(builtIn("pronouns").whoEdits),
      fieldId: builtIn("pronouns").id,
      width: 110,
    },
    seesAll && {
      id: "full-first-name",
      label: "Full first name",
      type: "text",
      editable: false,
      width: 140,
    },
    offered("email") && {
      id: "email",
      label: "Email",
      type: "email",
      editable: sendsLinks || corrects,
      ...(!(sendsLinks || corrects) && { lock: NO_PERMISSION }),
      width: 196,
    },
    offered("phone") && {
      id: "phone",
      label: "Phone",
      type: "text",
      ...editing(builtIn("phone").whoEdits),
      fieldId: builtIn("phone").id,
      width: 148,
    },
    offered("birthday") && {
      id: "birthday",
      label: "Birthday",
      type: "birthday",
      ...editing(builtIn("birthday").whoEdits),
      fieldId: builtIn("birthday").id,
      width: 110,
    },
    ...others.filter((f) => f.builtIn).map(fieldColumn),
    showsFamilies && {
      id: "family",
      label: "Family",
      type: "choice",
      options: familyRows.map((f) => ({ value: f.id, label: f.name })),
      editable: false,
      width: 140,
    },
    showsLines && linkColumn("bigs", "Bigs"),
    showsLines && linkColumn("littles", "Littles"),
    ...others.filter((f) => !f.builtIn).map(fieldColumn),
    {
      id: "last-signed-in",
      label: "Last signed in",
      type: "instant",
      editable: false,
      width: 126,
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
      width: 140,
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
      width: 126,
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
      family: memberFamilies?.of[m.id] ?? null,
      bigs: showsLines
        ? writeNames(
            links
              .filter((l) => l.littleId === m.id)
              .map((l) => ({ memberId: l.bigId, official: l.official })),
          )
        : null,
      littles: showsLines
        ? writeNames(
            links
              .filter((l) => l.bigId === m.id)
              .map((l) => ({ memberId: l.littleId, official: l.official })),
          )
        : null,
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
    // Your own sign-in email is changed under Settings.
    const emailEditable = e.accountId
      ? sendsLinks && m.id !== access.memberId && !givers.has(m.id)
      : corrects && (givesThem || !givers.has(m.id));
    const emailLock =
      m.id === access.memberId && e.accountId
        ? "Edit in Settings."
        : !givers.has(m.id)
          ? NO_PERMISSION
          : e.accountId
            ? "Only the member can edit this."
            : "Only an admin can edit this.";
    return {
      id: m.id,
      name: m.name,
      firstName: shownFirstName(e),
      initials: m.initials,
      pronouns: m.pronouns,
      photoUrl: m.photoUrl,
      values,
      positionIds: mine.map((h) => h.positionId),
      emailEditable,
      ...(!emailEditable && { emailLock }),
      emailWaiting: emailWaiting.has(m.id),
      noEmail: canAddEmails && !e.recordEmail,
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
    widths: view?.widths ?? null,
    canAddEmails,
    rowsPerPage: view?.rowsPerPage ?? "50",
    canSaveFilters: filtersOn && manages,
    filters: filtersOn ? saved : [],
    missingFields: missing && {
      asked: missing.asked,
      leftOutStatusId: missing.leftOutStatusId,
    },
    termName: roster.term?.name ?? null,
  };
}
