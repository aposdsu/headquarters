import { chapterToday } from "./chapter-time.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import type { Database } from "./db/index.ts";
import {
  dueDates,
  duesDueOn,
  isEarlierTerm,
  leftOn,
  listMoneyTerms,
  loadAccounts,
  loadTermPeople,
  owesRows,
  withStoreOrders,
  type Account,
  type Charge,
  type DueDate,
  type OwesRow,
} from "./dues.ts";
import { chargeLabel } from "../lib/due-label.ts";
import { itemAndSize } from "../lib/store.ts";
import { isOn } from "./features/check.ts";
import { listOwedOrders, type StoreOrder } from "./store.ts";
import type { Access } from "./permissions/check.ts";
import { allIn } from "./in-turn.ts";

// Who owes what for one term: its rows, and the boxes of totals beside them.
// This term's view counts everything owed whatever term it's from, so an old
// debt is never hidden by the term in the title. An earlier term's shows only
// what's still owed from that term.

export type OwesTotals = {
  /** The term's dues and fees: billed is what's paid and what's left. */
  billedCents: number;
  paidCents: number;
  leftCents: number;
  /** What the table counts besides them; 0 in an earlier term's view. */
  earlierCents: number;
  laterCents: number;
  storeCents: number;
  /** Everything the table counts. */
  inAllCents: number;
  /** When the term's dues and each of its one-off fees are due, soonest first. */
  due: DueDate[];
  /** How many have something past due, and how much of it. */
  overdue: { members: number; cents: number };
};

/** One thing a member still owes money on, and what's left of it. */
export type OwedItem = { key: string; name: string; cents: number };

export type WhoOwes = {
  rows: (OwesRow & {
    storeCents: number;
    /** Whether they have a store order to pay, counted here or not. */
    storeOrder: boolean;
    /** Oldest due first, then store orders; they add up to what's owed. */
    items: OwedItem[];
  })[];
  totals: OwesTotals;
  /** An earlier term's view: only what's still owed from that term. */
  onlyTerm: boolean;
  /** Whether store orders are counted. */
  store: boolean;
};

const chargeItem = (c: Charge): OwedItem => ({
  key: `${c.kind}-${c.id}`,
  name: c.kind === "late-fee" ? `Late fee for ${c.forDues}` : c.name,
  cents: leftOn(c),
});

const orderItem = (o: StoreOrder): OwedItem => ({
  key: `store-${o.id}`,
  name: `Store order: ${itemAndSize(o.itemName, o.size)}${o.quantity > 1 ? ` × ${o.quantity}` : ""}`,
  cents: o.totalCents,
});

const sum = (charges: Charge[], of: (c: Charge) => number) =>
  charges.reduce((total, c) => total + of(c), 0);

/** Checks no permission: only someone who manages dues and fees may see it. */
export async function loadWhoOwes(
  db: Database,
  access: Access,
  termId: string,
): Promise<WhoOwes> {
  const [people, accounts, orders, onlyTerm, terms, duesOn, { timeZone }] =
    await allIn(db, [
      async () => loadTermPeople(db, termId),
      async () => loadAccounts(db),
      // Null while the store is off for the reader.
      async () =>
        (await isOn(db, "store", access))
          ? listOwedOrders(db, { memberId: access.memberId })
          : null,
      async () => isEarlierTerm(db, termId),
      async () => listMoneyTerms(db),
      async () => duesDueOn(db, termId),
      async () => getChapterSettings(db),
    ]);
  const today = chapterToday(timeZone);
  const ordersBy = Map.groupBy(orders ?? [], (o) => o.memberId);
  const owedOnOrders =
    orders &&
    new Map(
      [...ordersBy].map(([id, theirs]) => [
        id,
        theirs.reduce((s, o) => s + o.totalCents, 0),
      ]),
    );
  const counted = onlyTerm ? null : owedOnOrders;
  const rows = withStoreOrders(
    owesRows(people, accounts, { termId, onlyTerm, today }),
    counted,
  ).map((r) => ({
    ...r,
    storeOrder: (owedOnOrders?.get(r.memberId) ?? 0) > 0,
    items: [
      ...(accounts.get(r.memberId)?.charges ?? [])
        .filter((c) => (!onlyTerm || c.termId === termId) && leftOn(c) > 0)
        .map(chargeItem),
      ...(counted ? (ordersBy.get(r.memberId) ?? []).map(orderItem) : []),
    ],
  }));

  const all = [...accounts.values()].flatMap((a: Account) => a.charges);
  const ofTerm = all.filter((c) => c.termId === termId);
  const at = new Map(terms.map((t, i) => [t.id, i]));
  const other = (side: 1 | -1) =>
    onlyTerm
      ? 0
      : sum(
          all.filter(
            (c) => Math.sign(at.get(c.termId)! - at.get(termId)!) === side,
          ),
          leftOn,
        );
  const billedCents = sum(ofTerm, (c) => c.amountCents);
  const leftCents = sum(ofTerm, leftOn);
  const late = [...accounts.values()]
    .map((a) =>
      sum(
        a.charges.filter(
          (c) =>
            (!onlyTerm || c.termId === termId) &&
            chargeLabel(c, today) === "Overdue",
        ),
        leftOn,
      ),
    )
    .filter((cents) => cents > 0);
  return {
    rows,
    onlyTerm,
    store: counted !== null,
    totals: {
      billedCents,
      paidCents: billedCents - leftCents,
      leftCents,
      earlierCents: other(-1),
      laterCents: other(1),
      storeCents: rows.reduce((s, r) => s + r.storeCents, 0),
      inAllCents: rows.reduce((s, r) => s + Math.max(0, r.owedCents), 0),
      due: dueDates(termId, duesOn, ofTerm),
      overdue: {
        members: late.length,
        cents: late.reduce((s, c) => s + c, 0),
      },
    },
  };
}
