import { formatPhone } from "../../lib/phone.ts";
import { asc, isNull } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { members, profileAnswers } from "../db/schema.ts";
import {
  birthdayValue,
  canSee,
  listProfileFields,
  ON_MEMBER,
  type ProfileViewer,
  type Visibility,
} from "../profile-fields.ts";
import { termForToday } from "../terms.ts";
import { MONTHS } from "./table-view.ts";
import { memberName, memberNameColumns, shownFirstNameSql } from "./name.ts";
import { loadDetails } from "./roster.ts";
import { allIn } from "../in-turn.ts";

// The Member details report: every member not removed from the chapter, with
// the profile fields the viewer may see. What they may not see is left out
// here, so it never reaches their browser or their file.

export type MemberDetails = {
  columns: string[];
  /** Each column's lasting name: "email", "phone" or the profile field's id. */
  keys: string[];
  rows: { memberId: string; cells: string[] }[];
};

/** "March 18": how a birthday reads in a table. */
function shownBirthday(value: string): string {
  const [month, day] = value.split("-").map(Number);
  return `${MONTHS[month! - 1]} ${day}`;
}

/** Everyone's details as the viewer may see them, in the Members page's order. */
export async function loadMemberDetails(
  db: Database,
  viewer: ProfileViewer,
): Promise<MemberDetails> {
  const [term, fields, rows, answers] = await allIn(db, [
    async () => termForToday(db),
    async () => listProfileFields(db),
    async () =>
      db
        .select({
          ...memberNameColumns,
          phone: members.phone,
          email: members.email,
          birthdayMonth: members.birthdayMonth,
          birthdayDay: members.birthdayDay,
        })
        .from(members)
        .where(isNull(members.removedAt))
        .orderBy(
          asc(shownFirstNameSql),
          asc(members.lastName),
          asc(members.id),
        ),
    async () => db.select().from(profileAnswers),
  ]);
  const details = await loadDetails(
    db,
    term,
    rows.map((r) => r.id),
  );
  const answerBy = new Map(
    answers.map((a) => [`${a.fieldId}/${a.memberId}`, a]),
  );
  const choice = (fieldId: string, memberId: string) =>
    (answerBy.get(`${fieldId}/${memberId}`)?.visibility ??
      null) as Visibility | null;

  // The name is the first column, whatever the chapter's fields are.
  const shown = fields.filter((f) => f.key !== "name");
  const offered = shown.filter(
    (f) =>
      // The chapter's own setting, or another member's choice, lets the viewer
      // see it. Their own answer alone doesn't: a private field isn't a column.
      canSee(f, null, "", viewer) ||
      rows.some(
        (r) =>
          r.id !== viewer.memberId &&
          canSee(f, choice(f.id, r.id), r.id, viewer),
      ),
  );

  const onMember = (key: string, r: (typeof rows)[number]): string | null => {
    switch (key) {
      case "pronouns":
        return r.pronouns;
      case "phone":
        return formatPhone(r.phone);
      case "email":
        return r.email;
      case "birthday":
        return r.birthdayMonth && r.birthdayDay
          ? shownBirthday(birthdayValue(r.birthdayMonth, r.birthdayDay))
          : null;
      default:
        return null;
    }
  };

  return {
    columns: [
      "Name",
      "Account type",
      "Positions",
      ...offered.map((f) => f.name),
    ],
    keys: [
      "name",
      "account-type",
      "positions",
      ...offered.map((f) =>
        f.key === "email" || f.key === "phone" ? f.key : f.id,
      ),
    ],
    rows: rows.map((r) => {
      const d = details(r.id);
      return {
        memberId: r.id,
        cells: [
          memberName(r),
          d.status?.name ?? "",
          d.positions.join(", "),
          ...offered.map((f) => {
            if (!canSee(f, choice(f.id, r.id), r.id, viewer)) return "";
            const value =
              f.key && ON_MEMBER.includes(f.key)
                ? onMember(f.key, r)
                : answerBy.get(`${f.id}/${r.id}`)?.value;
            return value ?? "";
          }),
        ],
      };
    }),
  };
}
