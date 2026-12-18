import { eq } from "drizzle-orm";
import { z } from "zod";
import { money, moneyText } from "../../lib/money.ts";
import { toCsv } from "../csv.ts";
import type { Database } from "../db/index.ts";
import { budgets, ledgerEntries } from "../db/schema.ts";
import { listLedger } from "../ledger.ts";
import { loadMemberNames } from "../members/name.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { defineAction, Forbidden, InvalidInput, NotFound } from "./define.ts";
import { amount } from "./dues.ts";

// The ledger's changes: whoever has "Manage the ledger" records money in and
// out, edits and deletes entries, and downloads what the filters show.

const PERMISSION = "manage-the-ledger";
const FEATURE = "ledger";

const entry = z.object({
  direction: z.enum(["in", "out"], { error: "Choose money in or money out." }),
  // Placeholder copy, not yet worded by the designer.
  date: z.iso.date("Enter a date."),
  amount,
  // Placeholder copy, not yet worded by the designer.
  category: z.string().trim().min(1, "Choose a category.").max(60),
  // Placeholder copy, not yet worded by the designer.
  note: z.string().trim().min(1, "Say what it was for.").max(200),
  // The budget money out was spent from; left out or null, none.
  budgetId: z.uuid().nullish(),
});

type Entry = z.output<typeof entry>;

const values = (input: Entry) => ({
  direction: input.direction,
  cents: input.amount,
  enteredOn: input.date,
  category: input.category,
  note: input.note,
  budgetId: input.budgetId ?? null,
});

/** Only money out counts against a budget, and the budget must exist. */
async function checkBudget(tx: Database, input: Entry) {
  if (!input.budgetId) return;
  if (input.direction !== "out") {
    // Placeholder copy, not yet worded by the designer.
    throw new InvalidInput("budgetId", "Only money out can have a budget.");
  }
  const [found] = await tx
    .select({ id: budgets.id })
    .from(budgets)
    .where(eq(budgets.id, input.budgetId));
  if (!found) throw new NotFound("That budget");
}

/** "$120.00 out, Supplies": how the audit log names an entry. */
const named = (input: Pick<Entry, "direction" | "amount" | "category">) =>
  `${money(input.amount)} ${input.direction}, ${input.category}`;

export const addEntry = defineAction({
  name: "ledger.add-entry",
  input: entry,
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    await checkBudget(tx, input);
    const [row] = await tx
      .insert(ledgerEntries)
      .values({ ...values(input), recordedByMemberId: actor.memberId })
      .returning({ id: ledgerEntries.id });
    return { id: row!.id, name: named(input) };
  },
  audit: (_input, r) => ({
    summary: "Added a ledger entry",
    recordType: "ledger-entry",
    recordId: r.id,
    recordName: r.name,
  }),
});

export const editEntry = defineAction({
  name: "ledger.edit-entry",
  input: entry.extend({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    await checkBudget(tx, input);
    const [row] = await tx
      .update(ledgerEntries)
      .set(values(input))
      .where(eq(ledgerEntries.id, input.id))
      .returning({ id: ledgerEntries.id });
    if (!row) throw new NotFound("That entry");
    return { id: row.id, name: named(input) };
  },
  audit: (_input, r) => ({
    summary: "Changed a ledger entry",
    recordType: "ledger-entry",
    recordId: r.id,
    recordName: r.name,
  }),
});

export const deleteEntry = defineAction({
  name: "ledger.delete-entry",
  input: z.object({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const [row] = await tx
      .delete(ledgerEntries)
      .where(eq(ledgerEntries.id, input.id))
      .returning({
        id: ledgerEntries.id,
        direction: ledgerEntries.direction,
        amount: ledgerEntries.cents,
        category: ledgerEntries.category,
      });
    if (!row) throw new NotFound("That entry");
    return {
      id: row.id,
      name: named({ ...row, direction: row.direction as Entry["direction"] }),
    };
  },
  audit: (_input, r) => ({
    summary: "Deleted a ledger entry",
    recordType: "ledger-entry",
    recordId: r.id,
    recordName: r.name,
  }),
});

const COLUMNS = [
  "Date",
  "In or out",
  "Amount",
  "Category",
  "Budget",
  "Note",
  "Recorded by",
] as const;

/**
 * Every entry the filters match as a CSV file, not just the page shown.
 * Downloading also needs "Download CSVs", and every download is in the audit
 * log (without what the file holds).
 */
export const downloadLedger = defineAction({
  name: "ledger.download",
  input: z.object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    category: z.string().trim().min(1).max(60).optional(),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    if (!can(await loadAccess(tx, actor.memberId), "download-csvs")) {
      throw new Forbidden();
    }
    const ledger = await listLedger(tx, input);
    const names = await loadMemberNames(tx, [
      ...new Set(ledger.entries.flatMap((e) => e.recordedById ?? [])),
    ]);
    const fileName =
      ledger.from && ledger.to
        ? `ledger-${ledger.from}-to-${ledger.to}.csv`
        : "ledger.csv";
    return {
      fileName,
      csv: toCsv([
        COLUMNS,
        ...ledger.entries.map((e) => [
          e.date,
          e.direction === "in" ? "In" : "Out",
          moneyText(e.amountCents),
          e.category,
          e.budgetName ?? "",
          e.note,
          (e.recordedById && names.get(e.recordedById)?.name) || "",
        ]),
      ]),
    };
  },
  audit: (_input, r) => ({
    summary: "Downloaded the ledger",
    recordType: "report",
    recordId: "ledger",
    recordName: r.fileName,
  }),
});
