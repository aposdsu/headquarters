// How a member's timeline is put together: a heading per term, newest first,
// and under it that term's entries, newest first. Joining is always the last
// entry of all. Dates are "yyyy-mm-dd" days in the chapter's time zone.

import type { HeldDates } from "../../lib/held-dates.ts";

export type TimelineEntry =
  | { kind: "account-type"; date: string; name: string }
  | {
      kind: "position";
      date: string;
      name: string;
      group: string;
      /** When they held it, once they were taken off it while the term ran. */
      held?: HeldDates;
    }
  | { kind: "joined"; date: string; pnmClass: string | null }
  | {
      kind: "note";
      date: string;
      id: string;
      body: string;
      author: string | null;
      /** The viewer wrote it, so they can delete it. */
      mine: boolean;
    };

/** `term` is null only when the chapter has no term to file an entry under. */
export type TimelineTerm = { term: string | null; entries: TimelineEntry[] };

// On the same day, notes come first, then positions, then the account type.
const SAME_DAY = { note: 0, position: 1, "account-type": 2, joined: 3 };

export function buildTimeline({
  today,
  joinedOn,
  terms,
  currentTermId,
  accountTypes,
  positions,
  notes,
  givenPnmClass,
}: {
  today: string;
  /** The day the member was added to HQ. */
  joinedOn: string;
  /** Every term, oldest first. */
  terms: { id: string; name: string; startsOn: string; endsOn: string }[];
  /** The term officers are changing now, which may not have begun. */
  currentTermId: string | null;
  /**
   * The class an officer or an import gave them, in place of the one their
   * terms give: null for none at all, left out when nobody gave one.
   */
  givenPnmClass?: string | null;
  accountTypes: { termId: string; changedOn: string | null; name: string }[];
  positions: {
    termId: string;
    name: string;
    group: string;
    held?: HeldDates;
  }[];
  /** Newest written first, which same-day notes keep. */
  notes: {
    id: string;
    date: string;
    body: string;
    author: string | null;
    mine: boolean;
  }[];
}): TimelineTerm[] {
  // A position or type set ahead of its term isn't history yet.
  const begun = terms.filter(
    (t) => t.startsOn <= today || t.id === currentTermId,
  );
  const typed = new Set(accountTypes.map((a) => a.termId));
  // The first term with an account type: the one that names their PNM class.
  const first = terms.find((t) => typed.has(t.id));
  // Someone added to HQ long after joining (an imported history) joined when
  // their first term started.
  const joined = first && joinedOn > first.endsOn ? first.startsOn : joinedOn;

  const byTerm = new Map<string | null, TimelineEntry[]>();
  const add = (termId: string | null, entry: TimelineEntry) =>
    byTerm.set(termId, [...(byTerm.get(termId) ?? []), entry]);

  for (const term of begun) {
    for (const a of accountTypes) {
      if (a.termId !== term.id) continue;
      add(term.id, {
        kind: "account-type",
        date: a.changedOn ?? term.startsOn,
        name: a.name,
      });
    }
    for (const p of positions) {
      if (p.termId !== term.id) continue;
      add(term.id, {
        kind: "position",
        date: p.held?.from ?? term.startsOn,
        name: p.name,
        group: p.group,
        ...(p.held && { held: p.held }),
      });
    }
  }

  // A date's term is the latest one started by then; a date before every
  // term goes under the oldest.
  const termOn = (date: string) => {
    const at = terms.findLastIndex((t) => t.startsOn <= date);
    return terms[Math.max(at, 0)]?.id ?? null;
  };
  for (const n of notes) add(termOn(n.date), { kind: "note", ...n });

  const order = [...terms].reverse().filter((t) => byTerm.has(t.id));
  const groups: TimelineTerm[] = order.map((t) => ({
    term: t.name,
    entries: byTerm
      .get(t.id)!
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) || SAME_DAY[a.kind] - SAME_DAY[b.kind],
      ),
  }));
  const unfiled = byTerm.get(null);
  if (unfiled) groups.push({ term: null, entries: unfiled });

  const entry: TimelineEntry = {
    kind: "joined",
    date: joined,
    pnmClass:
      givenPnmClass === undefined ? (first?.name ?? null) : givenPnmClass,
  };
  if (groups.length) groups[groups.length - 1].entries.push(entry);
  else {
    const id = termOn(joined);
    groups.push({
      term: terms.find((t) => t.id === id)?.name ?? null,
      entries: [entry],
    });
  }
  return groups;
}
