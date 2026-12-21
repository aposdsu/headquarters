"use client";

import { Flash } from "@/components/ui/flash";
import { money } from "@/lib/money";
import type { BuildsOnChange } from "@/server/builds-on-change";
import { Affected, plural } from "../../../groups/parts";
import { Confirm } from "../../../money/dialogs";
import { amountFigure } from "../../../requirements/figures";

// Asks before a change to what an account type builds on is saved, saying
// what it changes for the type's members.

export type Asking = {
  /** The type's names as saved. */
  name: string;
  pluralName: string;
  /** What it builds on now and would build on; null for nothing. */
  from: string | null;
  to: string | null;
  change: BuildsOnChange;
};

export function BuildsOnDialog({
  asking,
  saving,
  onCancel,
  onConfirm,
}: {
  asking: Asking | null;
  saving: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!asking) return null;
  const rows = changes(asking.change);
  const { overpaid } = asking.change;
  return (
    <Confirm
      open
      onCancel={onCancel}
      title={`Change what ${asking.name} builds on?`}
      button={saving ? "Saving…" : "Save changes"}
      variant="primary"
      busy={saving}
      onConfirm={onConfirm}
      more={
        <>
          {rows.length > 0 && <Affected rows={rows} />}
          {overpaid.length > 0 && (
            <Flash variant="attention" className="mt-3">
              {overpaid.map((o) => (
                <p key={o.term}>{overpaidLine(asking.pluralName, o)}</p>
              ))}
            </Flash>
          )}
        </>
      }
    >
      {whatTheyGet(asking)} Amounts set for {asking.name} itself stay.
    </Confirm>
  );
}

function whatTheyGet({ from, to, change }: Asking): string {
  const one = change.members === 1;
  const members = `Its ${plural(change.members, "member")}`;
  const get = one ? "gets" : "get";
  if (from && to) {
    return `${members} ${get} what ${to} has instead of what ${from} has.`;
  }
  // Placeholder copy for both, not yet worded by the designer.
  return to
    ? `${members} ${get} what ${to} has.`
    : `${members} no longer ${get} what ${from} has.`;
}

/** One row per thing that changes. */
function changes({
  amounts,
  dues,
  otherDues,
  roles,
  meantFor,
}: BuildsOnChange) {
  const rows: { label: string }[] = [];
  if (amounts.length) {
    const each = amounts.map((a) => {
      // Placeholder copy for null, not yet worded by the designer.
      const figure = (n: number | null) =>
        n === null ? "not required" : amountFigure(a.kind, n);
      return `${a.requirement} ${figure(a.from)} → ${figure(a.to)}`;
    });
    rows.push({ label: `Required amounts: ${each.join(", ")}` });
  }
  const cost = (cents: number | null) =>
    cents === null ? "No dues" : money(cents);
  if (dues) {
    rows.push({ label: `Dues: ${cost(dues.from)} → ${cost(dues.to)}` });
  }
  for (const d of otherDues) {
    // Placeholder copy, not yet worded by the designer.
    rows.push({ label: `${d.term} dues: ${cost(d.from)} → ${cost(d.to)}` });
  }
  const given = [
    roles.added && `${roles.added} added`,
    roles.removed && `${roles.removed} no longer given`,
  ].filter(Boolean);
  if (given.length) rows.push({ label: `Roles: ${given.join(", ")}` });
  const meant = (
    [
      [meantFor.announcements, "announcement"],
      [meantFor.tasks, "task"],
      [meantFor.events, "event"],
      [meantFor.calendars, "calendar"],
      [meantFor.profileFields, "profile field"],
    ] as const
  ).flatMap(([n, one]) => (n ? [plural(n, one)] : []));
  if (meant.length) {
    rows.push({ label: `What's meant for them: ${meant.join(", ")}` });
  }
  return rows;
}

/** "Half actives" as "half actives"; an abbreviation like "PNMs" stays as it is. */
const asPeople = (name: string) =>
  name.replace(/\b\p{Lu}\p{Ll}+/gu, (word) => word.toLocaleLowerCase());

function overpaidLine(
  pluralName: string,
  { term, members }: BuildsOnChange["overpaid"][number],
): string {
  const over = money(Math.max(...members.map((m) => m.overCents)));
  const [first] = members;
  return members.length === 1
    ? `${first.name} has paid ${money(first.paidCents)} toward ${term} dues, ${over} more than they'll owe. It still saves, and their dues show as paid in full. The Treasurer can give back the ${over} outside HQ and change the payment to match.`
    : `${members.length} ${asPeople(pluralName)} have paid more toward ${term} dues than they'll owe, up to ${over} more. It still saves, and their dues show as paid in full. The Treasurer can give back the difference outside HQ and change those payments to match.`;
}
